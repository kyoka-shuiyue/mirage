import type { createStore } from 'jotai'
import type { AgentModelRef, AgentSessionMeta, AgentThinkingSelection, PromaChatMode, PromaPermissionMode } from '@proma/shared'
import { isDelegatedSession, migrateChatMode, permissionModeForChatMode } from '@proma/shared'
import {
  agentChatModeMapAtom,
  agentPermissionModeMapAtom,
  agentPlanModeSessionsAtom,
  agentSessionChannelMapAtom,
  agentSessionModelMapAtom,
  agentSessionsAtom,
} from '@/atoms/agent-atoms'
import { updatePlanModeSessionSet } from './agent-plan-mode'

type Store = ReturnType<typeof createStore>
type Setting = 'thinking' | 'mode' | 'fast' | 'model' | 'worker'

interface PendingChanges {
  latest: number
  saved: number
  remaining: number
  restore: () => void
}

// 每个窗口、会话、字段独立计数，选择器在分屏或菜单收起时卸载也不会丢失。
const pending = new WeakMap<Store, Map<string, PendingChanges>>()

interface SettingUpdate<T> {
  previous: T
  next: T
  apply: (value: T) => void
  save: () => Promise<T>
}

/**
 * 立即发 IPC，避免紧接着发送消息时主进程还没收到新选择。
 * 连选期间只展示最新选择。末次失败时回到最后一次成功值，全部失败才回到起点。
 */
export async function saveSessionSetting<T>(
  store: Store,
  sessionId: string,
  setting: Setting,
  { previous, next, apply, save }: SettingUpdate<T>,
): Promise<boolean> {
  const changes = pending.get(store) ?? new Map<string, PendingChanges>()
  pending.set(store, changes)
  const key = `${setting}:${sessionId}`
  const group = changes.get(key) ?? { latest: 0, saved: 0, remaining: 0, restore: () => apply(previous) }
  changes.set(key, group)
  const revision = ++group.latest
  group.remaining++
  apply(next)
  try {
    const confirmed = await save()
    if (revision > group.saved) {
      group.saved = revision
      group.restore = () => apply(confirmed)
    }
    return changes.get(key) === group && revision === group.latest
  } finally {
    group.remaining--
    if (changes.get(key) === group && (!group.remaining || group.saved === group.latest)) {
      changes.delete(key)
      if (store.get(agentSessionsAtom).some(item => item.id === sessionId)) group.restore()
    }
  }
}

/** 默认值在各会话间共享。只接受比上次成功选择更新的回包。 */
export function createDefaultSettingGuard(): (store: Store) => () => boolean {
  const lastSaved = new WeakMap<Store, number>()
  let sequence = 0
  return store => {
    const revision = ++sequence
    return () => {
      if (revision <= (lastSaved.get(store) ?? 0)) return false
      lastSaved.set(store, revision)
      return true
    }
  }
}

/** 主模型选择同时影响元数据和分屏的独立回退值，失败时两处一起恢复。 */
export function saveAgentModelSelection(
  store: Store,
  sessionId: string,
  next: AgentModelRef,
  persist: () => Promise<AgentSessionMeta>,
): Promise<boolean> {
  const session = store.get(agentSessionsAtom).find(item => item.id === sessionId)
  const previousChannel = store.get(agentSessionChannelMapAtom).get(sessionId)
  const previousModel = store.get(agentSessionModelMapAtom).get(sessionId)
  const replace = (previous: Map<string, string>, value: string | undefined): Map<string, string> => {
    const updated = new Map(previous)
    if (value) updated.set(sessionId, value)
    else updated.delete(sessionId)
    return updated
  }
  return saveSessionSetting<Pick<AgentSessionMeta, 'channelId' | 'modelId'>>(store, sessionId, 'model', {
    previous: { channelId: session?.channelId, modelId: session?.modelId },
    next,
    apply: ({ channelId, modelId }) => {
      store.set(agentSessionChannelMapAtom, prev => replace(prev, channelId ?? previousChannel))
      store.set(agentSessionModelMapAtom, prev => replace(prev, modelId ?? previousModel))
      store.set(agentSessionsAtom, prev => prev.map(item => item.id === sessionId ? { ...item, channelId, modelId } : item))
    },
    save: persist,
  })
}

type ThinkingFields = Pick<AgentSessionMeta, 'ultraMode' | 'persistentMode' | 'reasoningLevel'>

export function getSessionThinkingMode(session?: AgentSessionMeta): AgentThinkingSelection['mode'] | undefined {
  if (!session || isDelegatedSession(session)) return undefined
  return session.persistentMode ? 'persistent' : session.ultraMode ? 'ultra' : 'standard'
}

export function saveThinkingSelection(
  store: Store,
  session: AgentSessionMeta,
  selection: AgentThinkingSelection,
  persist: () => Promise<AgentSessionMeta>,
): Promise<boolean> {
  if (isDelegatedSession(session) && selection.mode !== 'standard') return Promise.resolve(false)
  const fields = ({ ultraMode, persistentMode, reasoningLevel }: AgentSessionMeta): ThinkingFields =>
    ({ ultraMode, persistentMode, reasoningLevel })
  return saveSessionSetting<ThinkingFields>(store, session.id, 'thinking', {
    previous: fields(session),
    next: {
      ultraMode: selection.mode === 'ultra',
      persistentMode: selection.mode === 'persistent',
      reasoningLevel: selection.level ?? session.reasoningLevel,
    },
    apply: value => store.set(agentSessionsAtom, prev => prev.map(item => item.id === session.id ? { ...item, ...value } : item)),
    save: async () => fields(await persist()),
  })
}

interface ChatModeState {
  chatMode?: PromaChatMode
  permissionMode?: PromaPermissionMode
  planActive: boolean
}

function applyChatMode(store: Store, sessionId: string, { chatMode, permissionMode, planActive }: ChatModeState): void {
  const mode = migrateChatMode(chatMode, permissionMode)
  store.set(agentSessionsAtom, prev => prev.map(item => item.id === sessionId ? { ...item, chatMode, permissionMode } : item))
  store.set(agentChatModeMapAtom, prev => new Map(prev).set(sessionId, mode))
  store.set(agentPermissionModeMapAtom, prev => new Map(prev).set(sessionId, permissionMode ?? permissionModeForChatMode(mode)))
  store.set(agentPlanModeSessionsAtom, prev => updatePlanModeSessionSet(prev, sessionId, planActive))
}

export function saveChatMode(
  store: Store,
  sessionId: string,
  mode: PromaChatMode,
  persist: () => Promise<AgentSessionMeta>,
): Promise<boolean> {
  const session = store.get(agentSessionsAtom).find(item => item.id === sessionId)
  if (!session || (mode === 'fusion' && isDelegatedSession(session))) return Promise.resolve(false)
  const { chatMode, permissionMode } = session
  return saveSessionSetting<ChatModeState>(store, sessionId, 'mode', {
    previous: { chatMode, permissionMode, planActive: store.get(agentPlanModeSessionsAtom).has(sessionId) },
    next: { chatMode: mode, permissionMode: permissionModeForChatMode(mode), planActive: mode === 'plan' },
    apply: value => applyChatMode(store, sessionId, value),
    save: async () => {
      const saved = await persist()
      return { chatMode: saved.chatMode, permissionMode: saved.permissionMode, planActive: saved.permissionMode === 'plan' }
    },
  })
}

/** 审批结果已由主进程持久化。旧事件没有 chatMode 时，保留进入临时规划前的目标或 Fusion。 */
export function applyPermissionChange(store: Store, sessionId: string, permissionMode: PromaPermissionMode, chatMode?: PromaChatMode): void {
  pending.get(store)?.delete(`mode:${sessionId}`)
  const current = store.get(agentChatModeMapAtom).get(sessionId)
    ?? store.get(agentSessionsAtom).find(item => item.id === sessionId)?.chatMode
  const fallback = permissionMode === 'plan' ? 'plan' : current && current !== 'plan' ? current : 'build'
  applyChatMode(store, sessionId, { chatMode: chatMode ?? fallback, permissionMode, planActive: permissionMode === 'plan' })
}
