import { describe, expect, test } from 'bun:test'
import type { AgentSessionMeta } from '@proma/shared'
import { selectRecentAgentSessions } from './agent-session-list'

/** 只填必填字段，其余按用例需要覆盖 */
function session(id: string, overrides: Partial<AgentSessionMeta> = {}): AgentSessionMeta {
  return {
    id,
    title: `会话 ${id}`,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  }
}

const idsOf = (sessions: AgentSessionMeta[]): string[] => sessions.map((item) => item.id)

describe('侧栏「最近任务」取数', () => {
  test('Given 三条会话 When 取最近任务 Then 按更新时间倒序', () => {
    const result = selectRecentAgentSessions([
      session('old', { updatedAt: 100 }),
      session('newest', { updatedAt: 300 }),
      session('middle', { updatedAt: 200 }),
    ])
    expect(idsOf(result)).toEqual(['newest', 'middle', 'old'])
  })

  test('Given 归档、草稿与委派子会话 When 取最近任务 Then 三类都不出现', () => {
    const result = selectRecentAgentSessions([
      session('archived', { updatedAt: 900, archived: true }),
      session('draft', { updatedAt: 800, isDraft: true }),
      session('child', { updatedAt: 700, parentSessionId: 'parent' }),
      session('normal', { updatedAt: 10 }),
    ])
    expect(idsOf(result)).toEqual(['normal'])
  })

  test('Given 超过上限 When 取最近任务 Then 截断到 limit 且保留最新的', () => {
    const many = Array.from({ length: 20 }, (_, index) => session(`s${index}`, { updatedAt: index }))
    const result = selectRecentAgentSessions(many, { limit: 5 })
    expect(idsOf(result)).toEqual(['s19', 's18', 's17', 's16', 's15'])
  })

  test('Given 未指定上限 When 取最近任务 Then 默认 12 条', () => {
    const many = Array.from({ length: 30 }, (_, index) => session(`s${index}`, { updatedAt: index }))
    expect(selectRecentAgentSessions(many)).toHaveLength(12)
  })

  test('Given 没有会话或上限为 0 When 取最近任务 Then 返回空数组', () => {
    expect(selectRecentAgentSessions([])).toEqual([])
    expect(selectRecentAgentSessions([session('only')], { limit: 0 })).toEqual([])
  })

  test('Given 入参数组 When 取最近任务 Then 不就地改动调用方的数组', () => {
    const input = [session('a', { updatedAt: 1 }), session('b', { updatedAt: 2 })]
    selectRecentAgentSessions(input)
    expect(idsOf(input)).toEqual(['a', 'b'])
  })
})
