import { describe, expect, test } from 'bun:test'
import { resolveReasoningCapability, resolveReasoningProfile, normalizeReasoningCapabilityLevel } from './reasoning-profile'
import { inferContextWindow } from '../utils/context-window'

const profileFor = (modelId: string) => resolveReasoningProfile({ modelId, transport: 'anthropic-messages' })

describe('MiniMax 对话模型识别', () => {
  test.each(['MiniMax-M4', 'MiniMax-M3.1-Flash', 'route/[MiniMax] MINIMAX-M4-preview-20261204[1m]', 'minimax/minimax-m4.1'])('Given %s When 匹配 Then 识别五档思考', modelId => {
    expect(profileFor(modelId)).toMatchObject({ levels: ['low', 'medium', 'high', 'xhigh', 'max'], defaultLevel: 'max' })
    expect(resolveReasoningProfile({ modelId, transport: 'openai-completions' })?.id).toBe('minimax-effort')
    expect(resolveReasoningProfile({ modelId, transport: 'openai-responses' })).toBeUndefined()
  })

  test('Given 旧 M3、M2 或非对话型号 When 识别 Then 分别保留 M3 开关及现有兼容逻辑', () => {
    expect(resolveReasoningCapability({ profile: profileFor('minimax/MiniMax-M3') })).toMatchObject({ mode: 'toggle', levels: ['off', 'high'] })
    expect(profileFor('MiniMax-M2.7-highspeed')).toBeUndefined()
    expect(profileFor('MiniMax-H3-Image')).toBeUndefined()
    expect(profileFor('MiniMax-M4-video')).toBeUndefined()
  })

  test('Given 带路由前后缀的已知型号 When 解析上下文 Then 仅已核实型号取 1M', () => {
    expect(inferContextWindow('minimax/MiniMax-M4-preview-20261204[1m]')).toBe(1_000_000)
    expect(inferContextWindow('MiniMax-M3.1-Flash')).toBe(1_000_000)
    expect(inferContextWindow('MiniMax-M4.1')).toBe(200_000)
  })
})

describe('系列继承与固定路由', () => {
  test.each(['gemini-4-hydrogen-xhigh', 'route/[反重力]Gemini-4.2-Hydrogen-X-High-20261115'])('Given %s When 自动识别 Then 固定 XHigh 不被降档', modelId => {
    const capability = resolveReasoningCapability({ profile: profileFor(modelId) })
    expect(capability).toMatchObject({ mode: 'fixed', source: 'model-id', levels: ['xhigh'], defaultLevel: 'xhigh' })
    for (const level of ['off', 'low', 'medium', 'high', 'max'] as const) {
      expect(normalizeReasoningCapabilityLevel(capability, level)).toBe('xhigh')
    }
  })
  test.each(['gemini-4.2-hydrogen-preview-20261115', '[route]gemini-5-carbon', 'route/fable-5-8-20261115', 'claude-fable-6-1', 'deepseek-v4.3-flash-1217', 'deepseek-v5-pro-20261115', 'glm-5.4-flash-20261115', 'kimi-k3.3-pro-20261115', 'gemini-3.9-flash-preview'])('Given 同系列新版 %s When 识别 Then 继承已知能力', modelId => {
    const profile = profileFor(modelId)
    expect(profile).toBeDefined()
    expect(resolveReasoningCapability({ profile })?.mode).toBe('adjustable')
  })
  test('Given 已知 Sol 代际差异 When 识别后续同系列 Then 例外优先', () => {
    const get = (modelId: string) => resolveReasoningProfile({ modelId, transport: 'openai-responses' })
    expect(get('gpt-6-sol')?.levels).toContain('off')
    expect(get('gpt-6.0-sol')?.levels).toEqual(get('gpt-6-sol')?.levels)
    expect(get('gpt-6.1-sol')?.levels).not.toContain('off')
    expect(get('route/gpt-6.3-sol-20261115')?.levels).toEqual(get('gpt-6.1-sol')?.levels)
  })
  test('Given Gemini Pro / Flash / Lite 后续版本 Then 各自继承且不把旧 Pro 套成 Flash', () => {
    expect(profileFor('gemini-3-pro')).toBeUndefined()
    expect(profileFor('gemini-4.1-pro')?.levels).toEqual(['low', 'medium', 'high'])
    expect(profileFor('gemini-4-flash')?.levels).toEqual(['low', 'medium', 'high'])
    expect(profileFor('gemini-4-flash-lite')?.levels).toEqual(['minimal', 'low', 'medium', 'high'])
  })
  test.each(['gpt-5-unknown-demo', 'gemini-4-hydrogen-image-xhigh', 'fable-5-2-audio', 'unknown-model-high', 'not-gemini-4-hydrogen'])('Given 未知或其他 SKU %s Then 不编造档位', modelId => {
    const profile = resolveReasoningProfile({ modelId, transport: 'openai-responses' })
    expect(resolveReasoningCapability({ profile })?.mode).toBe('unknown')
  })
  test('Given catalog 只声明 reasoning=true Then 不假造通用五档', () => {
    expect(resolveReasoningCapability({ catalog: { reasoning: true } })).toMatchObject({ mode: 'automatic', levels: [] })
  })
  test('Given catalog 显式不支持 Then 覆盖系列规则', () => {
    expect(resolveReasoningCapability({ profile: profileFor('gemini-4-hydrogen'), catalog: { reasoning: false } })?.mode).toBe('unsupported')
  })
  test('Given 渠道声明两档 Then 覆盖名称固定档与系列规则', () => {
    expect(resolveReasoningCapability({ profile: profileFor('gemini-4-hydrogen-xhigh'), declaration: { mode: 'adjustable', levels: ['low', 'high'], defaultLevel: 'low' } })).toMatchObject({ mode: 'adjustable', source: 'channel', levels: ['low', 'high'], defaultLevel: 'low' })
  })
  test('Given 显式 catalog 档位 Then 只保留声明的值', () => {
    expect(resolveReasoningCapability({ catalog: { reasoning: true, thinkingLevelMap: { low: 'low', high: 'high', max: null } } })).toMatchObject({ mode: 'adjustable', levels: ['low', 'high'] })
  })
})
