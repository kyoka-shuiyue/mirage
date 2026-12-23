import { describe, expect, test } from 'bun:test'
import { streamSimple } from '@earendil-works/pi-ai/compat'
import { Type } from 'typebox'
import { resolveReasoningCapability, resolveReasoningProfile } from '@proma/shared'
import { buildModel, buildXaiModel, listCodexModels, resolvePiReasoningCapability } from './pi-model-registry'
import type { PiAgentQueryOptions } from './pi-agent-adapter'
import { injectOpenAIReasoningLevel } from './pi-openai-reasoning-request-settings'
import { completeCodexTitleRequest } from './pi-codex-title-generator'

const input = (provider: PiAgentQueryOptions['provider'], model: string): PiAgentQueryOptions => ({
  provider, model, apiKey: 'fixture-key', baseUrl: 'https://fixture.invalid/v1', sessionId: 'fixture',
} as PiAgentQueryOptions)

describe('新模型的思考与注册契约', () => {
  test.each([
    ['gpt-6.2-sol', 'GPT-6.2 Sol', 500_000],
    ['gpt-6.2-astra', 'GPT-6.2 Astra', 272_000],
    ['gpt-6.3-astra', 'GPT-6.3 Astra', 272_000],
  ] as const)('Given Pi 的订阅目录 When 选择 %s Then 保留模型 ID、协议和原生上下文', async (id, name, contextWindow) => {
    const sdk = await import('@earendil-works/pi-coding-agent')
    const models = await listCodexModels()
    expect(models.filter(model => model.id === id)).toEqual([{ id, name }])
    const { model } = await buildModel(sdk, {
      ...input('openai-codex', id),
      codexOAuthCredentials: { access: 'fixture-access', refresh: 'fixture-refresh', expires: Date.now() + 3600_000, accountId: 'fixture-account' },
    })
    expect(model).toMatchObject({ id, contextWindow, api: 'openai-codex-responses', provider: 'openai-codex', input: ['text', 'image'] })
    expect(await resolvePiReasoningCapability('openai-codex', id)).toMatchObject({
      mode: 'adjustable', levels: ['low', 'medium', 'high', 'xhigh', 'max'],
    })
  })
  test.each(['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6.3-astra'])('Given %s When 解析 Then 只显示 low 到 max', (modelId) => {
    const profile = resolveReasoningProfile({ modelId, transport: 'openai-responses' })
    expect(profile?.levels).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    expect(profile?.normalize('off')).toBe('low')
  })
  test('Given Luna When 解析 Then 可关闭并支持 max', () => {
    expect(resolveReasoningProfile({ modelId: 'gpt-6-luna', transport: 'openai-responses' })?.levels).toEqual(['off', 'low', 'medium', 'high', 'xhigh', 'max'])
  })
  test.each(['openai-completions', 'openai-responses'] as const)('Given GPT-6 Sol When 通过 %s 解析 Then 保留关闭思考且不混用 6.1 限制', (transport) => {
    const profile = resolveReasoningProfile({ modelId: 'gpt-6-sol', transport })
    expect(profile?.levels).toEqual(['off', 'low', 'medium', 'high', 'xhigh', 'max'])
    expect(profile?.normalize('off')).toBe('off')
    expect(profile?.encodings[transport]?.effortMap?.off).toBe('none')
  })
  test('Given 两代 Sol When 实际 Pi 注册并注入关闭思考 Then 分别发送 none 与 low', async () => {
    const sdk = await import('@earendil-works/pi-coding-agent')
    for (const [modelId, expected] of [['gpt-6-sol', 'none'], ['gpt-6.1-sol', 'low']] as const) {
      const { model } = await buildModel(sdk, input('openai', modelId))
      expect(model.api).toBe('openai-responses')
      expect(model.thinkingLevelMap?.off).toBe(expected === 'none' ? 'none' : null)
      expect(injectOpenAIReasoningLevel({ model: modelId }, { thinkingLevel: 'off' })).toEqual({ model: modelId, reasoning: { effort: expected } })
    }
  })
  test.each(['claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5', 'anthropic/claude-opus-5.5'])('Given %s When 解析 Then 使用原生 adaptive 档位且没有 minimal', (modelId) => {
    expect(resolveReasoningProfile({ modelId, transport: 'anthropic-messages' })?.levels).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
  })
  test.each(['grok-4.6', 'grok-4.7', 'x-ai/grok-4.7'])('Given %s When 解析 Then 支持 low 到 xhigh 且 max 归一为 xhigh', (modelId) => {
    const profile = resolveReasoningProfile({ modelId, transport: 'openai-completions' })
    expect(profile?.levels).toEqual(['low', 'medium', 'high', 'xhigh'])
    expect(profile?.normalize('max')).toBe('xhigh')
  })
  test.each(['grok-4', 'grok-4-fast-reasoning', 'grok-4.20-reasoning', 'grok-4.20-non-reasoning', 'grok-2-vision-1212'])('Given 不可调 %s When 解析 Then 隐藏深度设置', async (model) => {
    expect(['automatic', 'unsupported']).toContain((await resolvePiReasoningCapability('custom', model)).mode)
  })
  test('Given 固定思考 profile 与旧 catalog When 解析 Then 不回退到虚假档位', () => {
    const profile = resolveReasoningProfile({ modelId: 'grok-4', transport: 'openai-completions' })
    expect(profile).toBeDefined()
    expect(resolveReasoningCapability({ profile, catalog: { reasoning: true } }).mode).toBe('automatic')
  })
  test('Given Grok 4.20 多代理版 When 解析 Responses Then 保留官方 effort 档位而不误判为固定思考', () => {
    const profile = resolveReasoningProfile({ modelId: 'grok-4.20-multi-agent', transport: 'openai-responses' })
    expect(resolveReasoningCapability({ profile })?.levels).toEqual(['low', 'medium', 'high', 'xhigh'])
    expect(injectOpenAIReasoningLevel({ model: 'grok-4.20-multi-agent' }, { thinkingLevel: 'xhigh' })).toEqual({ model: 'grok-4.20-multi-agent', reasoning: { effort: 'xhigh' } })
  })
  test('Given 最新 Claude When 真实 Pi 注册 Then 使用 adaptive 并拒绝 off/minimal', async () => {
    const sdk = await import('@earendil-works/pi-coding-agent')
    const { model } = await buildModel(sdk, input('anthropic', 'claude-opus-5-5'))
    expect(model.compat).toMatchObject({ forceAdaptiveThinking: true })
    expect(model.thinkingLevelMap).toMatchObject({ off: null, minimal: null, xhigh: 'xhigh', max: 'max' })
  })
  test('Given 智谱 GLM 大小写与旧后缀 When 真实 Pi 注册 Then 使用规范 ID', async () => {
    const sdk = await import('@earendil-works/pi-coding-agent')
    const { model } = await buildModel(sdk, input('zhipu-coding', ' GLM-5.3[1m] '))
    expect(model.id).toBe('glm-5.3')
    expect(model.thinkingLevelMap).toMatchObject({ off: null, medium: null, xhigh: null, max: 'max' })
  })
  test('Given 第三方模型标识 When 注册 Then 保留大小写与路由前缀', async () => {
    const sdk = await import('@earendil-works/pi-coding-agent')
    expect((await buildModel(sdk, input('custom', 'route/GLM-5.3'))).model.id).toBe('route/GLM-5.3')
  })
  test('Given GPT-6 响应与历史 effort When 注入 Then 以所选档位覆盖并保留 summary', () => {
    expect(injectOpenAIReasoningLevel({ model: 'gpt-6.1-sol', reasoning: { effort: 'high', summary: 'auto' } }, { thinkingLevel: 'max' })).toEqual({ model: 'gpt-6.1-sol', reasoning: { effort: 'max', summary: 'auto' } })
  })
  test('Given xAI 指定不存在的模型 When 构建 Then 报错而非静默换模型', async () => {
    const sdk = await import('@earendil-works/pi-coding-agent')
    await expect(buildXaiModel(sdk, { channelId: 'fixture', model: 'missing-model', xaiOAuthCredentials: { access: 'fixture', refresh: 'fixture', expires: Date.now() + 3600000 } })).rejects.toThrow('missing-model')
  })
  test('Given 固定思考 Grok When 注入 Responses Then 删除不支持的 effort', () => {
    expect(injectOpenAIReasoningLevel({ model: 'grok-4', reasoning: { effort: 'high' } }, { thinkingLevel: 'high' })).toEqual({ model: 'grok-4' })
  })
  test('Given 原生 OpenAI 的 Sol When 注册 Then 自动采用 Responses', async () => {
    const sdk = await import('@earendil-works/pi-coding-agent')
    expect((await buildModel(sdk, input('openai', 'gpt-6.1-sol'))).model.api).toBe('openai-responses')
    expect((await buildModel(sdk, input('custom', 'gpt-6.1-sol'))).model.api).toBe('openai-completions')
  })
  test.each(['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.3-astra'])(
    'Given 原生 OpenAI Key 与 %s When 强推理使用函数工具 Then 通过 Responses 返回工具调用',
    async (modelId) => {
      const requests: Array<{ path: string; body: Record<string, unknown> }> = []
      const item = { type: 'function_call', id: 'fc_fixture', call_id: 'call_fixture', name: 'fixture_lookup', arguments: '{}', status: 'completed' }
      const response = { id: 'resp_fixture', model: modelId, status: 'completed', output: [item], usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 } }
      const server = Bun.serve({ port: 0, fetch: async (request) => {
        const path = new URL(request.url).pathname
        requests.push({ path, body: await request.json() as Record<string, unknown> })
        if (path !== '/v1/responses') {
          return Response.json({ error: { message: `Function tools with reasoning_effort are not supported for ${modelId} in /v1/chat/completions.`, type: 'invalid_request_error' } }, { status: 400 })
        }
        const events = [
          { type: 'response.created', response },
          { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', arguments: '' } },
          { type: 'response.output_item.done', output_index: 0, item },
          { type: 'response.completed', response },
        ]
        return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } })
      } })
      try {
        const sdk = await import('@earendil-works/pi-coding-agent')
        const { model } = await buildModel(sdk, { ...input('openai', modelId), baseUrl: `http://127.0.0.1:${server.port}/v1` })
        const result = await streamSimple(model, {
          messages: [{ role: 'user', content: 'fixture', timestamp: 1 }],
          tools: [{ name: 'fixture_lookup', description: '读取固定测试值', parameters: Type.Object({}) }],
        }, { apiKey: 'fixture-key', reasoning: 'xhigh', maxRetries: 0 }).result()
        expect(result.errorMessage).toBeUndefined()
        expect(requests).toHaveLength(1)
        expect(requests[0]).toMatchObject({ path: '/v1/responses', body: {
          model: modelId, reasoning: { effort: 'xhigh' }, tools: [{ type: 'function', name: 'fixture_lookup' }],
        } })
        expect(result.stopReason).toBe('toolUse')
        expect(result.content).toContainEqual({ type: 'toolCall', id: 'call_fixture|fc_fixture', name: 'fixture_lookup', arguments: {} })
      } finally { server.stop(true) }
    },
  )
  test('Given GPT-6 Astra 标题请求 When 选择最低思考 Then 使用 low 而非无效 none', async () => {
    const sdk = await import('@earendil-works/pi-coding-agent')
    const { model } = await buildModel(sdk, input('openai', 'gpt-6-astra'))
    let effort: string | undefined
    await completeCodexTitleRequest({ complete: async (_model, _context, options) => {
      effort = options.reasoningEffort
      return { stopReason: 'stop', content: [{ type: 'text', text: '测试标题' }] }
    } }, { ...model, api: 'openai-codex-responses' }, 'fixture', {
      installRequestProxyFetch: () => {}, runWithRequestProxy: (_dispatcher, operation) => operation(),
      closeRequestProxyDispatcher: async () => {},
    })
    expect(effort).toBe('low')
  })
})
