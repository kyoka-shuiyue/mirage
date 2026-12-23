import { describe, expect, test } from 'bun:test'
import { createStore } from 'jotai'
import {
  agentSessionInputStreamStateAtomFamily,
  agentSessionStreamingStateAtomFamily,
  applyAgentEvent,
  withAgentRunStopping,
  type AgentStreamState,
} from '../atoms/agent-atoms'
import { createQueuedAgentStreamState } from './agent-message-queue'

describe('运行反馈的会话代际', () => {
  test('给定新一轮运行，旧轮工具与输入回执不会污染新轮，也不会复活已结束状态', () => {
    const current: AgentStreamState = { running: true, startedAt: 200 }
    const oldEvent = {
      type: 'runtime_feedback' as const, runStartedAt: 100,
      feedback: { kind: 'input' as const, receipt: { messageId: 'old', status: 'queued' as const, timestamp: 101 } },
    }
    expect(applyAgentEvent(current, oldEvent)).toBe(current)
    const complete: AgentStreamState = { running: false, startedAt: 100 }
    expect(applyAgentEvent(complete, oldEvent)).toBe(complete)
    const activeEvent = { ...oldEvent, runStartedAt: 200 }
    expect(applyAgentEvent(current, activeEvent).runtimeFeedback?.inputs.old?.status).toBe('queued')
  })

  test('给定停止中的会话，切走并重新订阅后仍保持停止状态，直到真实结束', () => {
    const store = createStore()
    const state = agentSessionStreamingStateAtomFamily('stop-remount-fixture')
    const input = agentSessionInputStreamStateAtomFamily('stop-remount-fixture')
    const run: AgentStreamState = { running: true, startedAt: 100, runGeneration: 1 }
    store.set(state, run)
    const unsubscribe = store.sub(input, () => {})
    store.set(state, (current) => withAgentRunStopping(current, run, true))
    expect(store.get(input).stopping).toBe(true)
    unsubscribe()
    const subscribeAgain = store.sub(input, () => {})
    expect(store.get(input).stopping).toBe(true)
    expect(store.get(input).running).toBe(true)
    store.set(state, { ...store.get(state)!, running: false, stopping: false })
    expect(store.get(input).stopping).toBe(false)
    subscribeAgain()
  })

  test('给定新一轮停止请求，旧轮迟到的失败回调不会清除停止状态或污染其他会话', () => {
    const previous: AgentStreamState = { running: true, startedAt: 100, runGeneration: 1 }
    const next: AgentStreamState = { running: true, startedAt: 100, runGeneration: 2, stopping: true }
    expect(withAgentRunStopping(next, previous, false)).toBe(next)
    const finished: AgentStreamState = { ...previous, running: false, stopping: false }
    expect(withAgentRunStopping(finished, previous, true)).toBe(finished)
    const store = createStore()
    store.set(agentSessionStreamingStateAtomFamily('stop-A'), next)
    store.set(agentSessionStreamingStateAtomFamily('stop-B'), { running: true, startedAt: 200 })
    expect(store.get(agentSessionInputStreamStateAtomFamily('stop-B')).stopping).toBeUndefined()
  })

  test('给定乐观启动后立即停止，权威同轮 start 补全代际时保留停止状态', () => {
    const optimistic: AgentStreamState = { running: true, startedAt: 300 }
    const stopping = withAgentRunStopping(optimistic, optimistic, true)!
    const hydrated = createQueuedAgentStreamState(stopping, 300, 10)
    expect(hydrated.stopping).toBe(true)
    expect(hydrated.runGeneration).toBe(10)
    expect(withAgentRunStopping(hydrated, optimistic, false)?.stopping).toBe(false)
    expect(createQueuedAgentStreamState(hydrated, 300, 11).stopping).toBeUndefined()
    expect(createQueuedAgentStreamState(stopping, 301, 11).stopping).toBeUndefined()
  })
})
