import { describe, expect, test } from 'bun:test'
import type { ToolActivity } from '@/atoms/agent-atoms'
import type { AssistantTurn, MessageGroup } from '@proma/session-core'
import { aggregateTaskItems, isTerminalTaskStatus, latestTaskTurns, mergeTaskActivities, taskDockSummary } from './task-progress'

function activity(toolName: string, input: Record<string, unknown>, result?: string): ToolActivity {
  return {
    toolUseId: `${toolName}-${Math.random()}`,
    toolName,
    input,
    result,
    done: true,
  }
}

describe('任务进度聚合', () => {
  test('given Pi and Claude compatible TaskUpdate statuses when aggregating then preserves terminal and blocked states', () => {
    const activities = [
      activity('TaskUpdate', { taskId: 'done', subject: '完成项', status: 'completed' }),
      activity('TaskUpdate', { taskId: 'blocked', subject: '阻塞项', status: 'blocked' }),
      activity('TaskUpdate', { taskId: 'cancelled', subject: '取消项', status: 'cancelled' }),
      activity('TaskUpdate', { taskId: 'error', subject: '失败项', status: 'error' }),
    ]

    const items = aggregateTaskItems(activities, false)
    expect(items.map((item) => item.status)).toEqual(['completed', 'blocked', 'cancelled', 'error'])
    expect(taskDockSummary(items)).toEqual({ completed: 1, label: '清单有失败项' })
    expect(taskDockSummary(items.slice(0, 3))).toEqual({ completed: 1, label: '清单有受阻项' })
    expect(taskDockSummary(items.slice(2, 3))).toEqual({ completed: 0, label: '清单有取消项' })
    expect(taskDockSummary(items.slice(0, 1))).toEqual({ completed: 1 })
    expect(isTerminalTaskStatus('completed')).toBe(true)
    expect(isTerminalTaskStatus('cancelled')).toBe(true)
    expect(isTerminalTaskStatus('error')).toBe(true)
    expect(isTerminalTaskStatus('blocked')).toBe(false)
  })

  test('given a legacy TodoWrite activity when aggregating then ignores the snapshot instead of showing false progress', () => {
    const activities = [activity('TodoWrite', {
      todos: [{ subject: '不应展示', status: 'in_progress' }],
    })]

    expect(aggregateTaskItems(activities, false)).toEqual([])
  })

  test('given a TaskCreate tool result and update when aggregating then links the SDK task id', () => {
    const activities = [
      activity('TaskCreate', { subject: '检查实现' }, JSON.stringify({ task: { id: '42', subject: '检查实现' } })),
      activity('TaskUpdate', { taskId: '42', status: 'in_progress', activeForm: '正在检查实现' }),
    ]

    expect(aggregateTaskItems(activities, false)).toEqual([
      { id: '42', subject: '检查实现', status: 'in_progress', activeForm: '正在检查实现' },
    ])
  })

  test('跨轮续做只传 ID 时，优先显示本次工具确认的原题与状态，忽略不同 ID 的结果', () => {
    const updates = [
      activity('TaskUpdate', { taskId: '1' }, JSON.stringify({ task: { id: '1', subject: '核对日期', status: 'completed' } })),
      activity('TaskUpdate', { taskId: '2' }, JSON.stringify({ task: { id: '1', subject: '另一个任务', status: 'cancelled' } })),
    ]
    expect(aggregateTaskItems(updates, false, new Map([['1', '旧标题']]))).toEqual([
      { id: '1', subject: '核对日期', status: 'completed', activeForm: undefined },
      { id: '2', subject: '任务 #2', status: 'pending', activeForm: undefined },
    ])
  })

  test('进度更新失败时，不把输入中的完成声明当成成功', () => {
    const create = activity('TaskCreate', { subject: '应保留' }, JSON.stringify({ task: { id: '9' } }))
    const attempted = activity('TaskUpdate', { taskId: '9', status: 'completed' })
    const updated = mergeTaskActivities([create, attempted], [{ ...attempted, isError: true }])
    expect(aggregateTaskItems(updated, true)[0]?.status).toBe('pending')
  })

  test('given an update without a current-turn create when aggregating without history then does not recover a prior turn subject', () => {
    const activities = [activity('TaskUpdate', { taskId: 'prior-task', status: 'in_progress' })]

    expect(aggregateTaskItems(activities, false)).toEqual([
      { id: 'prior-task', subject: '任务 #prior-task', status: 'in_progress', activeForm: undefined },
    ])
    expect(aggregateTaskItems(activities, false, new Map([['prior-task', '历史任务']]))).toEqual([
      { id: 'prior-task', subject: '历史任务', status: 'in_progress', activeForm: undefined },
    ])
  })
})

describe('任务进度快照保留', () => {
  test('Given 新一段只含后续步骤 When 合并 Then 之前的步骤仍在且状态跟着更新', () => {
    const first = activity('TaskCreate', { subject: '第一步' }, JSON.stringify({ task: { id: '1', subject: '第一步' } }))
    const second = activity('TaskCreate', { subject: '第二步' }, JSON.stringify({ task: { id: '2', subject: '第二步' } }))
    const update = activity('TaskUpdate', { taskId: '2', status: 'in_progress' })

    const initial = mergeTaskActivities([], [first, second])
    const combined = mergeTaskActivities(initial, [update])
    expect(aggregateTaskItems(combined, false).map((item) => [item.subject, item.status])).toEqual([
      ['第一步', 'pending'],
      ['第二步', 'in_progress'],
    ])
    expect(mergeTaskActivities(combined, [update])).toBe(combined)
  })

  test('Given 同一个创建步骤的结果稍后到达 When 合并 Then 使用真实任务编号', () => {
    const pending = activity('TaskCreate', { subject: '检查' })
    const finished = { ...pending, result: JSON.stringify({ task: { id: '42', subject: '检查' } }) }
    const combined = mergeTaskActivities([pending], [finished])
    expect(aggregateTaskItems(combined, false)[0]?.id).toBe('42')
  })
})

describe('暂停后的任务来源', () => {
  test('从最后一条用户输入之后的全部助手片段恢复步骤，不能混入旧轮次', () => {
    const previous: AssistantTurn = { type: 'assistant-turn', assistantMessages: [], turnMessages: [] }
    const first: AssistantTurn = { type: 'assistant-turn', assistantMessages: [], turnMessages: [] }
    const second: AssistantTurn = { type: 'assistant-turn', assistantMessages: [], turnMessages: [] }
    const groups = [
      { type: 'user', message: {} }, previous,
      { type: 'user', message: {} }, first,
      { type: 'system', message: {}, identityMessage: {} }, second,
    ] as unknown as MessageGroup[]
    expect(latestTaskTurns(groups)).toEqual([first, second])
    expect(latestTaskTurns([...groups, { type: 'user', message: {} } as MessageGroup])).toEqual([])
    expect(latestTaskTurns([previous] as MessageGroup[])).toEqual([])
  })
})
