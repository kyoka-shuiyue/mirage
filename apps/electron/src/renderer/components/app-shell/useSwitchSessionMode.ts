import { atom, useStore } from 'jotai'
import { toast } from 'sonner'
import { appModeAtom, type AppMode } from '@/atoms/app-mode'
import { activeViewAtom } from '@/atoms/active-view'
import { agentSessionsAtom, currentAgentSessionIdAtom } from '@/atoms/agent-atoms'
import { conversationsAtom, currentConversationIdAtom } from '@/atoms/chat-atoms'
import { draftSessionIdsAtom } from '@/atoms/draft-session-atoms'
import { settingsOpenAtom } from '@/atoms/settings-tab'
import { sidebarViewModeAtom } from '@/atoms/sidebar-atoms'
import { activeTabIdAtom, tabsAtom } from '@/atoms/tab-atoms'
import { useCreateSession } from '@/hooks/useCreateSession'
import { useOpenSession } from '@/hooks/useOpenSession'
import { resolveModeSession } from './mode-session'

interface PendingDraft {
  mode: AppMode
  creation: Promise<string | undefined>
}

// 同一窗口的欢迎页、展开侧栏和窄栏可能先后收到点击。共用正在创建的草稿，只响应最后一次选择。
const pendingDraftAtom = atom<PendingDraft | null>(null)
const switchRequestAtom = atom(0)

export function useSwitchSessionMode(): (mode: AppMode) => Promise<void> {
  const store = useStore()
  const { createChat, createAgent } = useCreateSession()
  const openSession = useOpenSession()

  return async mode => {
    const request = store.get(switchRequestAtom) + 1
    store.set(switchRequestAtom, request)
    store.set(sidebarViewModeAtom, 'active')
    const tabs = store.get(tabsAtom)
    const activeId = store.get(activeTabIdAtom)
    const view = store.get(activeViewAtom)
    const active = tabs.find(tab => tab.id === activeId)
    if (mode === store.get(appModeAtom) && active && (active.type === 'chat' ? 'chat' : 'agent') === mode) {
      store.set(activeViewAtom, 'conversations')
      return
    }
    const chat = mode === 'chat'
    const sessions = () => chat ? store.get(conversationsAtom) : store.get(agentSessionsAtom)
    const currentId = chat ? store.get(currentConversationIdAtom) : store.get(currentAgentSessionIdAtom)
    const target = resolveModeSession(mode, sessions(), currentId, tabs, store.get(draftSessionIdsAtom))
    if (target) {
      openSession(mode, target.id, target.title)
      return
    }

    const pending = store.get(pendingDraftAtom)
    const creation = pending?.mode === mode ? pending.creation
      : (chat ? createChat : createAgent)({ draft: true, open: false })
    store.set(pendingDraftAtom, { mode, creation })
    const id = await creation
    if (store.get(pendingDraftAtom)?.creation === creation) store.set(pendingDraftAtom, null)
    if (store.get(switchRequestAtom) !== request || store.get(settingsOpenAtom)
      || store.get(activeTabIdAtom) !== activeId || store.get(activeViewAtom) !== view) return
    if (!id) {
      toast.error(chat ? '无法打开新对话，请重试' : '无法打开新任务，请重试')
      return
    }
    const created = sessions().find(item => item.id === id)
    openSession(mode, id, created?.title ?? (chat ? '新对话' : '新任务'))
  }
}
