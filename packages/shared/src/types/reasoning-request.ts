import type { AgentThinkingLevel } from './agent'
import { normalizeReasoningCapabilityLevel, type ReasoningCapability, type ReasoningProfile, type ReasoningTransport } from './reasoning-profile'

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function removeOutputEffort(body: Record<string, unknown>): void {
  const output = record(body.output_config)
  if (!output || !('effort' in output)) return
  const { effort: _effort, ...rest } = output
  if (Object.keys(rest).length) body.output_config = rest
  else delete body.output_config
}

/** 最后一层请求约束：固定路由 / 未知能力不追加客户端 effort，保留其它请求字段。 */
export function applyReasoningRequestPolicy(
  payload: unknown,
  capability: ReasoningCapability,
  transport: ReasoningTransport,
  selectedLevel?: AgentThinkingLevel,
  profile?: ReasoningProfile,
): unknown {
  const original = record(payload)
  if (!original) return payload
  const body = { ...original }
  const controlled = capability.mode === 'adjustable' || capability.mode === 'toggle'
  if (!controlled) {
    delete body.thinking
    delete body.reasoning_effort
    delete body.enable_thinking
    delete body.reasoning
    removeOutputEffort(body)
    // Pi Google 的 hook 位于 SDK config 层；Chat 则使用 generationConfig。
    for (const key of ['config', 'generationConfig']) {
      const config = record(body[key])
      if (config && 'thinkingConfig' in config) {
        const { thinkingConfig: _thinking, ...rest } = config
        body[key] = rest
      }
    }
    return body
  }

  const level = normalizeReasoningCapabilityLevel(capability, selectedLevel) ?? capability.defaultLevel
  const encoding = profile?.encodings[transport]
  if (!encoding) return body // catalog 模型继续由 SDK 的协议编码负责
  const effort = encoding.effortMap[level] ?? (level === 'off' ? 'none' : level)
  switch (encoding.kind) {
    case 'minimax-thinking': {
      delete body.thinking
      if (profile?.id === 'minimax-m3') {
        body.thinking = { type: level === 'off' ? 'disabled' : 'adaptive' }
        removeOutputEffort(body)
        delete body.reasoning_effort
      } else {
        const miniMaxEffort = level === 'off' ? 'low' : effort
        if (transport === 'anthropic-messages') {
          body.output_config = { ...record(body.output_config), effort: miniMaxEffort }
        } else {
          body.reasoning_effort = miniMaxEffort
        }
      }
      break
    }
    case 'adaptive-effort': {
      const { budget_tokens: _budget, ...existing } = record(body.thinking) ?? {}
      body.thinking = level === 'off' ? { type: 'disabled' } : { ...existing, type: 'adaptive', display: 'summarized' }
      if (level !== 'off') body.output_config = { ...record(body.output_config), effort }
      break
    }
    case 'deepseek-output-effort':
      body.thinking = { type: level === 'off' ? 'disabled' : 'enabled' }
      if (level === 'off') removeOutputEffort(body)
      else body.output_config = { ...record(body.output_config), effort }
      break
    case 'anthropic-thinking-budget': {
      // 仅编码现有经过验证的预算档，不把 XHigh/Max 臆造为某个 token 数。
      const budgets: Partial<Record<AgentThinkingLevel, number>> = { minimal: 1024, low: 2048, medium: 8192, high: 16384 }
      const budget = budgets[level]
      if (level === 'off') body.thinking = { type: 'disabled' }
      else if (budget) body.thinking = { type: 'enabled', budget_tokens: budget, display: 'summarized' }
      break
    }
    case 'openai-reasoning-effort':
    case 'zai-thinking-effort': {
      // 只有模型明确映射 none 才发送；DeepSeek/GLM 的关闭由 thinking 控制。
      const omitEffort = level === 'off' && encoding.effortMap.off == null
      if (transport === 'openai-responses') {
        if (!omitEffort) body.reasoning = { ...record(body.reasoning), effort }
        if (profile?.id.startsWith('deepseek')) {
          delete body.thinking
          delete body.reasoning_effort
        }
        break
      }
      if (omitEffort) delete body.reasoning_effort
      else body.reasoning_effort = effort
      if (encoding.kind === 'zai-thinking-effort' || profile?.id.startsWith('deepseek')) body.thinking = { type: level === 'off' ? 'disabled' : 'enabled' }
      break
    }
    case 'google-thinking-level': {
      const key = record(body.config) ? 'config' : 'generationConfig'
      const config = record(body[key])
      body[key] = { ...config, thinkingConfig: { ...record(config?.thinkingConfig), thinkingLevel: effort.toUpperCase() } }
      break
    }
  }
  return body
}
