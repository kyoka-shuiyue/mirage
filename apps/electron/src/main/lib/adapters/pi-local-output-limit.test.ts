import { expect, test } from 'bun:test'
import { streamSimple } from '@earendil-works/pi-ai/compat'
import { buildModel } from './pi-model-registry'
import { declaredLimits, localPersistentLimits } from './pi-local-output-limit'
import type { PiAgentQueryOptions } from './pi-agent-adapter'

const id = 'routed/example-flash'
const model = { id, max_output_tokens: 100_000, context_window: 512_000 }
const options: PiAgentQueryOptions = {
  model: id, provider: 'custom', apiKey: 'fake-only', sessionId: 'fixture', systemPrompt: '仅限测试', prompt: '测试', permissionMode: 'bypassPermissions',
  piAgentDir: '.', piSessionDir: '.', workMode: { enhanced: true, persistent: true, collaboration: false, fusion: false },
}

test('仅采纳唯一精确 ID 明示且安全的输出上限，不用上下文长度推算或按系列继承', () => {
  const read = (...data: unknown[]) => declaredLimits({ data }, id, 64_000, 200_000)?.maxTokens
  expect(read(model, { ...model, id: 'other' })).toBe(100_000)
  expect(read({ ...model, max_output_tokens: 32_000 })).toBe(32_000)
  expect(read({ ...model, max_output_tokens: 128_000 })).toBe(128_000)
  expect(read({ ...model, max_output_tokens: 160_000 })).toBe(128_000)
  for (const invalid of [
    [], [model, model], [{ id: 'example-flash', max_output_tokens: 100_000 }], [{ id, context_length: 128_000 }],
    [{ ...model, context_window: 90_000 }], [{ ...model, context_length: -10 }],
    ...[null, undefined, 0, -1, 64_000, 72_000.5, 210_000, '100000'].map(limit => [{ id, max_output_tokens: limit }]),
  ]) expect(read(...invalid)).toBeUndefined()
})

test('只读本机公开目录，不带凭据或用户输入，不跳转，异常回落到原本默认值', async () => {
  const requests: Array<{ method: string; path: string; auth: string | null }> = []
  const target = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req): Response {
    const { pathname, search } = new URL(req.url)
    requests.push({ method: req.method, path: pathname + search, auth: req.headers.get('authorization') })
    if (requests.length === 2) return Response.redirect(new URL('/ignored', req.url).href)
    if (requests.length === 3) return new Response('x'.repeat(2_100_000))
    if (requests.length === 4) return new Response('{')
    if (requests.length === 5) return new Response('forbidden', { status: 401 })
    return Response.json({ data: [model] })
  } })
  try {
    const url = 'http://127.0.0.1:' + target.port + '/v1'
    const limit = (change: Partial<PiAgentQueryOptions> = {}) =>
      localPersistentLimits({ ...options, baseUrl: url, ...change }, 64_000, 200_000)
    const skipped: Partial<PiAgentQueryOptions>[] = [
      { provider: 'openai' }, { workMode: undefined }, { workMode: { ...options.workMode!, persistent: false } },
      { workMode: { ...options.workMode!, allowCreative: false } }, { maxBudgetUsd: 1 }, { permissionMode: 'plan' },
      { baseUrl: 'http://127.0.0.1:0/v1' }, { compactRequest: true },
      { baseUrl: url + '?s=private' }, { baseUrl: url + '#key' }, { baseUrl: url + '/other' },
      { baseUrl: url.replace('127.0.0.1', 'test@127.0.0.1') }, { baseUrl: 'https://example.invalid/v1' },
      { baseUrl: 'http://localhost.example.invalid:12345/v1' }, { baseUrl: 'unparseable' },
    ]
    for (const change of skipped) expect(await limit(change)).toBeUndefined()
    expect(requests.length).toBe(0)
    expect(await limit({ baseUrl: url + '/' })).toEqual({ maxTokens: 100_000, contextWindow: 200_000 })
    expect(requests).toEqual([{ method: 'GET', path: '/v1/models', auth: null }])
    for (let i = 0; i < 4; i++) expect(await limit()).toBeUndefined()
    expect(requests.length).toBe(5)
    expect(requests.every(r => r.path === '/v1/models' && r.auth === null)).toBe(true)
  } finally { target.stop(true) }
})

test('本机目录无响应、连接中断时不阻塞本轮模型调用', async () => {
  const target = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch() {
    await Bun.sleep(1800)
    return Response.json({ data: [model] })
  } })
  const input = { ...options, baseUrl: 'http://127.0.0.1:' + target.port + '/v1' }
  try {
    expect(await localPersistentLimits(input, 64_000, 200_000)).toBeUndefined()
  } finally { target.stop(true) }
  expect(await localPersistentLimits(input, 64_000, 200_000)).toBeUndefined()
})

test.each([32_000, 32_768, 64_000, 96_000])('目录上限 %i，真实请求遵守明示输出限制和更小的上下文', async limit => {
  let requested = 0
  const window = limit === 32_768 ? limit : 100_000
  const modelInfo = { id, max_output_tokens: limit, context_window: window + 5_000, context_length: window }
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
    if (req.method === 'GET') return Response.json({ data: [modelInfo] })
    const body = await req.json() as { max_tokens?: number; max_completion_tokens?: number }
    requested = body.max_tokens ?? body.max_completion_tokens ?? 0
    if (requested > limit || requested + 8_000 > modelInfo.context_length) return new Response('context overflow', { status: 400 })
    const chunk = { id: 'ok', model: id, object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: { role: 'assistant', content: '完成' }, finish_reason: 'stop' }] }
    return new Response('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
  } })
  try {
    const sdk = await import('@earendil-works/pi-coding-agent')
    const { model: selected } = await buildModel(sdk, {
      ...options, baseUrl: 'http://127.0.0.1:' + server.port + '/v1',
    })
    expect(selected.contextWindow).toBe(window)
    expect(selected.maxTokens).toBe(limit)
    const response = await streamSimple(selected, {
      messages: [{ role: 'user', content: 'abcd'.repeat(8_000), timestamp: 1 }],
    }, { apiKey: 'fixture-only', maxRetries: 0 }).result()
    expect(response.errorMessage).toBeUndefined()
    expect(requested).toBeGreaterThan(0)
    expect(requested).toBeLessThanOrEqual(limit)
    expect(requested + 8_000).toBeLessThanOrEqual(window)
  } finally { server.stop(true) }
})
