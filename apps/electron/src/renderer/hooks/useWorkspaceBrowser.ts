import * as React from 'react'
import { useStore } from 'jotai'
import { toast } from 'sonner'
import { browserStateMapAtom } from '@/atoms/browser-atoms'
import { currentWorkspaceAtom } from '@/atoms/workspace-layout'
import { agentSidePanelOpenAtomFamily, agentDiffPanelTabAtom, getBrowserTabIdFromSidePanelTab } from '@/atoms/agent-atoms'
import { panes, workspacePaneFor, type WorkspaceContent } from '@/lib/workspace-layout'
import { useWorkspaceActions } from './useWorkspaceActions'

const opening = new Set<string>()

/**
 * 创建标签会先发布状态，再等待网站加载。接到标签身份时就把它放到目标栏，
 * 避免外站较慢时抢先展开右栏，或者加载失败后空位无法用于输入新地址。
 */
export function useWorkspaceBrowser() {
  const store = useStore()
  const { place } = useWorkspaceActions()
  return React.useCallback((sessionId: string, targetId: string, newTab: boolean) => {
    const initial = store.get(browserStateMapAtom).get(sessionId)
    const show = (tabId: string) => {
      const layout = store.get(currentWorkspaceAtom)
      const dest = layout && panes(layout.root).find((entry) => entry.id === targetId)
      if (!layout || !dest) return
      const item: WorkspaceContent = { type: 'browser', sessionId, tabId }
      const vacancy = panes(layout.root).find((entry) => !entry.tabs.length)
      const target = newTab || !dest.tabs.length ? dest : vacancy ?? dest
      const existing = workspacePaneFor(layout, item)
      place(item, newTab ? 'tab' : existing || !target.tabs.length ? 'take' : 'right', target.id)
      const right = store.get(agentDiffPanelTabAtom).get(sessionId)
      if (right === 'browser' || (right && right !== 'preview' && getBrowserTabIdFromSidePanelTab(right) === tabId)) {
        store.set(agentSidePanelOpenAtomFamily(sessionId), false)
      }
    }
    if (!newTab && initial) { show(initial.activeTabId); return }
    if (opening.has(sessionId)) return
    opening.add(sessionId)
    const original = new Set(initial?.tabs.map((tab) => tab.tabId))
    let placed = false
    const observe = () => {
      const current = store.get(browserStateMapAtom).get(sessionId)
      if (placed || !current) return
      const tab = current.tabs.find((entry) => !original.has(entry.tabId)
        && entry.tabId === current.activeTabId && !entry.openedByPopup && !entry.openedByAgent)
      if (!tab) return
      placed = true
      unsubscribe()
      opening.delete(sessionId)
      show(tab.tabId)
    }
    const unsubscribe = store.sub(browserStateMapAtom, observe)
    const request = newTab ? window.electronAPI.createAgentBrowserTab({ sessionId }) : window.electronAPI.openAgentBrowser(sessionId)
    void request.then((state) => {
      if (placed) return
      store.set(browserStateMapAtom, (previous) => new Map(previous).set(sessionId, state))
      if (!placed) show(state.activeTabId)
    }).catch(() => {
      if (!placed) toast.error('未能打开网页，请在所属对话的右栏重试')
    }).finally(() => {
      unsubscribe()
      if (!placed) opening.delete(sessionId)
    })
  }, [place, store])
}
