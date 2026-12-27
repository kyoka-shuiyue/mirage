import type { Getter, createStore } from 'jotai'
import type { SDKPromptSuggestionMessage } from '@proma/shared'
import {
  type AgentPromptSuggestion,
  agentPendingPromptAtom,
  agentPromptSuggestionsAtom,
  agentSessionDraftHtmlAtom,
  agentSessionDraftsAtom,
  agentSessionMessageQueueAtom,
  agentSessionPendingFilesAtom,
  agentSessionStreamingStateAtomFamily,
  agentStreamErrorsAtom,
  allPendingAskUserRequestsAtom,
  allPendingExitPlanRequestsAtom,
  allPendingPermissionRequestsAtom,
} from '@/atoms/agent-atoms'
import { quotedSelectionMapAtom } from '@/atoms/preview-atoms'
import { agentTabSuggestionsEnabledAtom } from '@/atoms/ui-preferences'
import { flushPendingDraftSync } from './agent-draft-sync'

type Store = ReturnType<typeof createStore>

/** 写入建议和按键接受时均从 store 重读，覆盖外部草稿已更新、组件尚未提交的间隙。 */
export function canSuggestAgentDraft(get: Getter, sessionId: string): boolean {
  return get(agentTabSuggestionsEnabledAtom)
    && !get(agentSessionDraftsAtom).get(sessionId)
    && !get(agentSessionDraftHtmlAtom).get(sessionId)
    && !get(agentSessionPendingFilesAtom).get(sessionId)?.length
    && !get(quotedSelectionMapAtom).has(sessionId)
    && !get(agentSessionMessageQueueAtom).get(sessionId)?.length
    && get(agentPendingPromptAtom)?.sessionId !== sessionId
    && !get(allPendingPermissionRequestsAtom).get(sessionId)?.length
    && !get(allPendingAskUserRequestsAtom).get(sessionId)?.length
    && !get(allPendingExitPlanRequestsAtom).get(sessionId)?.length
    && !get(agentStreamErrorsAtom).has(sessionId)
}

/** 新轮、手动编辑和 Esc 都只清当前会话。旧渲染的操作不能消费更新后的建议。 */
export function clearAgentPrediction(store: Store, sessionId: string, expected?: AgentPromptSuggestion): boolean {
  const current = store.get(agentPromptSuggestionsAtom)
  if (!current.has(sessionId) || (expected !== undefined && current.get(sessionId) !== expected)) return false
  const next = new Map(current)
  next.delete(sessionId)
  store.set(agentPromptSuggestionsAtom, next)
  return true
}

export function takeAgentPrediction(store: Store, sessionId: string, prediction: AgentPromptSuggestion): boolean {
  const state = store.get(agentSessionStreamingStateAtomFamily(sessionId))
  if (state?.running || state?.stopping || state?.backgroundWaiting || !canSuggestAgentDraft(store.get, sessionId)) {
    return false
  }
  return clearAgentPrediction(store, sessionId, prediction)
}

interface PredictionEvent extends Omit<SDKPromptSuggestionMessage, 'type'> {
  isReplay?: boolean
}

/** 建议先于 complete 到达，仅接受当前轮的实时消息。旧协议无代际时按启动时间匹配。 */
export function receiveAgentPrediction(store: Store, sessionId: string, message: PredictionEvent): void {
  const state = store.get(agentSessionStreamingStateAtomFamily(sessionId))
  if (!state?.running || state.stopping || message.isReplay || typeof message.suggestion !== 'string') return
  if (message.session_id !== undefined && message.session_id !== sessionId) return
  if (message.runGeneration != null) {
    if (message.runGeneration !== state.runGeneration) return
  } else if (message.runStartedAt != null && message.runStartedAt !== state.startedAt) return
  const text = message.suggestion.trim()
  if (!text || !store.get(agentTabSuggestionsEnabledAtom)) return
  // 用户可能在最后一段回复期间已开始打字，正常的 300ms 延迟同步尚未落到 atom。
  flushPendingDraftSync(sessionId)
  if (!canSuggestAgentDraft(store.get, sessionId)) return
  store.set(agentPromptSuggestionsAtom, (prev) => new Map(prev).set(sessionId, { text, evidence: message.evidence }))
}
