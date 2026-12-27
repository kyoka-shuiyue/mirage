import { describe, expect, test } from 'bun:test'
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { streamSimple } from '@earendil-works/pi-ai/compat'
import { AnthropicAdapter, GoogleAdapter, OpenAIAdapter, OpenAIResponsesAdapter } from '@proma/core'
import { inferReasoningTransport, type AgentThinkingLevel } from '@proma/shared'
import { buildModel, resolvePiReasoningCapability, toReasoningTransport } from './pi-model-registry'
import { createReasoningCapabilityExtension } from './pi-reasoning-capability'
import { resolvePiThinkingLevel } from '../agent-thinking-level'
import type { PiAgentQueryOptions } from './pi-agent-adapter'

describe('Kimi K3.2 Flash 在小浣熊的真实请求编码', () => {
  test('Agent 与 Chat 保留实际路由，五档一一对应，旧关闭值使用最低档', async () => {
    const modelId = 'raccoon/sn-kimi-k3-2-flash'
    const fixture = { baseUrl: 'http://127.0.0.1:1', apiKey: 'fixture', modelId }
    const sdk = await import('@earendil-works/pi-coding-agent')
    const capability = await resolvePiReasoningCapability('custom', modelId)
    const levels = ['low', 'medium', 'high', 'xhigh', 'max'] as const
    expect(capability).toMatchObject({ mode: 'adjustable', levels, defaultLevel: 'max' })
    const { model } = await buildModel(sdk, {
      provider: 'custom', model: modelId, sessionId: 'kimi-test', apiKey: fixture.apiKey, baseUrl: fixture.baseUrl,
      permissionMode: 'plan', prompt: 'fixture', systemPrompt: '', piAgentDir: '.', piSessionDir: '.',
    })
    const transport = toReasoningTransport(model.api)
    expect(transport).toBe('openai-completions')
    const adapter = new OpenAIAdapter('custom')
    for (const saved of [...levels, 'off'] as const) {
      const level = resolvePiThinkingLevel({}, { reasoningLevel: saved }, 'custom', modelId, capability)
      const expected = saved === 'off' ? 'low' : saved
      expect(level).toBe(expected)
      const request = adapter.buildStreamRequest({ ...fixture, history: [], userMessage: 'fixture', readImageAttachments: () => [],
        thinkingEnabled: true, thinkingLevel: level, reasoningCapability: capability })
      let rewrite: ((event: { payload: unknown }) => unknown) | undefined
      createReasoningCapabilityExtension({ capability, modelId, transport, thinkingLevel: level })({
        on: (_name: string, handler: typeof rewrite) => { rewrite = handler },
      } as unknown as ExtensionAPI)
      let captured: unknown
      await streamSimple(model, { messages: [{ role: 'user', content: 'fixture', timestamp: 1 }] }, {
        apiKey: fixture.apiKey, reasoning: expected, maxRetries: 0,
        onPayload: payload => { captured = rewrite!({ payload }); throw new Error('测试截断，禁止联网') },
      }).result()
      for (const body of [captured, JSON.parse(request.body) as unknown]) {
        expect(body).toMatchObject({ model: modelId, reasoning_effort: expected })
        expect(body).not.toHaveProperty('thinking')
      }
    }
  }, 30_000)
})

describe('DeepSeek 1214 的思考强度', () => {
  const levels = ['off', 'low', 'high', 'xhigh', 'max'] as const

  test.each([
    ['custom', 'raccoon/sn-deepseek-v4-1-flash-1214'],
    ['custom', 'deepseek-v4.1-1214'],
    ['deepseek', 'deepseek-v4.1-1214'],
    ['openai-responses', 'deepseek-v4.1-1214'],
  ] as const)('%s / %s 的 Pi 与 Chat 发送同一档位，关闭时不残留旧强度', async (provider, modelId) => {
    const fixture = { baseUrl: 'http://127.0.0.1:1', apiKey: 'fixture', modelId }
    const sdk = await import('@earendil-works/pi-coding-agent')
    const capability = await resolvePiReasoningCapability(provider, modelId)
    expect(capability).toMatchObject({ mode: 'adjustable', levels, defaultLevel: 'high' })
    const { model } = await buildModel(sdk, {
      provider, model: modelId, sessionId: 'deepseek-test', apiKey: fixture.apiKey, baseUrl: fixture.baseUrl,
      permissionMode: 'plan', prompt: 'fixture', systemPrompt: '', piAgentDir: '.', piSessionDir: '.',
    })
    const transport = toReasoningTransport(model.api)
    expect(transport).toBe(inferReasoningTransport(provider))
    const adapter = provider === 'deepseek' ? new AnthropicAdapter(provider)
      : provider === 'custom' ? new OpenAIAdapter(provider) : new OpenAIResponsesAdapter()
    for (const level of levels) {
      const enabled = level !== 'off'
      const effort = level === 'xhigh' ? 'high' : level
      const request = adapter.buildStreamRequest({ ...fixture, history: [], userMessage: 'fixture', readImageAttachments: () => [],
        thinkingEnabled: enabled, thinkingLevel: level, reasoningCapability: capability })
      let rewrite: ((event: { payload: unknown }) => unknown) | undefined
      createReasoningCapabilityExtension({ capability, modelId, transport, thinkingLevel: level })({
        on: (_name: string, handler: typeof rewrite) => { rewrite = handler },
      } as unknown as ExtensionAPI)
      let captured: unknown
      await streamSimple(model, { messages: [{ role: 'user', content: 'fixture', timestamp: 1 }] }, {
        apiKey: fixture.apiKey, reasoning: level === 'off' ? undefined : level, maxRetries: 0,
        onPayload: payload => { captured = rewrite!({ payload }); throw new Error('测试截断，禁止联网') },
      }).result()
      for (const body of [captured, JSON.parse(request.body) as unknown]) {
        expect(body).toMatchObject({ model: modelId })
        if (provider === 'openai-responses') {
          expect(body).toMatchObject({ reasoning: { effort: enabled ? effort : 'none' } })
          expect(body).not.toHaveProperty('thinking')
        } else {
          expect(body).toMatchObject({ thinking: { type: enabled ? 'enabled' : 'disabled' } })
          expect(body).not.toHaveProperty('thinking.budget_tokens')
          expect(body).not.toHaveProperty('reasoning')
        }
        if (provider === 'custom' && enabled) expect(body).toHaveProperty('reasoning_effort', effort)
        else expect(body).not.toHaveProperty('reasoning_effort')
        if (provider === 'deepseek' && enabled) expect(body).toHaveProperty('output_config.effort', effort)
        else expect(body).not.toHaveProperty('output_config.effort')
      }
    }
    const title = JSON.parse(adapter.buildTitleRequest({ ...fixture, prompt: '生成标题' }).body)
    expect(title.model).toBe(modelId)
    for (const key of ['output_config.effort', 'reasoning_effort', 'reasoning.effort']) expect(title).not.toHaveProperty(key)
  })
})

describe('MiniMax 的实际请求协议', () => {
  test.each([
    ['minimax', 'MiniMax-M4', 'xhigh', { output_config: { effort: 'xhigh' } }],
    ['custom', 'gateway/MiniMax-M3.1-Flash', 'max', { reasoning_effort: 'max' }],
    ['minimax', 'MiniMax-M3', 'off', { thinking: { type: 'disabled' } }],
  ] as const)('Given %s / %s When Pi 发送 %s Then 使用该型号的原生字段', async (provider, modelId, level, fields) => {
    const sdk = await import('@earendil-works/pi-coding-agent')
    const capability = await resolvePiReasoningCapability(provider, modelId)
    const { model } = await buildModel(sdk, { provider, model: modelId, apiKey: 'fixture', baseUrl: 'http://127.0.0.1:1', sessionId: 'minimax-test' } as PiAgentQueryOptions)
    expect(model.contextWindow).toBe(1_000_000)
    let rewrite: ((event: { payload: unknown }) => unknown) | undefined
    createReasoningCapabilityExtension({ capability, modelId, transport: toReasoningTransport(model.api), thinkingLevel: level })({
      on: (_name: string, handler: typeof rewrite) => { rewrite = handler },
    } as unknown as ExtensionAPI)
    let captured: Record<string, unknown> | undefined
    await streamSimple(model, { messages: [{ role: 'user', content: 'fixture', timestamp: 1 }] }, {
      apiKey: 'fixture', reasoning: level === 'off' ? undefined : level, maxRetries: 0,
      onPayload: payload => { captured = rewrite!({ payload }) as Record<string, unknown>; throw new Error('fixture: stopped before network') },
    }).result()
    expect(captured).toMatchObject({ model: modelId, ...fields })
    if (modelId === 'MiniMax-M3') expect(captured).not.toHaveProperty('output_config')
    else expect(captured).not.toHaveProperty('thinking')
  })

  test('Given 新旧 MiniMax 型号 When 普通 Chat 发消息或生成标题 Then 适配强制思考与 M3 开关', () => {
    const input = { baseUrl: 'http://127.0.0.1:1', apiKey: 'fixture', history: [], userMessage: 'fixture', readImageAttachments: () => [], thinkingEnabled: false }
    const anthropic = new AnthropicAdapter('minimax')
    const openai = new OpenAIAdapter('custom')
    const body = JSON.parse(anthropic.buildStreamRequest({ ...input, modelId: 'MiniMax-M4' }).body)
    expect(body).toMatchObject({ model: 'MiniMax-M4', output_config: { effort: 'low' } })
    expect(body.max_tokens).toBeGreaterThan(2048)
    expect(body).not.toHaveProperty('thinking')
    const flash = JSON.parse(openai.buildStreamRequest({ ...input, modelId: 'MiniMax-M3.1-Flash', thinkingEnabled: true, thinkingLevel: 'medium' }).body)
    expect(flash.reasoning_effort).toBe('medium')
    const m3 = JSON.parse(openai.buildStreamRequest({ ...input, modelId: 'MiniMax-M3', thinkingEnabled: true }).body)
    expect(m3.thinking).toEqual({ type: 'adaptive' })
    expect(m3).not.toHaveProperty('reasoning_effort')
    const title = { baseUrl: input.baseUrl, apiKey: input.apiKey, modelId: 'MiniMax-M4', prompt: 'fixture' }
    expect(JSON.parse(anthropic.buildTitleRequest(title).body)).toMatchObject({ max_tokens: 2048, output_config: { effort: 'low' } })
    expect(JSON.parse(openai.buildTitleRequest(title).body)).toMatchObject({ max_tokens: 2048, reasoning_effort: 'low' })
  })
})

describe('固定路由的最终请求契约', () => {
  test('Given OpenAI 渠道自动切换 Responses When 编码 Then 以实际协议为准', async () => {
    const sdk = await import('@earendil-works/pi-coding-agent')
    const { model } = await buildModel(sdk, { provider: 'openai', model: 'gpt-6.1-sol', apiKey: 'fixture', baseUrl: 'http://127.0.0.1:1', sessionId: 'protocol-test' } as PiAgentQueryOptions)
    expect(toReasoningTransport(model.api)).toBe('openai-responses')
    expect(toReasoningTransport('openai-codex-responses')).toBe('openai-responses')
  })
  test('Given 固定路由 When 生成辅助标题 Then 也不追加关闭思考参数', () => {
    const request = new AnthropicAdapter('anthropic-compatible').buildTitleRequest({ baseUrl: 'http://127.0.0.1:1', apiKey: 'fixture', modelId: 'gemini-4-hydrogen-xhigh', prompt: 'fixture' })
    expect(JSON.parse(request.body)).not.toHaveProperty('thinking')
  })
  test('Given Gemini 网关未声明 XHigh 预算编码 Then 不把渠道声明映射成普通 high', async () => {
    const capability = await resolvePiReasoningCapability('anthropic-compatible', 'gemini-4-hydrogen', { mode: 'adjustable', levels: ['low', 'xhigh'], defaultLevel: 'xhigh' })
    expect(capability.mode).toBe('automatic')
  })
  test('Given DeepSeek 后续 Flash When 关闭思考 Then 保留 disabled 且不造 none effort', () => {
    const request = new OpenAIAdapter('custom').buildStreamRequest({ baseUrl: 'http://127.0.0.1:1', apiKey: 'fixture', modelId: 'deepseek-v4.2-flash', history: [], userMessage: 'fixture', readImageAttachments: () => [], thinkingEnabled: false })
    expect(JSON.parse(request.body)).toMatchObject({ thinking: { type: 'disabled' } })
    expect(JSON.parse(request.body)).not.toHaveProperty('reasoning_effort')
  })
  test('Given Hydrogen XHigh 与旧档位/Ultra When 发送前执行真实扩展 Then 保留 ID 且没有冲突参数', async () => {
    const sdk = await import('@earendil-works/pi-coding-agent')
    const modelId = 'gemini-4-hydrogen-xhigh'
    for (const provider of ['anthropic-compatible', 'custom', 'openai-responses', 'google'] as const) {
      const capability = await resolvePiReasoningCapability(provider, modelId)
      const { model } = await buildModel(sdk, { provider, model: modelId, apiKey: 'fixture', baseUrl: 'http://127.0.0.1:1', sessionId: 'route-test' } as PiAgentQueryOptions)
      for (const requested of ['off', 'low', 'medium', 'high', 'xhigh', 'max'] as const) {
        expect(resolvePiThinkingLevel({}, { reasoningLevel: requested }, provider, modelId, capability)).toBe('xhigh')
        expect(resolvePiThinkingLevel({}, { reasoningLevel: requested, ultraMode: true }, provider, modelId, capability)).toBe('xhigh')
        let rewrite: ((event: { payload: unknown }) => unknown) | undefined
        createReasoningCapabilityExtension({ capability, modelId, transport: inferReasoningTransport(provider), thinkingLevel: requested })({
          on: (_name: string, handler: typeof rewrite) => { rewrite = handler },
        } as unknown as ExtensionAPI)
        let captured: Record<string, unknown> | undefined
        await streamSimple(model, { messages: [{ role: 'user', content: 'fixture', timestamp: 1 }] }, {
          apiKey: 'fixture', reasoning: requested === 'off' ? undefined : requested, maxRetries: 0,
          onPayload: payload => { captured = rewrite!({ payload }) as Record<string, unknown>; throw new Error('fixture: stopped before network') },
        }).result()
        expect(captured).toBeDefined()
        expect(model.id).toBe(modelId)
        for (const field of ['thinking', 'reasoning', 'reasoning_effort', 'output_config']) expect(captured).not.toHaveProperty(field)
        expect(captured).not.toHaveProperty('config.thinkingConfig')
      }
    }
  })
  test('Given Chat 四种协议 When 固定路由仍保存旧设置 Then 同样不发送预算', () => {
    const adapters = [new AnthropicAdapter('anthropic-compatible'), new GoogleAdapter(), new OpenAIAdapter('custom'), new OpenAIResponsesAdapter()]
    for (const adapter of adapters) {
      for (const thinkingLevel of ['off', 'low', 'max'] as AgentThinkingLevel[]) {
        const request = adapter.buildStreamRequest({ baseUrl: 'http://127.0.0.1:1', apiKey: 'fixture', modelId: 'gemini-4-hydrogen-xhigh', history: [], userMessage: 'fixture', readImageAttachments: () => [], thinkingEnabled: true, thinkingLevel })
        const body = JSON.parse(request.body)
        for (const field of ['thinking', 'reasoning', 'reasoning_effort', 'output_config']) expect(body).not.toHaveProperty(field)
        expect(body).not.toHaveProperty('generationConfig.thinkingConfig')
      }
    }
  })
  test('Given 渠道显式两档 When 覆盖固定名称 Then UI/运行时/请求均使用声明', async () => {
    const modelId = 'gemini-4-hydrogen-xhigh'
    const capability = await resolvePiReasoningCapability('anthropic-compatible', modelId, { mode: 'adjustable', levels: ['low', 'high'], defaultLevel: 'low' })
    expect(capability.source).toBe('channel')
    expect(resolvePiThinkingLevel({}, { reasoningLevel: 'low' }, 'anthropic-compatible', modelId, capability)).toBe('low')
    const request = new AnthropicAdapter('anthropic-compatible').buildStreamRequest({ baseUrl: 'http://127.0.0.1:1', apiKey: 'fixture', modelId, history: [], userMessage: 'fixture', readImageAttachments: () => [], thinkingEnabled: true, thinkingLevel: 'low', reasoningCapability: capability })
    expect(JSON.parse(request.body)).toMatchObject({ model: modelId, thinking: { type: 'enabled', budget_tokens: 2048 } })
  })
})
