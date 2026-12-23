import { atom } from 'jotai'
import { atomWithStorage, selectAtom } from 'jotai/utils'
import { activeTabAtom } from './tab-atoms'
import { splitSidePanelOpenAtom } from './agent-atoms'
import {
  currentItem, navigateWorkspace, panes, singleWorkspace, workspaceKey,
  type WorkspaceContent, type WorkspaceLayout, type WorkspaceShape,
} from '@/lib/workspace-layout'

/** 普通单会话不改变原先的 Tab 持久化。分屏中的非焦点会话也不挤入顶部 Tab。 */
const layoutStateAtom = atom<WorkspaceLayout | null>(null)
export const workspaceLayoutAtom = atom(
  (get) => get(layoutStateAtom),
  (get, set, layout: WorkspaceLayout | null) => {
    const before = get(layoutStateAtom)
    if (!!before !== !!layout) set(splitSidePanelOpenAtom, layout ? {} : null)
    set(layoutStateAtom, layout)
  },
)
export const previousWorkspaceLayoutAtom = atom<WorkspaceLayout | null>(null)
export const savedWorkspaceShapeAtom = atomWithStorage<WorkspaceShape | null>('mirage-workspace-shape-v1', null)

export const currentWorkspaceAtom = atom((get) => {
  const layout = get(workspaceLayoutAtom)
  if (layout) return layout
  const tab = get(activeTabAtom)
  if (!tab || tab.type === 'preview') return null
  return singleWorkspace({ type: tab.type, sessionId: tab.sessionId })
})

const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i])

export const visibleWorkspaceAgentIdsAtom = selectAtom(currentWorkspaceAtom, (layout): string[] => {
  if (!layout) return []
  return panes(layout.root).flatMap((target) => {
    if (layout.zoom && target.id !== layout.zoom) return []
    const item = currentItem(target)
    return item?.type === 'agent' ? [item.sessionId] : []
  })
}, sameIds)

/** 焦点转移和拖动比例不改变推流优先级。执行过程单独显示时同样需要跟上实时调用。 */
export const visibleWorkspaceStreamsAtom = selectAtom(atom((get): string[] => {
  const tab = get(activeTabAtom)
  if (tab?.type === 'preview') return [tab.sessionId]
  const layout = get(currentWorkspaceAtom)
  if (!layout) return []
  const ids = panes(layout.root).flatMap((p) => {
    if (layout.zoom && layout.zoom !== p.id) return []
    const item = currentItem(p)
    return item && (item.type === 'agent' || item.type === 'steps') ? [item.sessionId] : []
  })
  return [...new Set(ids)].sort()
}), (ids) => ids, sameIds)

/** 分屏接管的网页不再在右栏重复挂载，避免两个 BrowserSlot 争抢同一个原生 View。 */
export const workspaceResourceKeysAtom = selectAtom(workspaceLayoutAtom, (layout) => {
  return new Set(layout ? panes(layout.root).flatMap((p) => p.tabs
    .filter((tab) => tab.type === 'browser' || tab.type === 'terminal')
    .map(workspaceKey)) : [])
}, (a, b) => a.size === b.size && [...a].every((key) => b.has(key)))

export const navigateWorkspaceAtom = atom(null, (get, set, item: WorkspaceContent) => {
  const layout = get(workspaceLayoutAtom)
  if (layout) set(workspaceLayoutAtom, navigateWorkspace(layout, item))
})
