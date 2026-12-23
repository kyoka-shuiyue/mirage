import type { AgentThinkingLevel } from '../types/agent'
import type { ProviderType } from '../types/channel'

/** 只供能力匹配使用；不得用此值替换实际请求的模型 ID。 */
export function normalizeModelFamilyId(modelId: string | undefined): string | undefined {
  return modelId?.trim().replace(/\[1m\]$/i, '').toLowerCase().split('/').at(-1)
    ?.replace(/^(?:\[[^\]]+\]\s*)+/, '').replace(/[ _]+/g, '-').replace(/x-high/g, 'xhigh')
}

/** 已知系列的显式 effort 路由后缀（可跟日期或 preview）；不是从任意名称猜能力。 */
export function splitReasoningRoute(modelId: string): { familyId: string; fixedLevel?: AgentThinkingLevel } {
  const match = /-(off|minimal|low|medium|high|xhigh|max)((?:-(?:\d{2,8}|preview|latest))*)$/.exec(modelId)
  if (!match) return { familyId: modelId }
  return { familyId: modelId.slice(0, match.index) + match[2], fixedLevel: match[1] as AgentThinkingLevel }
}

export function isNonTextModelSku(modelId: string): boolean {
  return /(?:^|-)(?:image\w*|live|tts|audio|embedding\w*|rerank\w*|video)(?:-|$)/.test(modelId)
}

/** 原生 OpenAI Key 的 GPT-6 系列工具调用走 Responses；仅用规范化名称匹配。 */
export function resolveOpenAIKeyRequestProvider(provider: ProviderType, modelId?: string): ProviderType {
  if (provider !== 'openai') return provider
  const name = normalizeModelFamilyId(modelId)
  if (!name || isNonTextModelSku(name)) return provider
  const family = /^gpt-(\d+)(?:\.\d+)?-(?:astra|sol|luna)(?:[-:@]|$)/.exec(name)
  return Number(family?.[1]) >= 6 ? 'openai-responses' : provider
}

/** MiniMax 的 M 系列对话模型，含供应商路由前缀与常见版本后缀。 */
export function matchMiniMaxLanguageModel(modelId: string | undefined): { major: number; minor: number } | undefined {
  const name = normalizeModelFamilyId(modelId)
  if (!name || isNonTextModelSku(name)) return undefined
  const version = /^minimax-m(\d+)(?:\.(\d+))?(?:[-:@]|$)/.exec(name)
  return version ? { major: Number(version[1]), minor: Number(version[2] ?? 0) } : undefined
}
