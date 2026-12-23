/**
 * 部分 OpenAI 兼容站以 [DONE] 正常结束，却省略 finish_reason。
 * 仅在显式终止标记、有效正文或完整工具参数同时存在时补终态；EOF 不代表成功。
 */

interface ToolFragments {
  id: string
  name: string
  arguments: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const MAX_FRAME_LENGTH = 1_048_576

export function normalizePiCompletionsResponse(response: Response): Response {
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) return response
  let pending = ''
  let finished = false
  let invalid = false
  let hasText = false
  const tools = new Map<number, ToolFragments>()
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()

  const completeTools = (): boolean => tools.size > 0 && [...tools.values()].every(tool => {
    if (!tool.id || !tool.name || !tool.arguments.trim()) return false
    try { return isRecord(JSON.parse(tool.arguments)) } catch { return false }
  })
  const processFrame = (frame: string): string => {
    const lines = frame.split(/\r\n|\n|\r/)
    if (lines.some(line => /^event:\s*error\s*$/.test(line))) invalid = true
    const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n')
    if (!data) return frame
    if (data.trim() === '[DONE]') {
      if (finished || invalid || (!hasText && tools.size === 0) || (tools.size > 0 && !completeTools())) return frame
      finished = true
      const chunk = { choices: [{ index: 0, delta: {}, finish_reason: tools.size > 0 ? 'tool_calls' : 'stop' }] }
      return `data: ${JSON.stringify(chunk)}\n\n${frame}`
    }
    if (invalid) return frame
    try {
      const chunk: unknown = JSON.parse(data)
      if (!isRecord(chunk)) { invalid = true; return frame }
      if (chunk.error) invalid = true
      if (!Array.isArray(chunk.choices)) return frame // usage-only 帧不影响终止判断。
      for (const choice of chunk.choices) {
        if (!isRecord(choice) || (choice.index !== undefined && choice.index !== 0)) continue
        if (typeof choice.finish_reason === 'string' && choice.finish_reason) finished = true
        if (!isRecord(choice.delta)) continue
        if (typeof choice.delta.content === 'string' && choice.delta.content.trim()) hasText = true
        if (!Array.isArray(choice.delta.tool_calls)) continue
        for (const delta of choice.delta.tool_calls) {
          if (!isRecord(delta) || typeof delta.index !== 'number' || !Number.isInteger(delta.index) || delta.index < 0) { invalid = true; continue }
          const tool = tools.get(delta.index) ?? { id: '', name: '', arguments: '' }
          if (typeof delta.id === 'string') tool.id += delta.id
          if (isRecord(delta.function)) {
            if (typeof delta.function.name === 'string') tool.name += delta.function.name
            if (typeof delta.function.arguments === 'string') tool.arguments += delta.function.arguments
          }
          if (tool.arguments.length > MAX_FRAME_LENGTH) invalid = true
          tools.set(delta.index, tool)
          if (tools.size > 128) invalid = true
        }
      }
    } catch { invalid = true }
    return frame
  }
  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(bytes, controller) {
      pending += decoder.decode(bytes, { stream: true })
      let boundary: RegExpExecArray | null
      while ((boundary = /\r\n\r\n|\n\n|\r\r/.exec(pending))) {
        const end = boundary.index + boundary[0].length
        const frame = pending.slice(0, end)
        pending = pending.slice(end)
        controller.enqueue(encoder.encode(processFrame(frame)))
      }
      // 异常的大帧保持原样交给 Pi 报错，避免兼容层无限缓存。
      if (pending.length > MAX_FRAME_LENGTH) {
        invalid = true
        controller.enqueue(encoder.encode(pending))
        pending = ''
      }
    },
    flush(controller) {
      pending += decoder.decode()
      if (pending) controller.enqueue(encoder.encode(processFrame(pending)))
    },
  })
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  headers.delete('content-encoding')
  return new Response(response.body.pipeThrough(transform), { status: response.status, statusText: response.statusText, headers })
}
