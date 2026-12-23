import { describe, expect, test } from 'bun:test'
import { streamSimple } from '@earendil-works/pi-ai/compat'
import type { Api, Model } from '@earendil-works/pi-ai/compat'
import { installPiRequestProxyFetch, runWithPiCompletionsCompatibility } from './pi-request-proxy'
import { buildModel } from './pi-model-registry'
import type { PiAgentQueryOptions } from './pi-agent-adapter'

const frame = (delta: Record<string, unknown>, finish_reason: string | null = null): string =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\r\n\r\n`
const content = frame({ content: '你好，Mirage' })
const done = 'data: [DONE]\r\n\r\n'
const fixtureModel = (baseUrl: string): Model<Api> => ({
  id: 'grok-4.7', name: 'fixture', provider: 'fixture', api: 'openai-completions', baseUrl,
  reasoning: true, input: ['text'], contextWindow: 200000, maxTokens: 4000,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
})

async function replay(body: string, compatible = true, bytesAtATime = false) {
  const server = Bun.serve({ port: 0, fetch: () => {
    const bytes = new TextEncoder().encode(body)
    const responseBody = bytesAtATime ? new ReadableStream<Uint8Array>({
      start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close() },
    }) : body
    return new Response(responseBody, { headers: { 'Content-Type': 'text/event-stream' } })
  } })
  try {
    installPiRequestProxyFetch()
    return await runWithPiCompletionsCompatibility(compatible, () => streamSimple(
      fixtureModel(`http://127.0.0.1:${server.port}/v1`),
      { messages: [{ role: 'user', content: 'fixture', timestamp: 1 }] },
      { apiKey: 'fixture-key', maxRetries: 0 },
    ).result())
  } finally { server.stop(true) }
}

describe('真实 Pi 流式终止回归', () => {
  test.each([
    'workbuddy/deepseek-v4.1-flash-1017', 'deepseek-v4.1-1214', 'workbuddy/deepseek-v4.1-1214', 'raccoon/sn-deepseek-v4-1-flash-1214',
  ])('%s 路由 ID 保持原样，实际请求携带所选强度或显式关闭', async modelId => {
    const requests: Record<string, unknown>[] = []
    const server = Bun.serve({ port: 0, fetch: async request => {
      requests.push(await request.json() as Record<string, unknown>)
      return new Response(content + done, { headers: { 'Content-Type': 'text/event-stream' } })
    } })
    try {
      const sdk = await import('@earendil-works/pi-coding-agent')
      const { model } = await buildModel(sdk, { provider: 'custom', model: modelId, sessionId: 'fixture', apiKey: 'fixture-key', baseUrl: `http://127.0.0.1:${server.port}/v1` } as PiAgentQueryOptions)
      for (const reasoning of ['low', 'high', 'xhigh', 'max', undefined] as const) {
        await runWithPiCompletionsCompatibility(true, () => streamSimple(model, { messages: [{ role: 'user', content: 'fixture', timestamp: 1 }] }, { apiKey: 'fixture-key', reasoning, maxRetries: 0 }).result())
      }
      for (let i = 0; i < 4; i++) expect(requests[i]).toMatchObject({ model: modelId, thinking: { type: 'enabled' }, reasoning_effort: ['low', 'high', 'high', 'max'][i] })
      expect(requests[4]).toMatchObject({ model: modelId, thinking: { type: 'disabled' } })
      expect(requests[4]).not.toHaveProperty('reasoning_effort')
    } finally { server.stop(true) }
  }, 30_000)
  test('Given 省略 finish_reason When 原始 Pi 读取 Then 复现用户错误', async () => {
    const result = await replay(content + done, false)
    expect(result.stopReason).toBe('error')
    expect(result.errorMessage).toContain('Stream ended without finish_reason')
  })
  test('Given 有正文和 DONE When 兼容读取 Then 正常结束且 UTF-8 分片不丢字', async () => {
    const result = await replay(content + done, true, true)
    expect(result.stopReason).toBe('stop')
    expect(result.content).toContainEqual({ type: 'text', text: '你好，Mirage' })
  })
  test('Given 无 DONE 的 EOF When 兼容读取 Then 仍报截断错误', async () => {
    expect((await replay(content)).errorMessage).toContain('Stream ended without finish_reason')
  })
  test('Given 空流或只有 reasoning When DONE Then 不误报成功', async () => {
    expect((await replay(done)).stopReason).toBe('error')
    expect((await replay(frame({ reasoning_content: '正在思考' }) + done)).stopReason).toBe('error')
  })
  test('Given 完整工具 JSON When DONE Then 结束为 toolUse', async () => {
    const result = await replay(frame({ tool_calls: [{ index: 0, id: 'call_fixture', type: 'function', function: { name: 'read_file', arguments: '{"path":' } }] }) + frame({ tool_calls: [{ index: 0, function: { arguments: '"file.txt"}' } }] }) + done)
    expect(result.stopReason).toBe('toolUse')
    expect(result.content).toContainEqual({ type: 'toolCall', id: 'call_fixture', name: 'read_file', arguments: { path: 'file.txt' } })
  })
  test('Given 未完成工具参数和 DONE When 兼容读取 Then 不执行半截工具', async () => {
    expect((await replay(content + frame({ tool_calls: [{ index: 0, id: 'call_fixture', function: { name: 'read_file', arguments: '{"path":' } }] }) + done)).stopReason).toBe('error')
  })
  test('Given 业务错误或坏 JSON When DONE Then 保留失败', async () => {
    expect((await replay(content + 'data: {"error":{"message":"fixture failure"}}\n\n' + done)).stopReason).toBe('error')
    expect((await replay(content + 'data: {bad json}\n\n' + done)).stopReason).toBe('error')
  })
  test('Given 正常 finish_reason 与 usage When 读取 Then 保留长度终态与 token', async () => {
    const result = await replay(content + frame({}, 'length') + 'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":7,"total_tokens":19}}\n\n' + done)
    expect(result.stopReason).toBe('length')
    expect(result.usage.input).toBe(12)
    expect(result.usage.output).toBe(7)
  })
  test('Given 并发模型流 When 只一条启用兼容 Then 作用域互不影响', async () => {
    const [first, second] = await Promise.all([replay(content + done), replay(content + done, false)])
    expect(first.stopReason).toBe('stop')
    expect(second.stopReason).toBe('error')
  })
  test('Given GLM 旧 ID 或 Grok 所选深度 When 实际发请求 Then ID 和参数与能力一致', async () => {
    const requests: Record<string, unknown>[] = []
    const server = Bun.serve({ port: 0, fetch: async request => {
      requests.push(await request.json() as Record<string, unknown>)
      return new Response(content + done, { headers: { 'Content-Type': 'text/event-stream' } })
    } })
    try {
      const sdk = await import('@earendil-works/pi-coding-agent')
      for (const [provider, modelId, reasoning] of [['zhipu', ' GLM-5.3[1m] ', 'max'], ['custom', 'grok-4.7', 'xhigh']] as const) {
        const { model } = await buildModel(sdk, { provider, model: modelId, sessionId: 'fixture', apiKey: 'fixture-key', baseUrl: `http://127.0.0.1:${server.port}/v1` } as PiAgentQueryOptions)
        await runWithPiCompletionsCompatibility(true, () => streamSimple(model, { messages: [{ role: 'user', content: 'fixture', timestamp: 1 }] }, { apiKey: 'fixture-key', reasoning, maxRetries: 0 }).result())
      }
      expect(requests[0]).toMatchObject({ model: 'glm-5.3', thinking: { type: 'enabled' }, reasoning_effort: 'max' })
      expect(requests[1]).toMatchObject({ model: 'grok-4.7', reasoning_effort: 'xhigh' })
    } finally { server.stop(true) }
  })
})
