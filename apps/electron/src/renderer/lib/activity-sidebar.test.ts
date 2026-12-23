import { describe, expect, test } from 'bun:test'
import type { AgentSessionMeta } from '@proma/shared'
import type { SessionIndicatorStatus } from '@/atoms/agent-atoms'
import { buildActivityGroups } from './activity-sidebar'

function session(id: string, overrides: Partial<AgentSessionMeta> = {}): AgentSessionMeta {
  return {
    id,
    title: `会话 ${id}`,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  }
}

function allIds(groups: ReturnType<typeof buildActivityGroups>): string[] {
  return [...groups.priority, ...groups.recent].map(({ session: item }) => item.id)
}

describe('活动侧栏分组', () => {
  test('Given 已查看会话仅在完成后压缩 When 指示器为 completed Then 留在最近而不误报需关注', () => {
    const sessions = [session('viewed'), session('unread')]
    const groups = buildActivityGroups(sessions, new Map(), new Map([['viewed', 'completed'], ['unread', 'completed']]), new Set(['unread']))
    expect(groups.priority.map(item => item.session.id)).toEqual(['unread'])
    expect(groups.recent.map(item => item.session.id)).toEqual(['viewed'])
  })
  test('Given 多工作区会话 When 构建活动分组 Then 保留各项目名称且排除归档会话', () => {
    const groups = buildActivityGroups([
      session('project-a', { workspaceId: 'a', updatedAt: 10 }),
      session('project-b', { workspaceId: 'b', updatedAt: 20 }),
      session('archived', { workspaceId: 'a', archived: true, updatedAt: 30 }),
      session('unassigned', { updatedAt: 5 }),
    ], new Map([['a', '项目 A'], ['b', '项目 B']]), new Map(), new Set())

    expect(groups.recent.map(({ session: item, projectName }) => [item.id, projectName])).toEqual([
      ['project-b', '项目 B'],
      ['project-a', '项目 A'],
      ['unassigned', '未绑定项目'],
    ])
    expect(allIds(groups)).not.toContain('archived')
  })

  test('Given 父会话和委派 child When 构建活动分组 Then child 只汇总到父项且孤儿 child 保留为根项', () => {
    const groups = buildActivityGroups([
      session('parent', { updatedAt: 10 }),
      session('child', { parentSessionId: 'parent', sourceDelegationId: 'delegation-1', updatedAt: 20 }),
      session('orphan-child', { parentSessionId: 'missing-parent', sourceDelegationId: 'delegation-2', updatedAt: 5 }),
    ], new Map(), new Map(), new Set(['child']))

    expect(allIds(groups)).toEqual(['parent', 'orphan-child'])
    expect(groups.recent.find(({ session: item }) => item.id === 'parent')?.unread).toBe(true)
  })

  test('Given 父会话 running 且 child blocked When 汇总 Then 父项采用 blocked 优先级', () => {
    const groups = buildActivityGroups([
      session('parent', { updatedAt: 10 }),
      session('child', { parentSessionId: 'parent', sourceDelegationId: 'delegation-1', updatedAt: 20 }),
    ], new Map(), new Map<string, SessionIndicatorStatus>([
      ['parent', 'running'],
      ['child', 'blocked'],
    ]), new Set())

    expect(groups.priority.map(({ session: item, status }) => [item.id, status])).toEqual([
      ['parent', 'blocked'],
    ])
    expect(groups.recent).toEqual([])
    expect(groups.priority[0]?.targetSession?.id).toBe('child')
  })

  test('Given 父会话自身也被阻塞 When 点击关注项 Then 优先处理父会话自身', () => {
    const groups = buildActivityGroups([
      session('parent'), session('child', { parentSessionId: 'parent', sourceDelegationId: 'd' }),
    ], new Map(), new Map([['parent', 'blocked'], ['child', 'blocked']]), new Set())
    expect(groups.priority[0]?.targetSession).toBeUndefined()
  })

  test('Given 只有协作完成结果未读 When 汇总 Then 点击目标为该协作会话', () => {
    const groups = buildActivityGroups([
      session('parent'), session('child', { parentSessionId: 'parent', sourceDelegationId: 'd' }),
    ], new Map(), new Map([['child', 'completed']]), new Set(['child']))
    expect(groups.priority[0]?.session.id).toBe('parent')
    expect(groups.priority[0]?.targetSession?.id).toBe('child')
  })

  test('Given 父项较旧但 child 最近更新 When 排序 Then 父项使用整棵会话树的最大更新时间', () => {
    const groups = buildActivityGroups([
      session('parent', { updatedAt: 10 }),
      session('child', { parentSessionId: 'parent', sourceDelegationId: 'delegation-1', updatedAt: 300 }),
      session('other', { updatedAt: 200 }),
    ], new Map(), new Map(), new Set())

    expect(groups.recent.map(({ session: item }) => item.id)).toEqual(['parent', 'other'])
  })

  test('Given 更新时间相同 When 排序 Then 按会话 ID 稳定打破平局', () => {
    const groups = buildActivityGroups([
      session('z-session', { updatedAt: 50 }),
      session('a-session', { updatedAt: 50 }),
    ], new Map(), new Map(), new Set())

    expect(groups.recent.map(({ session: item }) => item.id)).toEqual(['a-session', 'z-session'])
  })

  test('Given 空输入或仅有 idle 会话 When 构建分组 Then 分别返回空组或全部放入 recent', () => {
    expect(buildActivityGroups([], new Map(), new Map(), new Set())).toEqual({ priority: [], recent: [] })

    const groups = buildActivityGroups([session('idle')], new Map(), new Map(), new Set())
    expect(groups.priority).toEqual([])
    expect(groups.recent.map(({ session: item }) => item.id)).toEqual(['idle'])
  })

  test('Given frozen 输入 When 构建活动分组 Then 不修改会话数组或其内容', () => {
    const input = Object.freeze([
      Object.freeze(session('parent', { updatedAt: 10 })),
      Object.freeze(session('child', {
        parentSessionId: 'parent',
        sourceDelegationId: 'delegation-1',
        updatedAt: 20,
      })),
    ])

    expect(() => buildActivityGroups(input, new Map(), new Map(), new Set())).not.toThrow()
    expect(input.map(({ id, updatedAt }) => [id, updatedAt])).toEqual([
      ['parent', 10],
      ['child', 20],
    ])
  })
})
