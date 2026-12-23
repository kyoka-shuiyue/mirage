/**
 * 模型基础单价（美元 / 百万 token），用于 Token 用量页的成本估算。
 *
 * 数据取自维护者自己的 Token 查看器（agent-token-viewer，MIT）2026-11-01 价目，
 * 只含基础档，不含长上下文加价；DeepSeek 为低谷时段价。成本只是估算，不替代账单。
 * 单价为 null 的项按 0 计（与 Token 查看器一致），例如未公布缓存写入价的模型。
 */

export interface ModelPrice {
  input: number | null
  output: number | null
  cacheRead: number | null
  cacheWrite: number | null
}

export const MODEL_PRICING_VERSION = '2026-11-01'

type PriceRow = [string, number | null, number | null, number | null, number | null]

const PRICE_ROWS: PriceRow[] = [
  // Anthropic
  ['claude-fable-5-1', 10, 50, 0.25, 12.5], ['claude-fable-5', 10, 50, 1, 12.5],
  ['claude-opus-5-5', 4, 20, 0.2, 5], ['claude-opus-5', 5, 25, 0.5, 6.25],
  ['claude-opus-4-8', 5, 25, 0.5, 6.25], ['claude-opus-4-7', 5, 25, 0.5, 6.25],
  ['claude-opus-4-6', 5, 25, 0.5, 6.25], ['claude-opus-4-5', 5, 25, 0.5, 6.25],
  ['claude-opus-4-1', 15, 75, 1.5, 18.75], ['claude-opus-4', 15, 75, 1.5, 18.75],
  ['claude-sonnet-5-5', 2, 10, 0.1, 2.5], ['claude-sonnet-5', 2, 10, 0.2, 2.5],
  ['claude-sonnet-4-6', 3, 15, 0.3, 3.75], ['claude-sonnet-4-5', 3, 15, 0.3, 3.75], ['claude-sonnet-4', 3, 15, 0.3, 3.75],
  ['claude-haiku-5-5', 0.1, 0.5, 0.01, 0.125], ['claude-haiku-4-5', 1, 5, 0.1, 1.25], ['claude-haiku-3-5', 0.8, 4, 0.08, 1],
  // OpenAI
  ['gpt-6-astra', 10, 50, 1, null], ['gpt-6.1-sol', 2, 10, 0.1, null], ['gpt-6-sol', 2, 10, 0.2, null],
  ['gpt-6.1-terra', 1, 5, 0.05, null], ['gpt-6-luna', 0.1, 0.5, 0.01, null],
  ['gpt-5.6-sol', 4, 20, 0.4, null], ['gpt-5.6-terra', 2, 12, 0.2, null], ['gpt-5.6-luna', 0.2, 1.2, 0.02, null],
  ['gpt-5.5', 5, 30, 0.5, null], ['gpt-5.5-pro', 30, 180, null, null],
  ['gpt-5.4', 2.5, 15, 0.25, null], ['gpt-5.4-pro', 30, 180, null, null],
  ['gpt-5.4-mini', 0.75, 4.5, 0.075, null], ['gpt-5.4-nano', 0.2, 1.25, 0.02, null],
  ['gpt-5.3-codex', 1.75, 14, 0.175, null], ['gpt-5.2', 1.75, 14, 0.175, null],
  ['gpt-5.1', 1.25, 10, 0.125, null], ['gpt-5', 1.25, 10, 0.125, null],
  ['gpt-5-mini', 0.25, 2, 0.025, null], ['gpt-5-nano', 0.05, 0.4, 0.005, null],
  ['gpt-4.1', 2, 8, 0.5, null], ['gpt-4.1-mini', 0.4, 1.6, 0.1, null], ['gpt-4.1-nano', 0.1, 0.4, 0.025, null],
  ['gpt-4o', 2.5, 10, 1.25, null], ['gpt-4o-mini', 0.15, 0.6, 0.075, null],
  ['o4-mini', 1.1, 4.4, 0.275, null],
  // Google
  ['gemini-4-argon', 2, 10, 0.1, null], ['gemini-3.8-flash', 0.75, 3.75, 0.075, null], ['gemini-3.7-flash', 0.75, 3.75, 0.075, null], ['gemini-3.6-flash', 0.75, 3.75, 0.075, null],
  ['gemini-3.5-flash-lite', 0.3, 2.5, 0.03, null],
  ['gemini-3.1-pro-preview', 2, 12, 0.2, null], ['gemini-3.1-flash-lite', 0.25, 1.5, 0.025, null], ['gemini-3-flash-preview', 0.5, 3, 0.05, null],
  ['gemini-2.5-pro', 1.25, 10, 0.125, null], ['gemini-2.5-flash', 0.3, 2.5, 0.03, null], ['gemini-2.5-flash-lite', 0.1, 0.4, 0.01, null],
  // xAI
  ['grok-4.7', 2, 6, 0.5, null], ['grok-4.6', 2, 6, 0.5, null], ['grok-4.5', 2, 6, 0.3, null], ['grok-4.3', 1.25, 2.5, 0.2, null],
  // DeepSeek（低谷时段价）
  ['deepseek-v4-pro', 0.66, 1.98, 0.022, 0.66], ['deepseek-v4-flash', 0.15, 0.6, 0.003, 0.15],
  ['deepseek-v4.1-flash', 0.15, 0.6, 0.003, 0.15], ['deepseek-flash', 0.15, 0.6, 0.003, 0.15],
  ['deepseek-v3', 0.27, 1.1, null, null], ['deepseek-chat', 0.14, 0.28, null, null],
  // Moonshot / Zhipu / Alibaba / MiniMax / Xiaomi / Mistral
  ['kimi-k3.1-pro-highspeed', 4, 20, 0.2, 4], ['kimi-k3.1-pro', 2, 10, 0.2, 2], ['kimi-k3', 3, 15, 0.3, 3],
  ['kimi-k2.7-code', 0.95, 4, 0.19, null], ['kimi-k2.6', 0.95, 4, 0.16, null], ['kimi-k2.5', 0.6, 3, 0.1, null],
  ['glm-5.3', 1.4, 4.4, 0.26, null], ['glm-5.3-flashx', 0.37, 1.25, 0.075, null], ['glm-5.3-flash', 0.15, 0.5, 0.03, null], ['glm-5.2', 1.4, 4.4, 0.26, null], ['glm-5.1', 1.4, 4.4, 0.26, null],
  ['glm-5', 1, 3.2, 0.2, null], ['glm-4.7', 0.6, 2.2, 0.11, null], ['glm-4.6', 0.6, 2.2, 0.11, null],
  ['qwen3.8-max', 2, 6, null, null], ['qwen3.8-flash', 0.15, 0.47, 0.016, null],
  ['minimax-m3.1-flash', 0.15, 0.6, 0.015, null], ['minimax-m3', 0.3, 1.2, 0.06, null],
  ['mimo-v2.6-pro', 0.435, 0.87, 0.0036, null], ['mimo-v2.6-flash', 0.14, 0.28, 0.0028, null],
  ['mistral-large', 2, 6, null, null],
]

const PRICING: Record<string, ModelPrice> = Object.fromEntries(
  PRICE_ROWS.map(([id, input, output, cacheRead, cacheWrite]) => [id, { input, output, cacheRead, cacheWrite }]),
)
const KEYS_BY_LENGTH = Object.keys(PRICING).sort((a, b) => b.length - a.length)

/** 去掉渠道前缀（provider/model）、方括号变体与空白，转小写 */
export function normalizeModelForPricing(model: string): string {
  let value = String(model || '').toLowerCase().replace(/\[[^\]]*\]/g, '').replace(/\s+/g, '')
  const slash = value.lastIndexOf('/')
  if (slash >= 0) value = value.slice(slash + 1)
  return value
}

const memo = new Map<string, ModelPrice | null>()

/** 找模型单价：精确 → 去掉思考档/预览后缀 → 最长前缀/包含匹配；找不到返回 null（视为未计价）。 */
export function findModelPrice(model: string): ModelPrice | null {
  const key = normalizeModelForPricing(model)
  if (!key) return null
  const cached = memo.get(key)
  if (cached !== undefined) return cached
  let price: ModelPrice | null = Object.hasOwn(PRICING, key) ? PRICING[key]! : null
  if (!price) {
    const stripped = key.replace(/[-_](thinking|think|high|low|medium|xhigh|max|1m|preview|latest|free)$/g, '')
    price = Object.hasOwn(PRICING, stripped) ? PRICING[stripped]! : null
  }
  if (!price) {
    const hit = KEYS_BY_LENGTH.find((candidate) => key === candidate || key.startsWith(`${candidate}-`) || candidate.startsWith(`${key}-`) || key.includes(candidate))
    price = hit ? PRICING[hit]! : null
  }
  memo.set(key, price)
  return price
}

export interface PricedUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/** 估算成本（美元）；模型未收录单价时返回 null。 */
export function estimateCost(model: string, usage: PricedUsage): number | null {
  const price = findModelPrice(model)
  if (!price || (price.input === null && price.output === null)) return null
  return (
    usage.input * (price.input ?? 0)
    + usage.output * (price.output ?? 0)
    + usage.cacheRead * (price.cacheRead ?? 0)
    + usage.cacheWrite * (price.cacheWrite ?? 0)
  ) / 1e6
}
