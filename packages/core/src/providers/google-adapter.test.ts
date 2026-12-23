import { describe, expect, test } from 'bun:test'
import { GoogleAdapter } from './google-adapter.ts'

function thinkingConfigFor(modelId: string, thinkingEnabled: boolean, thinkingLevel?: string): unknown {
  const request = new GoogleAdapter().buildStreamRequest({
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiKey: 'test-key',
    modelId,
    history: [],
    userMessage: 'ping',
    readImageAttachments: () => [],
    thinkingEnabled,
    ...(thinkingLevel ? { thinkingLevel } : {}),
  } as Parameters<GoogleAdapter['buildStreamRequest']>[0])
  const body = JSON.parse(request.body) as { generationConfig?: { thinkingConfig?: unknown } }
  return body.generationConfig?.thinkingConfig
}

describe('GoogleAdapter 的 Gemini 4 思考配置', () => {
  test.each(['gemini-4-carbon', '[ais]gemini-4-hydrogen'])('Given %s When 开启或关闭 Then 发送离散档位并保留思考必开约定', modelId => {
    expect(thinkingConfigFor(modelId, true, 'low')).toEqual({ includeThoughts: true, thinkingLevel: 'LOW' })
    expect(thinkingConfigFor(modelId, true, 'medium')).toEqual({ includeThoughts: true, thinkingLevel: 'MEDIUM' })
    expect(thinkingConfigFor(modelId, true, 'high')).toEqual({ includeThoughts: true, thinkingLevel: 'HIGH' })
    expect(thinkingConfigFor(modelId, false)).toEqual({ includeThoughts: false, thinkingLevel: 'LOW' })
  })
  test('开启思考时按选定档位发送 thinkingLevel', () => {
    expect(thinkingConfigFor('gemini-4-argon', true, 'high')).toEqual({ includeThoughts: true, thinkingLevel: 'HIGH' })
    expect(thinkingConfigFor('gemini-4-argon', true)).toEqual({ includeThoughts: true, thinkingLevel: 'MEDIUM' })
  })

  test('关闭思考时仍必须带 thinkingLevel，落到最低档且不回传思考', () => {
    expect(thinkingConfigFor('gemini-4-argon', false)).toEqual({ includeThoughts: false, thinkingLevel: 'LOW' })
  })

  test('不支持 off 的旧 Gemini 对话归到最低有效档，不靠省略参数假装关闭', () => {
    expect(thinkingConfigFor('gemini-3.8-flash', false)).toEqual({ includeThoughts: false, thinkingLevel: 'LOW' })
  })
})
