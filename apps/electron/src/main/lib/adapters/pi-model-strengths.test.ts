import { describe, expect, test } from 'bun:test'
import { streamSimple } from '@earendil-works/pi-ai/compat'
import { buildModel, resolvePiReasoningCapability } from './pi-model-registry'
import { resolvePiThinkingLevel } from '../agent-thinking-level'
import { AnthropicAdapter } from '@proma/core'
import type { PiAgentQueryOptions } from './pi-agent-adapter'

const input = (provider: PiAgentQueryOptions['provider'], model: string, baseUrl = 'http://127.0.0.1:1/v1'): PiAgentQueryOptions => ({
  provider, model, apiKey: 'fixture-key', baseUrl, sessionId: 'fixture',
} as PiAgentQueryOptions)

describe('新型号思考强度的真实 Pi 请求', () => {
  test.each(['gemini-4-carbon', '[反重力次]gemini-4-hydrogen', 'gemini-4-carbon-preview'])('Given %s When 解析各渠道和 Ultra Then 档位与实际协议一致', async modelId => {
    const sdk = await import('@earendil-works/pi-coding-agent')
    for (const provider of ['anthropic-compatible', 'custom', 'openai-responses', 'google'] as const) {
      const capability = await resolvePiReasoningCapability(provider, modelId)
      expect(capability?.levels).toEqual(['low', 'medium', 'high'])
      expect(resolvePiThinkingLevel({}, { ultraMode: true }, provider, modelId, capability)).toBe('high')
      const { model } = await buildModel(sdk, input(provider, modelId))
      expect(model.id).toBe(modelId)
      expect(model.reasoning).toBe(true)
      expect(model.thinkingLevelMap).toMatchObject({ off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: null, max: null })
      expect(model.compat ?? {}).not.toMatchObject({ forceAdaptiveThinking: true })
    }
  })

  test.each(['fable-5-2', '[MAX-CC]claude-fable-5-2', 'route/fable-5-2'])('Given %s When 注册 Then 保留 ID 并强制 adaptive/max', async modelId => {
    const sdk = await import('@earendil-works/pi-coding-agent')
    const { model } = await buildModel(sdk, input('anthropic-compatible', modelId))
    expect(model.id).toBe(modelId)
    expect(model.compat).toMatchObject({ forceAdaptiveThinking: true })
    expect(model.thinkingLevelMap?.max).toBe('max')
    expect((await resolvePiReasoningCapability('anthropic-compatible', modelId))?.levels).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
  })

  test('Given 三个型号 When SDK 构造请求 Then Gemini 各协议逐档参数与 Fable adaptive 实际生效', async () => {
    const sdk = await import('@earendil-works/pi-coding-agent')
    const captures: { modelId: string, provider: string, level: string, payload: Record<string, unknown> }[] = []
    // 在真实 SDK 的发送前截取最终 payload；中止后不会调用外部渠道，也没有费用。
    for (const modelId of ['[反重力次]gemini-4-carbon', '[ais]gemini-4-hydrogen', '[MAX-CC]claude-fable-5-2']) {
      const levels = modelId.includes('fable') ? ['low', 'medium', 'high', 'xhigh', 'max'] as const : ['low', 'medium', 'high'] as const
      const providers = modelId.includes('fable') ? ['anthropic-compatible'] as const : ['anthropic-compatible', 'custom', 'openai-responses', 'google'] as const
      for (const provider of providers) {
        const { model } = await buildModel(sdk, input(provider, modelId))
        for (const reasoning of levels) {
          let captured = false
          await streamSimple(model, { messages: [{ role: 'user', content: 'fixture', timestamp: 1 }] }, {
            apiKey: 'fixture-key', reasoning, maxRetries: 0,
            onPayload: payload => {
              captures.push({ modelId, provider, level: reasoning, payload: payload as Record<string, unknown> })
              captured = true
              throw new Error('fixture: payload 已捕获，停止发送')
            },
          }).result()
          expect(captured).toBe(true)
        }
      }
    }
    expect(captures).toHaveLength(29)
    for (const { modelId, provider, level, payload } of captures) {
      if (provider !== 'google') expect(payload.model).toBe(modelId)
      if (modelId.includes('fable')) {
        expect(payload.thinking).toMatchObject({ type: 'adaptive' })
        expect(payload.output_config).toMatchObject({ effort: level })
      } else if (provider === 'anthropic-compatible') {
        expect(payload.thinking).toMatchObject({ type: 'enabled', budget_tokens: { low: 2048, medium: 8192, high: 16384 }[level] })
        expect(payload).not.toHaveProperty('output_config')
      } else if (provider === 'custom') {
        expect(payload.reasoning_effort).toBe(level)
      } else if (provider === 'openai-responses') {
        expect(payload.reasoning).toMatchObject({ effort: level })
      } else {
        expect(payload).toMatchObject({ config: { thinkingConfig: { thinkingLevel: level.toUpperCase() } } })
      }
    }
  })

  test('Given Gemini Chat When 切换强度 Then Anthropic 预算逐档改变并保留模型 ID', () => {
    for (const [thinkingLevel, budget] of [['low', 2048], ['medium', 8192], ['high', 16384]] as const) {
      const request = new AnthropicAdapter('anthropic-compatible').buildStreamRequest({
        baseUrl: 'http://127.0.0.1:1', apiKey: 'fixture-key', modelId: '[反重力次]gemini-4-carbon', history: [], userMessage: 'fixture',
        readImageAttachments: () => [], thinkingEnabled: true, thinkingLevel,
      })
      expect(JSON.parse(request.body)).toMatchObject({ model: '[反重力次]gemini-4-carbon', thinking: { type: 'enabled', budget_tokens: budget } })
    }
  })
})
