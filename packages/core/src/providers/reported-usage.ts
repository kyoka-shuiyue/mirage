/** 把供应商的累计回执换成互不重叠的四类 Token。流式更新只替换本次调用的计数。 */
export interface ReportedUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

// 四类结果无法还原先到的缓存明细或 Google 的工具、思考分项。
// 按同一请求的上一份回执保留累计值，不把内部字段带入 onUsage。
interface PromptUsage {
  prompt: number
  toolPrompt: number
  candidates: number
  thoughts: number
}

const promptUsage = new WeakMap<ReportedUsage, PromptUsage>()

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

export function readReportedUsage(data: string, previous?: ReportedUsage): ReportedUsage | undefined {
  if (!data.includes('"usage"') && !data.includes('"usageMetadata"')) return previous
  let row: Record<string, unknown>
  try { row = object(JSON.parse(data)) } catch { return previous }
  const google = object(row.usageMetadata)
  const u = object(row.usage ?? object(row.message).usage ?? object(row.response).usage)
  // Anthropic 单独报告普通输入、缓存读取和缓存写入。
  if (row.type === 'message_start' || row.type === 'message_delta') {
    const input = count(u.input_tokens)
    const output = count(u.output_tokens)
    const cacheRead = count(u.cache_read_input_tokens)
    const cacheWrite = count(u.cache_creation_input_tokens)
    if ([input, output, cacheRead, cacheWrite].every(v => v === undefined)) return previous
    return {
      input: input ?? previous?.input ?? 0,
      output: output ?? previous?.output ?? 0,
      cacheRead: cacheRead ?? previous?.cacheRead ?? 0,
      cacheWrite: cacheWrite ?? previous?.cacheWrite ?? 0,
    }
  }

  // OpenAI 与 Google 的总输入包含缓存。先逐项合并累计回执，再扣除缓存。
  const prompt = count(row.usageMetadata ? google.promptTokenCount : u.prompt_tokens ?? u.input_tokens)
  const candidates = count(row.usageMetadata ? google.candidatesTokenCount : u.completion_tokens ?? u.output_tokens)
  const toolPrompt = count(google.toolUsePromptTokenCount)
  const thoughts = count(google.thoughtsTokenCount)
  const cached = row.usageMetadata
    ? count(google.cachedContentTokenCount)
    : count(object(u.prompt_tokens_details ?? u.input_tokens_details).cached_tokens ?? u.prompt_cache_hit_tokens)
  if ([prompt, candidates, toolPrompt, thoughts, cached].every(v => v === undefined)) return previous

  const prior = previous && promptUsage.get(previous)
  const totals = {
    prompt: prompt ?? prior?.prompt ?? (previous ? previous.input + previous.cacheRead : 0),
    candidates: candidates ?? prior?.candidates ?? previous?.output ?? 0,
    toolPrompt: toolPrompt ?? prior?.toolPrompt ?? 0,
    thoughts: thoughts ?? prior?.thoughts ?? 0,
  }
  const cacheRead = cached ?? previous?.cacheRead ?? 0
  const usage = {
    input: Math.max(0, totals.prompt - cacheRead) + totals.toolPrompt,
    output: totals.candidates + totals.thoughts,
    cacheRead,
    cacheWrite: previous?.cacheWrite ?? 0,
  }
  promptUsage.set(usage, totals)
  return usage
}
