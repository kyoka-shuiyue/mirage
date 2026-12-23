/**
 * useOpenSession — 统一的"打开/聚焦会话 Tab"操作
 *
 * 封装 openTab + setTabs + setActiveTabId + setAppMode + setCurrentXxxId，
 * 确保所有打开会话的入口都能正确同步 appMode 和 currentSessionId。
 */

import * as React from 'react'
import { useStore } from 'jotai'
import {
  tabsAtom,
  activeTabIdAtom,
  openTab,
  buildOpenTabRestore,
  sessionViewStateMapAtom,
  type TabType,
} from '@/atoms/tab-atoms'
import { previewFileMapAtom } from '@/atoms/preview-atoms'
import { appModeAtom } from '@/atoms/app-mode'
import { activeViewAtom } from '@/atoms/active-view'
import { navigateWorkspaceAtom } from '@/atoms/workspace-layout'
import { automationFormAtom } from '@/atoms/automation-atoms'
import { currentConversationIdAtom } from '@/atoms/chat-atoms'
import {
  currentAgentSessionIdAtom,
  agentSessionsAtom,
  currentAgentWorkspaceIdAtom,
  unviewedCompletedSessionIdsAtom,
} from '@/atoms/agent-atoms'
import {
  channelFormDirtyAtom,
  settingsOpenAtom,
  settingsPendingSessionNavigationAtom,
} from '@/atoms/settings-tab'

interface OpenSessionOptions {
  bypassSettingsGuard?: boolean
  /** 仅在导航实际执行后调用；设置 Guard 取消时不会调用。 */
  onOpened?: () => void
}

type OpenSessionFn = (type: TabType, sessionId: string, title: string, options?: OpenSessionOptions) => void

export function useOpenSession(): OpenSessionFn {
  const store = useStore()

  // 文件保存、会话创建等异步操作结束时，标签和未保存表单可能已经变化。
  return React.useCallback(
    (type: TabType, sessionId: string, title: string, options?: OpenSessionOptions): void => {
      if (!options?.bypassSettingsGuard && store.get(settingsOpenAtom) && store.get(channelFormDirtyAtom)) {
        store.set(settingsPendingSessionNavigationAtom, { type, sessionId, title, onOpened: options?.onOpened })
        return
      }
      store.set(settingsOpenAtom, false)

      // 切回 agent 会话时，若该会话上次开着预览 Tab 则一并重建并回到上次视图
      const restore = type === 'agent'
        ? buildOpenTabRestore(
            sessionId,
            store.get(sessionViewStateMapAtom),
            store.get(previewFileMapAtom),
          )
        : undefined
      const result = openTab(store.get(tabsAtom), { type, sessionId, title }, restore)
      store.set(tabsAtom, result.tabs)
      store.set(activeTabIdAtom, result.activeTabId)
      if (type !== 'preview') store.set(navigateWorkspaceAtom, { type, sessionId })
      store.set(automationFormAtom, { open: false, draft: null })
      store.set(activeViewAtom, 'conversations')

      if (type === 'chat') {
        store.set(appModeAtom, 'chat')
        store.set(currentConversationIdAtom, sessionId)
      } else if (type === 'agent' || type === 'preview') {
        store.set(appModeAtom, 'agent')
        store.set(currentAgentSessionIdAtom, sessionId)

        // 用户打开查看后只清除未读角标；是否完成由用户通过对勾确认。
        store.set(unviewedCompletedSessionIdsAtom, (prev) => {
          if (!prev.has(sessionId)) return prev
          const next = new Set(prev)
          next.delete(sessionId)
          return next
        })

        // 同步 workspaceId，确保与 TabBar 切换行为一致
        const session = store.get(agentSessionsAtom).find((s) => s.id === sessionId)
        if (session?.workspaceId) {
          store.set(currentAgentWorkspaceIdAtom, session.workspaceId)
          window.electronAPI.updateSettings({
            agentWorkspaceId: session.workspaceId,
          }).catch(console.error)
        }
      } else {
        // 非会话 Tab（如预览）不创建或选择任何草稿视图。
        store.set(currentConversationIdAtom, null)
        store.set(currentAgentSessionIdAtom, null)
      }

      options?.onOpened?.()
    },
    [store],
  )
}
