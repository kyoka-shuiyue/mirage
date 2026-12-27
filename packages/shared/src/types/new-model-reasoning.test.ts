import { describe, expect, test } from 'bun:test'
import { resolveReasoningCapability, resolveReasoningProfile } from './reasoning-profile'
import { getGeminiModelCapability, getGeminiThinkingCapability, normalizeGeminiThinkingLevel } from '../utils/gemini-model-capabilities'
import { inferContextWindow } from '../utils/context-window'

describe('Carbon / Hydrogen / Fable 5.2 渠道别名思考识别', () => {
  test.each(['gemini-4-carbon', 'gemini-4-hydrogen', '[反重力次]gemini-4-carbon', '[vertex次]gemini-4-hydrogen', 'route/[ais]GEMINI-4-CARBON-preview'])('Given %s When 识别各协议 Then 只提供三档并将 max 归到 high', modelId => {
    for (const transport of ['anthropic-messages', 'openai-completions', 'openai-responses', 'other'] as const) {
      const profile = resolveReasoningProfile({ modelId, transport })
      expect(profile?.levels).toEqual(['low', 'medium', 'high'])
      expect(profile?.defaultLevel).toBe('medium')
      expect(profile?.normalize('max')).toBe('high')
      expect(profile?.normalize('off')).toBe('low')
    }
    expect(getGeminiThinkingCapability(modelId)?.thinkingRequired).toBe(true)
    expect(getGeminiModelCapability(modelId)).toBeUndefined()
  })
  test.each(['fable-5-2', 'claude-fable-5-2', '[MAX-CC]claude-fable-5-2', 'route/[MAX-CC]fable-5-2'])('Given %s When 识别 Anthropic Then 沿用 Fable 五档 adaptive', modelId => {
    const profile = resolveReasoningProfile({ modelId, transport: 'anthropic-messages' })
    expect(profile?.levels).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    expect(profile?.encodings['anthropic-messages']?.kind).toBe('adaptive-effort')
    expect(resolveReasoningProfile({ modelId, transport: 'openai-responses' })).toBeUndefined()
  })
  test.each(['gemini-4-carbon-image', 'gemini-4-hydrogen-live', '[ais]gemini-4-carbon-tts', 'gemini-4-carbon-audio', 'gemini-4-carbonated', 'not-fable-5-2'])('Given 其他 SKU %s When 识别 Then 不套用新档位', modelId => {
    expect(resolveReasoningProfile({ modelId, transport: 'anthropic-messages' })).toBeUndefined()
    expect(getGeminiThinkingCapability(modelId)).toBeUndefined()
  })
})

describe('DeepSeek V4.1 Flash 1017 思考识别', () => {
  test('精确版本及路由前缀同时支持 Anthropic 与 OpenAI 兼容渠道', () => {
    for (const modelId of ['deepseek-v4.1-flash-1017', 'workbuddy/deepseek-v4.1-flash-1017', 'DeepSeek-V4.1-Flash-1017']) {
      for (const transport of ['anthropic-messages', 'openai-completions'] as const) {
        const profile = resolveReasoningProfile({ modelId, transport })
        expect(profile?.id).toBe('deepseek-v4-flash')
        expect(profile?.levels).toContain('max')
        expect(profile?.encodings[transport]?.effortMap.max).toBe('max')
      }
    }
    expect(resolveReasoningProfile({ modelId: 'deepseek-v4.1-pro-1017', transport: 'openai-completions' })).toBeUndefined()
    expect(resolveReasoningProfile({ modelId: 'deepseek-v4.1-pro-1017', transport: 'anthropic-messages' })?.id).toBe('deepseek-v4-pro')
    expect(resolveReasoningProfile({ modelId: 'deepseek-v4.1-flash-1017', transport: 'openai-responses' })).toBeUndefined()
  })
})

describe('DeepSeek V4.1 1214 日期别名', () => {
  test.each([
    'deepseek-v4.1-1214', 'workbuddy/DeepSeek-V4.1-1214', 'gateway/[线路]deepseek-v4.1-1214', 'deepseek-v4.1-flash-1214',
    'raccoon/sn-deepseek-v4-1-flash-1214', 'sn-deepseek-v4-1-flash-1214', 'gateway/[线路]SN-DeepSeek-V4.1-Flash-1214',
  ])('识别 %s 时保留 Flash 档位和原生协议映射', modelId => {
    for (const transport of ['anthropic-messages', 'openai-completions', 'openai-responses'] as const) {
      const profile = resolveReasoningProfile({ modelId, transport })
      expect(resolveReasoningCapability({ profile })).toEqual({
        source: 'profile', mode: 'adjustable', levels: ['off', 'low', 'high', 'xhigh', 'max'], defaultLevel: 'high',
      })
      expect(profile?.normalize('minimal')).toBe('low')
      expect(profile?.normalize('medium')).toBe('high')
      expect(profile?.encodings[transport]?.effortMap.xhigh).toBe('high')
      expect(profile?.encodings[transport]?.effortMap.max).toBe('max')
      expect(resolveReasoningCapability({ profile, declaration: { mode: 'automatic' } }).mode).toBe('automatic')
    }
    expect(resolveReasoningProfile({ modelId, transport: 'other' })).toBeUndefined()
  })

  test('固定路由及其他日期、非文本 SKU 不会误启调节', () => {
    const transport = 'openai-completions'
    for (const modelId of ['route/deepseek-v4.1-1214-max', 'raccoon/sn-deepseek-v4-1-flash-1214-max']) {
      const profile = resolveReasoningProfile({ modelId, transport })
      expect(resolveReasoningCapability({ profile })).toMatchObject({ mode: 'fixed', levels: ['max'] })
    }
    for (const modelId of [
      'deepseek-v4.1-1215', 'deepseek-v4.1-1214-image', 'deepseek-v4.1-1214-preview', 'other-deepseek-v4.1-1214',
      'sn-deepseek-v4-1-flash-1215', 'sn-deepseek-v4-1-pro-1214', 'raccoon/sn-deepseek-v4-1-flash-1214-image',
    ]) {
      expect(resolveReasoningProfile({ modelId, transport })).toBeUndefined()
    }
  })
})

describe('Kimi K3.2 Flash 思考强度识别', () => {
  test.each(['kimi-k3.2-flash', 'k3.2-flash', 'raccoon/sn-kimi-k3-2-flash', 'route/[订阅]SN-Kimi-K3.2-Flash-1214', 'kimi-k3.2-flash-2026-12-14'])(
    '官方和小浣熊 ID %s 都按实际五档解析，旧会话关闭值落到 low', modelId => {
      const profile = resolveReasoningProfile({ modelId, transport: 'openai-completions' })
      const levels = ['low', 'medium', 'high', 'xhigh', 'max'] as const
      expect(profile?.id).toBe('kimi-k3.2-flash')
      expect(resolveReasoningCapability({ profile })).toEqual({ source: 'profile', mode: 'adjustable', levels, defaultLevel: 'max' })
      expect(profile?.normalize('off')).toBe('low')
      expect(profile?.normalize('minimal')).toBe('low')
      expect(profile?.normalize(undefined)).toBe('max')
      for (const level of levels) {
        expect(profile?.normalize(level)).toBe(level)
        expect(profile?.encodings['openai-completions']?.effortMap[level]).toBe(level)
      }
    },
  )

  test('固定路由、渠道声明、其他型号及未验证协议按各自规则处理', () => {
    const modelId = 'raccoon/sn-kimi-k3-2-flash'
    const profile = resolveReasoningProfile({ modelId: modelId + '-xhigh', transport: 'openai-completions' })
    expect(resolveReasoningCapability({ profile })).toMatchObject({ mode: 'fixed', levels: ['xhigh'] })
    expect(resolveReasoningCapability({ profile, declaration: { mode: 'automatic' } }).mode).toBe('automatic')
    for (const suffix of ['-image', '-video', '-nope']) {
      expect(resolveReasoningProfile({ modelId: modelId + suffix, transport: 'openai-completions' })).toBeUndefined()
    }
    expect(resolveReasoningProfile({ modelId, transport: 'openai-responses' })).toBeUndefined()
    expect(resolveReasoningProfile({ modelId: 'kimi-k3.2-pro', transport: 'openai-completions' })?.id).toBe('kimi-k3.1-pro')
  })
})

describe('Kimi K3.1 Pro 思考强度识别', () => {
  test('官方与 Kimi Code 命名都识别为 low / high / max，默认 max', () => {
    for (const modelId of ['kimi-k3.1-pro', 'k3.1-pro', 'moonshotai/kimi-k3.1-pro', 'Kimi-K3.1-Pro']) {
      const profile = resolveReasoningProfile({ modelId, transport: 'openai-completions' })
      expect(profile?.id).toBe('kimi-k3.1-pro')
      expect(resolveReasoningCapability({ profile })).toEqual({ source: 'profile', mode: 'adjustable', levels: ['low', 'high', 'max'], defaultLevel: 'max' })
    }
  })

  test('Anthropic 兼容端点也有编码，不影响旧 K3', () => {
    expect(resolveReasoningProfile({ modelId: 'kimi-k3.1-pro', transport: 'anthropic-messages' })?.encodings['anthropic-messages']?.kind).toBe('adaptive-effort')
    expect(resolveReasoningProfile({ modelId: 'kimi-k3', transport: 'openai-completions' })?.id).toBe('kimi-k3')
  })

  test('思考不能关闭：关闭落到 low，其余档位按官方三档归并', () => {
    const profile = resolveReasoningProfile({ modelId: 'kimi-k3.1-pro', transport: 'openai-completions' })!
    expect(profile.normalize('off')).toBe('low')
    expect(profile.normalize('medium')).toBe('high')
    expect(profile.normalize('xhigh')).toBe('max')
    expect(profile.normalize(undefined)).toBe('max')
    expect(profile.encodings['openai-completions']?.effortMap.max).toBe('max')
  })

  test('上下文按 1M 推断', () => {
    expect(inferContextWindow('kimi-k3.1-pro')).toBe(1_000_000)
  })
})

describe('Gemini 4 思考强度识别', () => {
  test('gemini-4-argon 支持 low / medium / high，默认 medium，且必须显式思考', () => {
    const capability = getGeminiModelCapability('models/gemini-4-argon')
    expect(capability?.thinkingLevels).toEqual(['low', 'medium', 'high'])
    expect(capability?.defaultThinkingLevel).toBe('medium')
    expect(capability?.thinkingRequired).toBe(true)
    expect(inferContextWindow('gemini-4-argon')).toBe(1_048_576)
  })

  test('带后缀的变体沿用约束，cyber-permissive 默认 high，图片 SKU 不套用', () => {
    expect(getGeminiModelCapability('gemini-4-argon-preview-11-2026')?.defaultThinkingLevel).toBe('medium')
    expect(getGeminiModelCapability('gemini-4-argon-cyber-permissive')?.defaultThinkingLevel).toBe('high')
    expect(getGeminiModelCapability('gemini-4-argon-image')).toBeUndefined()
  })

  test('不支持的 minimal 归一化为默认档', () => {
    expect(normalizeGeminiThinkingLevel('gemini-4-argon', 'minimal')).toBe('medium')
    expect(normalizeGeminiThinkingLevel('gemini-4-argon', 'high')).toBe('high')
  })
})
