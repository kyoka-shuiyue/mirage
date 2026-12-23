import { describe, expect, test } from 'bun:test'
import type { AgentInputReceipt, AgentRuntimeFeedback, AgentToolFeedback } from '@proma/shared'
import { applyRuntimeFeedback, finishRuntimeFeedback, type AgentRuntimeFeedbackState } from './agent-runtime-feedback'

function receipt(messageId: string, status: AgentInputReceipt['status'], timestamp: number): AgentRuntimeFeedback {
  return { kind: 'input', receipt: { messageId, status, timestamp } }
}

function tool(toolUseId: string, phase: AgentToolFeedback['phase']): AgentRuntimeFeedback {
  return { kind: 'tool', tool: { toolUseId, toolName: 'Read', phase } }
}

describe('Agent 运行时反馈状态', () => {
  test('给定停止请求期间的活动，只有真正结束运行才清工具并取消未采用输入', () => {
    let state = applyRuntimeFeedback(undefined, receipt('waiting', 'queued', 1))
    state = applyRuntimeFeedback(state, receipt('used', 'consumed', 2))
    state = applyRuntimeFeedback(state, tool('tool-1', 'running'))
    const finished = finishRuntimeFeedback(state, 3)
    expect(state.tools['tool-1']).toBeDefined()
    expect(finished?.tools).toEqual({})
    expect(finished?.inputs.waiting?.status).toBe('cancelled')
    expect(finished?.inputs.used?.status).toBe('consumed')
  })
  test('Given 输入先排队再交给模型 When 迟到 queued 到达 Then 保留 consumed 且按 messageId 去重', () => {
    let state: AgentRuntimeFeedbackState | undefined
    state = applyRuntimeFeedback(state, receipt('message-1', 'queued', 1))
    state = applyRuntimeFeedback(state, receipt('message-1', 'consumed', 2))
    state = applyRuntimeFeedback(state, receipt('message-1', 'queued', 3))

    expect(Object.keys(state.inputs)).toEqual(['message-1'])
    expect(state.inputs['message-1']).toEqual({ messageId: 'message-1', status: 'consumed', timestamp: 2 })
  })

  test('Given 多条输入反馈 When 合并 Then 按 ID 保留各自最新状态并最多保留 20 条', () => {
    let state: AgentRuntimeFeedbackState | undefined
    for (let index = 0; index < 22; index += 1) {
      state = applyRuntimeFeedback(state, receipt(`message-${index}`, 'queued', index))
    }
    state = applyRuntimeFeedback(state, receipt('message-21', 'handled', 23))

    expect(Object.keys(state.inputs)).toHaveLength(20)
    expect(state.inputs['message-0']).toBeUndefined()
    expect(state.inputs['message-1']).toBeUndefined()
    expect(state.inputs['message-21']?.status).toBe('handled')
  })

  test('Given 多个运行工具 When 一个工具完成 Then 只移除该工具并保持其余工具活动', () => {
    let state: AgentRuntimeFeedbackState | undefined
    state = applyRuntimeFeedback(state, tool('tool-1', 'running'))
    state = applyRuntimeFeedback(state, tool('tool-2', 'running'))
    state = applyRuntimeFeedback(state, tool('tool-1', 'completed'))

    expect(state.tools).toEqual({
      'tool-2': { toolUseId: 'tool-2', toolName: 'Read', phase: 'running' },
    })
    expect(applyRuntimeFeedback(state, tool('unknown', 'completed'))).toBe(state)
  })
})
