import * as React from 'react'
import { useStore } from 'jotai'
import { toast } from 'sonner'
import { activeTabAtom, activeTabIdAtom, tabsAtom, type TabItem } from '@/atoms/tab-atoms'
import { conversationsAtom } from '@/atoms/chat-atoms'
import { agentSessionsAtom, agentTerminalTabsAtom } from '@/atoms/agent-atoms'
import { browserStateMapAtom } from '@/atoms/browser-atoms'
import { activeViewAtom } from '@/atoms/active-view'
import { currentWorkspaceAtom, previousWorkspaceLayoutAtom, workspaceLayoutAtom } from '@/atoms/workspace-layout'
import {
  closeWorkspacePane, currentItem, filterWorkspace, focusWorkspace, focusedPane, isConversation,
  navigateWorkspace, panes, placeWorkspace, singleWorkspace, workspacePaneFor,
  type WorkspaceContent, type WorkspaceDrop, type WorkspaceLayout,
} from '@/lib/workspace-layout'
import { useSyncActiveTabSideEffects } from './useSyncActiveTabSideEffects'

export type WorkspaceStore = ReturnType<typeof useStore>

function sessionTab(store: WorkspaceStore, item: WorkspaceContent): TabItem {
  const type = item.type === 'chat' ? 'chat' : 'agent'
  const id = item.sessionId
  const session = type === 'chat'
    ? store.get(conversationsAtom).find((entry) => entry.id === id)
    : store.get(agentSessionsAtom).find((entry) => entry.id === id)
  return { id, sessionId: id, type, title: session?.title || '新对话' }
}

/** 归档、删除和关闭原生标签后，撤销布局也不能复活失效的资源。 */
export function availableWorkspace(store: WorkspaceStore, layout: WorkspaceLayout): WorkspaceLayout | null {
  const agents = new Set(store.get(agentSessionsAtom).filter((item) => !item.archived).map((item) => item.id))
  const chats = new Set(store.get(conversationsAtom).filter((item) => !item.archived).map((item) => item.id))
  const browsers = store.get(browserStateMapAtom)
  const terminals = store.get(agentTerminalTabsAtom)
  return filterWorkspace(layout, (item) => {
    if (item.type === 'chat') return chats.has(item.sessionId)
    if (!agents.has(item.sessionId)) return false
    if (item.type === 'browser') return !!browsers.get(item.sessionId)?.tabs.some((tab) => tab.tabId === item.tabId)
    if (item.type === 'terminal') return !!terminals.get(item.sessionId)?.some((tab) => tab.terminalId === item.tabId)
    return true
  })
}

/** 会话入口与分屏内容解耦。只有获得焦点的内容才能同步全局项目和快捷键目标。 */
export function useWorkspaceActions() {
  const store = useStore()
  const sync = useSyncActiveTabSideEffects()
  const commit = React.useCallback((layout: WorkspaceLayout | null, remember = true) => {
    const before = store.get(currentWorkspaceAtom)
    if (layout === before) return
    if (remember && before) store.set(previousWorkspaceLayoutAtom, before)
    const selected = layout && currentItem(focusedPane(layout))
    const single = layout?.root.kind === 'pane' && layout.root.tabs.length === 1 && selected && isConversation(selected)
    store.set(workspaceLayoutAtom, single ? null : layout)
    if (!layout) return
    const active = store.get(activeTabAtom)
    const target = selected ?? (!active ? panes(layout.root).map(currentItem).find(Boolean) : undefined)
    if (!target) return
    const tab = sessionTab(store, target)
    if (active?.sessionId === tab.sessionId && active.type === tab.type) return
    store.set(tabsAtom, [tab])
    store.set(activeTabIdAtom, tab.id)
    store.set(activeViewAtom, 'conversations')
    sync(tab)
  }, [store, sync])

  const focus = React.useCallback((paneId: string, index?: number) => {
    const layout = store.get(workspaceLayoutAtom)
    if (layout) commit(focusWorkspace(layout, paneId, index), false)
  }, [commit, store])

  const place = React.useCallback((item: WorkspaceContent, where: WorkspaceDrop, paneId?: string) => {
    const layout = store.get(currentWorkspaceAtom)
    if (!layout) {
      if (isConversation(item)) commit(singleWorkspace(item))
      return
    }
    const target = panes(layout.root).find((p) => p.id === paneId) ?? focusedPane(layout)
    const source = workspacePaneFor(layout, item)
    const next = source && where === 'take' && currentItem(target)
      ? navigateWorkspace(layout, item)
      : placeWorkspace(layout, item, target.id, where)
    if (next === layout && source === target && target.tabs.length === 1 && where !== 'take') {
      toast.info('这段内容已经在当前栏，拖入另一段对话即可分屏')
    }
    commit(next)
  }, [commit, store])

  const close = React.useCallback((paneId?: string, index?: number) => {
    const layout = store.get(workspaceLayoutAtom)
    if (!layout) return
    const result = closeWorkspacePane(layout, paneId ?? layout.focus, index)
    const remaining = result && panes(result.root).some((target) => target.tabs.length > 0)
    commit(remaining ? result : null)
  }, [commit, store])

  const undo = React.useCallback(() => {
    const previous = store.get(previousWorkspaceLayoutAtom)
    if (!previous) return
    store.set(previousWorkspaceLayoutAtom, null)
    const next = availableWorkspace(store, previous)
    if (next) commit(next, false)
    else toast.info('上次布局中的内容已关闭')
  }, [commit, store])

  return React.useMemo(() => ({ commit, focus, place, close, undo }), [commit, focus, place, close, undo])
}
