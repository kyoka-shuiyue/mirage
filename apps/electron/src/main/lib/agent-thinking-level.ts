import { inferReasoningTransport, normalizeReasoningCapabilityLevel, normalizeReasoningLevel, resolveReasoningProfile, type AgentSessionMeta, type AgentThinkingLevel, type ProviderType, type ReasoningCapability } from '@proma/shared'
import type { AppSettings } from '../../types'

type ThinkingSettings = Pick<AppSettings, 'agentThinking' | 'agentEffort'>
type ThinkingSessionMeta = Pick<AgentSessionMeta, 'reasoningLevel' | 'openAIThinkingLevel' | 'ultraMode' | 'persistentMode'>

export function resolvePiThinkingLevel(
  settings: ThinkingSettings,
  sessionMeta: ThinkingSessionMeta | undefined,
  provider: ProviderType | undefined,
  modelId?: string,
  capability?: ReasoningCapability,
): AgentThinkingLevel {
  const useHighest = sessionMeta?.ultraMode || sessionMeta?.persistentMode
  // 主进程已解析的渠道能力优先；固定路由和未知能力不能被旧会话设置覆盖。
  if (capability) {
    const highest = capability.levels.at(-1)
    const configured = settings.agentThinking?.type === 'disabled' ? 'off' : settings.agentEffort
    const selected = useHighest ? highest : sessionMeta?.reasoningLevel ?? sessionMeta?.openAIThinkingLevel ?? configured
    return normalizeReasoningCapabilityLevel(capability, selected) ?? 'off'
  }
  const reasoningProfile = resolveReasoningProfile({
    modelId,
    transport: inferReasoningTransport(provider),
  })
  // Ultra 和 Persistent 只取模型声明的最高档。
  if (useHighest) {
    const levels = reasoningProfile?.levels
    const highest = levels?.[levels.length - 1]
    if (highest && highest !== 'off') return highest
  }
  if (reasoningProfile) {
    const persistedLevel = sessionMeta?.reasoningLevel ?? sessionMeta?.openAIThinkingLevel
    const configuredLevel = settings.agentThinking?.type === 'disabled' ? 'off' : settings.agentEffort
    return normalizeReasoningLevel(reasoningProfile, persistedLevel ?? configuredLevel)!
  }
  if (settings.agentThinking?.type === 'disabled') return 'off'
  if (settings.agentEffort === 'max') return 'xhigh'
  // 无持久化配置的旧用户也采用新的默认值；显式 disabled 仍优先关闭。
  return settings.agentEffort ?? 'high'
}
