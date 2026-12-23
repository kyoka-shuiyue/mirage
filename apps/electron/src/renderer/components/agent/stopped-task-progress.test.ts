import { test, expect } from 'bun:test'
import { groupIntoTurns } from '@proma/session-core'
import type { SDKMessage } from '@proma/shared'
import { buildTaskProgressDataForTurn } from './SDKMessageRenderer'
import { aggregateTaskItems, latestTaskTurns } from './task-progress'

test('暂停清空实时消息后，从已保存的最后一轮恢复创建与更新的步骤', () => {
  const persisted = [
    { type: 'user', message: { content: [{ type: 'text', text: '旧任务' }] } },
    { type: 'assistant', message: { content: [
      { type: 'tool_use', id: 'old', name: 'TaskCreate', input: { subject: '旧步骤' } },
    ] } },
    { type: 'user', message: { content: [{ type: 'text', text: '当前任务' }] } },
    { type: 'assistant', message: { content: [
      { type: 'tool_use', id: 'create-1', name: 'TaskCreate', input: { subject: '当前第一步' } },
      { type: 'tool_use', id: 'create-2', name: 'TaskCreate', input: { subject: '当前第二步' } },
      { type: 'tool_use', id: 'update-2', name: 'TaskUpdate', input: { taskId: '2', status: 'in_progress' } },
    ] } },
    { type: 'user', message: { content: [
      { type: 'tool_result', tool_use_id: 'create-1', content: JSON.stringify({ task: { id: '1' } }) },
      { type: 'tool_result', tool_use_id: 'create-2', content: JSON.stringify({ task: { id: '2' } }) },
    ] } },
  ] as unknown as SDKMessage[]

  const turns = latestTaskTurns(groupIntoTurns(persisted))
  const activities = turns.flatMap((turn) => buildTaskProgressDataForTurn(turn).taskActivities)
  expect(aggregateTaskItems(activities, true).map(({ id, subject, status }) => [id, subject, status])).toEqual([
    ['1', '当前第一步', 'pending'],
    ['2', '当前第二步', 'pending'],
  ])
})
