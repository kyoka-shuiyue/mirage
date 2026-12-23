import { describe, expect, test } from 'bun:test'
import type { SDKAssistantMessage, SDKUserMessage } from '@proma/shared'
import { summarizeSessionStatistics, cacheHitPercent, tokenTotal } from './session-statistics'

const user: SDKUserMessage = { type: 'user', uuid: 'u1', parent_tool_use_id: null, message: { content: [{ type: 'text', text: '完成网页' }] } }
const assistant: SDKAssistantMessage = {
  type: 'assistant', uuid: 'a1', parent_tool_use_id: null, _generationDurationMs: 2000,
  message: { content: [{ type: 'text', text: '已完成' }], usage: { input_tokens: 10, output_tokens: 200, cache_read_input_tokens: 990 } },
}
describe('会话底栏统计', () => {
  test('给定历史与实时消息重叠，统计时不重复累计，不把工具结果和子任务计为新轮次', () => {
    const toolResult: SDKUserMessage = { ...user, uuid: 't1', message: { content: [{ type: 'tool_result', tool_use_id: 'tool', content: 'ok' }] } }
    const summary = summarizeSessionStatistics([user, assistant], [assistant, toolResult, { ...assistant, uuid: 'child', parent_tool_use_id: 'task' }])
    expect(summary.rounds).toBe(1)
    expect(summary.steps).toBe(1)
    expect(summary.tokensPerSecond).toBe(100)
    expect(tokenTotal(summary.total)).toBe(1200)
    expect(cacheHitPercent(summary.total)).toBe(99)
  })
  test('给定无测速数据的旧会话或空会话，不虚构速度和命中率', () => {
    expect(summarizeSessionStatistics([], []).tokensPerSecond).toBeUndefined()
    expect(cacheHitPercent({ input: 0, output: 10, cacheRead: 0, cacheWrite: 0 })).toBeUndefined()
    expect(summarizeSessionStatistics([user, { ...assistant, _generationDurationMs: undefined }], []).tokensPerSecond).toBeUndefined()
  })
  test('给定生成时长过短的样本（隐藏推理或中转一次吐出），不显示离谱速度，并保留上一次可信速度', () => {
    const burst = { ...assistant, uuid: 'a2', _generationDurationMs: 100, message: { ...assistant.message, usage: { input_tokens: 10, output_tokens: 3000 } } }
    expect(summarizeSessionStatistics([user, burst], []).tokensPerSecond).toBeUndefined()
    expect(summarizeSessionStatistics([user, assistant, burst], []).tokensPerSecond).toBe(100)
  })
  test('给定多个快慢不同的模型步骤，按总输出除以总生成时间，短回复也计入', () => {
    const step = (uuid: string, ms: number, out: number): SDKAssistantMessage => ({ ...assistant, uuid, _generationDurationMs: ms, message: { ...assistant.message, usage: { input_tokens: 1, output_tokens: out } } })
    const summary = summarizeSessionStatistics([user, step('s1', 4000, 15), step('s2', 2000, 200), step('s3', 2000, 600)], [])
    expect(summary.tokensPerSecond).toBe(815 / 8)
  })

  test('开始新一轮时保留会话平均，下一轮完成后累计，不改成最后一步的速度', () => {
    const step = (uuid: string, ms: number, out: number): SDKAssistantMessage => ({ ...assistant, uuid, _generationDurationMs: ms, message: { ...assistant.message, usage: { input_tokens: 1, output_tokens: out } } })
    const next: SDKUserMessage = { ...user, uuid: 'u2' }
    const history = [user, step('s1', 2000, 200), next]
    expect(summarizeSessionStatistics(history, []).tokensPerSecond).toBe(100)
    expect(summarizeSessionStatistics(history, [step('s2', 3000, 10)]).tokensPerSecond).toBe(42)
  })

  test('历史已落盘时，同 UUID 的实时残片不会抹掉速度或重复计费', () => {
    const partial = { ...assistant, _generationDurationMs: undefined, message: { content: [] } }
    const summary = summarizeSessionStatistics([user, assistant], [partial])
    expect(summary.tokensPerSecond).toBe(100)
    expect(summary.total.output).toBe(200)
  })

  test('缺失、失败及非有限计时不影响会话平均，用户等待时间也不参与计算', () => {
    const history = [user, assistant, { ...user, uuid: 'later' }]
    const invalid = [
      { ...assistant, uuid: 'failed', error: '失败' },
      { ...assistant, uuid: 'old', _generationDurationMs: undefined },
      { ...assistant, uuid: 'invalid', _generationDurationMs: Infinity },
    ]
    expect(summarizeSessionStatistics(history, invalid).tokensPerSecond).toBe(100)
  })

  test('给定缓存写入，命中率只统计输入分母，输出不参与', () => {
    expect(cacheHitPercent({ input: 10, output: 9999, cacheRead: 80, cacheWrite: 10 })).toBe(80)
    expect(summarizeSessionStatistics([], [user, { ...user, uuid: 'u2' }, assistant]).rounds).toBe(2)
  })
})
