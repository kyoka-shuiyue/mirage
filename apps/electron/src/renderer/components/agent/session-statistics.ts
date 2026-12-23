import type { SDKAssistantMessage, SDKUserMessage, SDKMessage, SessionTokenUsageView } from '@proma/shared'

export interface SessionStatistics {
  rounds: number
  steps: number
  tokensPerSecond?: number
  total: SessionTokenUsageView['total']
}

/** 低于该生成时长的样本不用于测速（毫秒）：中转站一次吐出整段、旧版本只从首个可见增量计时 */
const MIN_SPEED_SAMPLE_MS = 500
/** 整个会话累计到一定数量和时长再首次显示，短工具步骤也要计入总数。 */
const MIN_SPEED_WINDOW_TOKENS = 20
const MIN_SPEED_WINDOW_MS = 1000

/** 完整消息与实时消息可能重叠；按 UUID 替换，工具结果不计作用户轮次。 */
export function summarizeSessionStatistics(persisted: SDKMessage[], live: SDKMessage[]): SessionStatistics {
  const messages: Array<SDKAssistantMessage | SDKUserMessage> = []
  const indices = new Map<string, number>()
  for (const message of [...persisted, ...live]) {
    if (message.type !== 'assistant' && message.type !== 'user') continue
    const item = message as SDKAssistantMessage | SDKUserMessage
    if (item.parent_tool_use_id) continue
    const previous = item.uuid ? indices.get(item.uuid) : undefined
    if (previous != null) {
      const saved = messages[previous]
      // 完整记录有最终用量和耗时。历史与实时流交接时，旧的增量不能把它覆盖掉。
      if (saved?.type === 'assistant' && saved._generationDurationMs != null
        && item.type === 'assistant' && item._generationDurationMs == null && !item.error) continue
      messages[previous] = item
    } else {
      if (item.uuid) indices.set(item.uuid, messages.length)
      messages.push(item)
    }
  }
  const result: SessionStatistics = { rounds: 0, steps: 0, total: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }
  let measuredTokens = 0
  let generationMs = 0
  for (const message of messages) {
    if (message.type === 'user') {
      if (message.message?.content?.some(block => block.type !== 'tool_result' && (block.type !== 'text' || typeof block.text === 'string' && block.text.trim()))) {
        result.rounds += 1
      }
    } else if (message.type === 'assistant') {
      result.steps += 1
      const usage = message.message.usage
      if (usage) {
        result.total.input += usage.input_tokens
        result.total.output += usage.output_tokens ?? 0
        result.total.cacheRead += usage.cache_read_input_tokens ?? 0
        result.total.cacheWrite += usage.cache_creation_input_tokens ?? 0
      }
      // 耗时来自模型流起止，工具运行和用户停顿不在分母里。
      const duration = message._generationDurationMs
      const outputTokens = usage?.output_tokens ?? 0
      if (duration != null && Number.isFinite(duration) && duration >= MIN_SPEED_SAMPLE_MS
        && Number.isFinite(outputTokens) && outputTokens > 0 && !message.error) {
        measuredTokens += outputTokens
        generationMs += duration
      }
    }
  }
  if (generationMs >= MIN_SPEED_WINDOW_MS && measuredTokens >= MIN_SPEED_WINDOW_TOKENS) {
    result.tokensPerSecond = measuredTokens * 1000 / generationMs
  }
  return result
}

export function cacheHitPercent(total: SessionTokenUsageView['total']): number | undefined {
  const input = total.input + total.cacheRead + total.cacheWrite
  return input > 0 ? Math.round(total.cacheRead / input * 100) : undefined
}

export function tokenTotal(total: SessionTokenUsageView['total']): number {
  return total.input + total.output + total.cacheRead + total.cacheWrite
}
