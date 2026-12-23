import { describe, expect, test } from 'bun:test'
import { canOfferCollaboration, resolveDelegationTarget, resolveDelegationThinkingLevel } from './fusion-delegation'

const base = { parentChannelId: 'codex', parentModelId: 'gpt-6.1-sol' }

describe('协作子 Agent 的目标模型', () => {
  test('Ultra 的所有派发目标均为 max，即使工具显式请求低档也不降级', () => {
    for (const extra of [{}, { requestedModelId: 'other' }, { requestedChannelId: 'other', requestedModelId: 'other' }]) {
      expect(resolveDelegationTarget({ ...base, ...extra, ultraMode: true }).thinkingLevel).toBe('max')
    }
    expect(resolveDelegationThinkingLevel(true, 'low', undefined)).toBe('max')
    expect(resolveDelegationThinkingLevel(false, 'low', 'max')).toBe('low')
    expect(resolveDelegationThinkingLevel(false, undefined, 'max')).toBe('max')
  })

  test('子会话恢复为用户触发也不能再次委派，根会话不受影响', () => {
    expect(canOfferCollaboration('user', undefined, 0)).toBe(true)
    expect(canOfferCollaboration('delegation', undefined, 0)).toBe(false)
    expect(canOfferCollaboration('user', 'parent', 0)).toBe(false)
    expect(canOfferCollaboration('user', undefined, 1)).toBe(false)
    expect(canOfferCollaboration('user', undefined, 0, 'legacy-id')).toBe(false)
  })
  test('Given 普通模式且未指定 When 委派 Then 沿用父会话模型，不改思考强度', () => {
    expect(resolveDelegationTarget({ ...base, chatMode: 'build' })).toEqual({ channelId: 'codex', modelId: 'gpt-6.1-sol', thinkingLevel: undefined })
  })

  test('Given Fusion 模式且选了跨渠道子 Agent 模型 When 未指定 Then 用该模型并默认最高思考强度', () => {
    expect(resolveDelegationTarget({ ...base, chatMode: 'fusion', fusionWorker: { channelId: 'deepseek', modelId: 'deepseek-v4.1-flash' } }))
      .toEqual({ channelId: 'deepseek', modelId: 'deepseek-v4.1-flash', thinkingLevel: 'max' })
  })

  test('Given Fusion 模式但没选子 Agent 模型 When 未指定 Then 沿用主模型并默认最高思考强度', () => {
    expect(resolveDelegationTarget({ ...base, chatMode: 'fusion' })).toEqual({ channelId: 'codex', modelId: 'gpt-6.1-sol', thinkingLevel: 'max' })
  })

  test('给定 Fusion 已选跨渠道模型，重复声明可用，工具不能覆盖用户选择', () => {
    const selected = { ...base, chatMode: 'fusion', fusionWorker: { channelId: 'deepseek', modelId: 'x' } }
    expect(resolveDelegationTarget({ ...selected, requestedModelId: 'x' }))
      .toEqual({ channelId: 'deepseek', modelId: 'x', thinkingLevel: 'max' })
    for (const override of [{ requestedChannelId: 'kimi' }, { requestedModelId: 'other' }, { requestedChannelId: 'codex', requestedModelId: 'x' }]) {
      expect(() => resolveDelegationTarget({ ...selected, ...override })).toThrow('用户本轮选择的执行模型')
    }
    expect(() => resolveDelegationTarget({ ...selected, fusionWorker: { channelId: '', modelId: 'x' } })).toThrow('重新选择')
    expect(resolveDelegationTarget({ ...selected, chatMode: 'build', requestedChannelId: 'kimi', requestedModelId: 'kimi-k3.1-pro' }))
      .toEqual({ channelId: 'kimi', modelId: 'kimi-k3.1-pro', thinkingLevel: undefined })
  })

  test('Given 只指定其他渠道没给模型 When 委派 Then 拒绝并提示先查可用模型', () => {
    expect(() => resolveDelegationTarget({ ...base, requestedChannelId: 'kimi' })).toThrow('跨渠道委派需要同时指定 modelId')
  })

  test('Given 只指定 modelId When 委派 Then 按父会话渠道查找（兼容旧调用）', () => {
    expect(resolveDelegationTarget({ ...base, requestedModelId: 'gpt-6.1-luna' })).toEqual({ channelId: 'codex', modelId: 'gpt-6.1-luna', thinkingLevel: undefined })
  })
})
