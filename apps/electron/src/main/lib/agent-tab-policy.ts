import type { AppSettings, AgentTabReviewer } from '../../types/settings'
import type { resolveRunModes } from './agent-session-modes'

/** 生成建议和主进程接收共用，避免一端允许的完整草稿被另一端丢弃。 */
export const TAB_SUGGESTION_MAX_LENGTH = 180
export const TAB_MANUAL_REVIEW_LIMIT = 3
export const TAB_AUTO_REVIEW_LIMIT = 20

type Preferences = Pick<AppSettings, 'agentTabSuggestionsEnabled' | 'persistentAutoTabEnabled' | 'agentTabReviewer'
  | 'agentTabShareArtifacts' | 'agentMaxBudgetUsd'>

export interface AgentTabPolicy {
  suggest: boolean
  auto: boolean
  reviewer: AgentTabReviewer
  shareArtifacts?: true
}

/** 只保留复核对象的路由标识，缺失、空白或损坏的设置退回本地。 */
export function normalizeTabReviewer(value: unknown): AgentTabReviewer {
  if (value === 'follow') return value
  if (value && typeof value === 'object' && 'channelId' in value && 'modelId' in value
    && typeof value.channelId === 'string' && value.channelId.trim()
    && typeof value.modelId === 'string' && value.modelId.trim()) {
    return { channelId: value.channelId, modelId: value.modelId }
  }
  return 'local'
}

/** 由主进程决定是否可咨询，不能从模型、工具或 utility 请求里指定渠道或改变授权。 */
export function agentTabPolicy(
  modes: ReturnType<typeof resolveRunModes>,
  settings: Preferences,
  compact: boolean,
  workerAvailable: boolean,
): AgentTabPolicy {
  const active = modes.interactive && !modes.child && modes.chatMode !== 'goal' && !compact
  const suggest = active && settings.agentTabSuggestionsEnabled !== false
  const auto = active && modes.persistentMode && modes.permissionMode !== 'plan'
    && workerAvailable && settings.persistentAutoTabEnabled !== false
  // 咨询使用独立请求，无法预先证明是否仍在本轮美元上限内。限额存在时保留本地复核。
  const allowed = (suggest || auto) && modes.permissionMode !== 'plan' && !(Number(settings.agentMaxBudgetUsd) > 0)
  const reviewer = allowed ? normalizeTabReviewer(settings.agentTabReviewer) : 'local'
  return { suggest, auto, reviewer, ...(reviewer !== 'local' && settings.agentTabShareArtifacts === true && { shareArtifacts: true }) }
}

export function sameTabReviewer(a: AgentTabReviewer, b: AgentTabReviewer): boolean {
  return a === b || (typeof a === 'object' && typeof b === 'object' && a.channelId === b.channelId && a.modelId === b.modelId)
}
