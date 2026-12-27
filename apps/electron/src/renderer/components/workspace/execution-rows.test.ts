import { describe, expect, test } from 'bun:test'
import type { SDKAssistantMessage, SDKMessage } from '@proma/shared'
import { executionRows } from './execution-rows'

function call(uuid: string, name: string): SDKAssistantMessage {
  return {
    type: 'assistant', uuid, parent_tool_use_id: null,
    message: { content: [{ type: 'tool_use', name, id: 'same', input: { file_path: 'demo.md' } }] },
  }
}

function receipt(uuid: string, failed = false): SDKMessage {
  return {
    type: 'user', uuid, parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: 'same', content: '', is_error: failed }] },
  }
}

describe('分屏中的执行过程与主会话使用相同的工具回执', () => {
  test('历史和实时消息重叠时只算一份，后来的同号工具仍单独计数', () => {
    const read = call('first', 'Read')
    const write = call('second', 'Write')
    const result = receipt('first-result')
    const history = [read, result]
    const live = [structuredClone(read), structuredClone(result), write]
    const pending = executionRows(history, live, true)
    expect(pending.map(row => [row.name, row.status])).toEqual([['Read', 'done'], ['Write', 'active']])
    expect(pending[0]?.id).not.toBe(pending[1]?.id)
    expect(executionRows(history, [...live, receipt('second-result', true)], false)
      .map(row => row.status)).toEqual(['done', 'failed'])
  })

  test('重放和未生成完的参数不抢走回执，停止后未确认的工具保留未知状态', () => {
    const pending = call('third', 'Edit')
    const rows = executionRows([
      { ...call('replay', 'Write'), isReplay: true },
      { ...call('streaming', 'Read'), _partial: true },
      call('sent', 'Read'), receipt('result'),
    ], [pending], false)
    expect(rows.map(row => [row.name, row.status])).toEqual([['Read', 'done'], ['Edit', 'unknown']])
  })

  test('新用户输入划分回合，不把另一轮的同号回执认成旧任务已完成', () => {
    const rows = executionRows([
      call('old', 'Read'),
      { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'text', text: '继续修改' }] } },
      call('new', 'Write'), receipt('new-result'),
    ], [], false)
    expect(rows.map(row => row.status)).toEqual(['unknown', 'done'])
  })
})
