import { describe, expect, test } from 'bun:test'
import type { SDKContentBlock, SDKMessage } from '@proma/shared'
import { matchToolResults, groupCommandRuns, toolFailed } from './command-runs'
import { buildAssistantTurnRenderItems } from './ProcessBlockGroup'

const command = (id: string, name = 'Bash'): SDKContentBlock => ({ type: 'tool_use', id, name, input: { command: 'pwd' } })
const explanation: SDKContentBlock = { type: 'text', text: '已找到入口，接下来检查配置。' }

describe('实时执行时间线', () => {
  test('执行与历史均隐藏思考，保留公开说明、工具顺序与原始索引', () => {
    const thinking: SDKContentBlock = { type: 'thinking', thinking: 'Updating task status.' }
    const blocks = [thinking, explanation, command('1'), thinking, command('2'), { type: 'text', text: '已完成。' } as SDKContentBlock, thinking]
    for (const isStreaming of [true, false]) {
      const items = buildAssistantTurnRenderItems(blocks, { isStreaming })
      const visible = items.flatMap(item => item.type === 'block' ? [item.item] : item.items)
      expect(visible.map(item => item.index)).toEqual([1, 2, 4, 5])
      expect(visible.map(item => item.block.type)).toEqual(['text', 'tool_use', 'tool_use', 'text'])
      expect(items.map(item => item.type)).toEqual(isStreaming ? ['process-group'] : ['process-group', 'block'])
      expect(groupCommandRuns(visible.map(item => item.block))).toEqual([[0], [1, 2], [3]])
      expect(buildAssistantTurnRenderItems([thinking], { isStreaming })).toEqual([])
    }
    expect(blocks[0]).toBe(thinking)
  })
  test('整轮仍在执行时，已返回的成功与失败命令均结束，未返回命令继续运行', () => {
    const done = command('done')
    const failed = command('failed')
    const pending = command('pending')
    const messages: SDKMessage[] = [
      { type: 'assistant', message: { content: [done, failed, pending] }, parent_tool_use_id: null },
      {type:'user',uuid:'results',message:{role:'user',content:[
        {type:'tool_result',tool_use_id:'done',content:'OK'},
        {type:'tool_result',tool_use_id:'failed',content:'exit 1',is_error:true},
      ]},parent_tool_use_id:null},
    ]
    const results = matchToolResults(messages)
    expect(results.has(done)).toBe(true)
    expect(toolFailed(results, done)).toBe(false)
    expect(toolFailed(results, failed)).toBe(true)
    expect(results.has(pending)).toBe(false)
  })
  test('连续同类命令合并，解释文字和不同工具保持原顺序', () => {
    expect(groupCommandRuns([command('1'), command('2'), explanation, command('3'), command('4', 'Read'), command('5', 'Read')]))
      .toEqual([[0, 1], [2], [3], [4], [5]])
    expect(groupCommandRuns([])).toEqual([])
    expect(groupCommandRuns([command('1', 'TerminalExecute'), command('2', 'TerminalExecute')])).toEqual([[0, 1]])
  })

  test('工具后的公开说明在执行中留在过程里，完成后末尾回答移到外部', () => {
    const blocks = [explanation, command('1'), { type: 'text', text: '校验通过。' } as SDKContentBlock]
    const live = buildAssistantTurnRenderItems(blocks, { isStreaming: true })
    expect(live).toHaveLength(1)
    expect(live[0]?.type).toBe('process-group')
    const completed = buildAssistantTurnRenderItems(blocks, { isStreaming: false })
    expect(completed.map(item => item.type)).toEqual(['process-group', 'block'])
  })
})
