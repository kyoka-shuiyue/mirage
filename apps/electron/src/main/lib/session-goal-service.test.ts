/**
 * 会话目标状态机的验收测试（本地改版：目标模式）
 *
 * 这里只测状态与轮次预算；谁驱动下一轮由调用方负责，不在本模块契约内。
 * agent-session-manager 用内存替身，避免测试写真实会话索引。
 */

import { describe, expect, mock, test } from 'bun:test'
import type { AgentSessionMeta, SessionGoal } from '@proma/shared'

const metas = new Map<string, AgentSessionMeta>()

mock.module('./agent-session-manager', () => ({
  getAgentSessionMeta: (sessionId: string): AgentSessionMeta | undefined => metas.get(sessionId),
  updateAgentSessionMeta: (sessionId: string, patch: Partial<AgentSessionMeta>): AgentSessionMeta => {
    const base: AgentSessionMeta = metas.get(sessionId) ?? {
      id: sessionId,
      title: sessionId,
      createdAt: 0,
      updatedAt: 0,
    }
    const next: AgentSessionMeta = { ...base, ...patch }
    metas.set(sessionId, next)
    return next
  },
}))

const {
  DEFAULT_MAX_GOAL_ROUNDS,
  advanceSessionGoalRound,
  clearSessionGoal,
  createSessionGoal,
  getSessionGoal,
  updateSessionGoalStatus,
} = await import('./session-goal-service')

/** 每个用例独立会话，避免共享内存替身互相干扰 */
let counter = 0
const newSession = (): string => {
  counter += 1
  return `session-${counter}`
}

const goalOf = (sessionId: string): SessionGoal => {
  const goal = getSessionGoal(sessionId)
  if (!goal) throw new Error('用例前提被破坏：会话没有目标')
  return goal
}

describe('目标模式：钉住与拒绝覆盖', () => {
  test('Given 空白会话 When 钉住目标 Then 状态为 active 且默认带上轮次预算', () => {
    const sessionId = newSession()
    const goal = createSessionGoal(sessionId, '  把设置页方正的卡片改掉  ')
    expect(goal.objective).toBe('把设置页方正的卡片改掉')
    expect(goal.status).toBe('active')
    expect(goal.roundsStarted).toBe(0)
    expect(goal.maxRounds).toBe(DEFAULT_MAX_GOAL_ROUNDS)
  })

  test('Given 目标文本只有空白 When 钉住 Then 拒绝', () => {
    const sessionId = newSession()
    expect(() => createSessionGoal(sessionId, '   ')).toThrow('目标内容不能为空')
  })

  test('Given 已有 active 目标 When 再钉一个新目标 Then 拒绝覆盖旧目标', () => {
    const sessionId = newSession()
    createSessionGoal(sessionId, '旧目标')
    expect(() => createSessionGoal(sessionId, '新目标')).toThrow('先完成或清除它：旧目标')
    expect(goalOf(sessionId).objective).toBe('旧目标')
  })

  test('Given 上一个目标已完成 When 钉新目标 Then 允许', () => {
    const sessionId = newSession()
    createSessionGoal(sessionId, '上一个')
    updateSessionGoalStatus(sessionId, 'complete')
    expect(createSessionGoal(sessionId, '下一个').objective).toBe('下一个')
  })

  test('Given 轮次上限越界或非数字 When 钉住 Then 夹到合法区间或用默认值', () => {
    expect(createSessionGoal(newSession(), 'x', 0).maxRounds).toBe(1)
    expect(createSessionGoal(newSession(), 'x', 9999).maxRounds).toBe(200)
    expect(createSessionGoal(newSession(), 'x', Number.NaN).maxRounds).toBe(DEFAULT_MAX_GOAL_ROUNDS)
    expect(createSessionGoal(newSession(), 'x', 7.6).maxRounds).toBe(8)
  })
})

describe('目标模式：状态变更', () => {
  test('Given 没有目标 When 改状态 Then 提示先用工具钉一个', () => {
    expect(() => updateSessionGoalStatus(newSession(), 'active')).toThrow('当前会话没有目标')
  })

  test('Given 标记受阻 But 没给原因 When 改状态 Then 拒绝', () => {
    const sessionId = newSession()
    createSessionGoal(sessionId, '要受阻的目标')
    expect(() => updateSessionGoalStatus(sessionId, 'blocked')).toThrow('必须说明受阻原因')
    expect(() => updateSessionGoalStatus(sessionId, 'blocked', '   ')).toThrow('必须说明受阻原因')
    expect(goalOf(sessionId).status).toBe('active')
  })

  test('Given 标记受阻并给原因 When 改状态 Then 原因写入且切回 active 时清掉', () => {
    const sessionId = newSession()
    createSessionGoal(sessionId, '目标')
    const blocked = updateSessionGoalStatus(sessionId, 'blocked', '缺一个 API key')
    expect(blocked.blockerReason).toBe('缺一个 API key')
    const resumed = updateSessionGoalStatus(sessionId, 'active')
    expect(resumed.status).toBe('active')
    expect(resumed.blockerReason).toBeUndefined()
  })

  test('Given 目标已清除 When 再读 Then 没有目标且清除操作可重复', () => {
    const sessionId = newSession()
    createSessionGoal(sessionId, '将被清除')
    clearSessionGoal(sessionId)
    expect(getSessionGoal(sessionId)).toBeUndefined()
    expect(() => clearSessionGoal(sessionId)).not.toThrow()
  })
})

describe('目标模式：轮次预算', () => {
  test('Given active 目标 When 推进一轮 Then 计数增加且状态保持 active', () => {
    const sessionId = newSession()
    createSessionGoal(sessionId, '目标', 5)
    const next = advanceSessionGoalRound(sessionId)
    expect(next?.roundsStarted).toBe(1)
    expect(next?.status).toBe('active')
  })

  test('Given 已到轮次上限 When 再推进 Then 自动转 blocked 并写清原因', () => {
    const sessionId = newSession()
    createSessionGoal(sessionId, '会跑满的目标', 2)
    advanceSessionGoalRound(sessionId)
    const last = advanceSessionGoalRound(sessionId)
    expect(last?.status).toBe('blocked')
    expect(last?.blockerReason).toContain('2 轮上限')
    // 已 blocked 后不再计数：返回 undefined，跑飞的目标不会继续烧额度
    expect(advanceSessionGoalRound(sessionId)).toBeUndefined()
    expect(goalOf(sessionId).roundsStarted).toBe(2)
  })

  test('Given 没有目标的会话 When 推进 Then 返回 undefined 不创建目标', () => {
    expect(advanceSessionGoalRound(newSession())).toBeUndefined()
    expect(getSessionGoal(`session-${counter}`)).toBeUndefined()
  })
})
