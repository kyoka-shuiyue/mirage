import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SDKAssistantMessage, SDKContentBlock, SDKMessage, SDKToolResultBlock, SDKToolUseBlock } from '@proma/shared'
import { AssistantTurnRenderer } from './SDKMessageRenderer'
import { buildProcessNotes as renderNotes } from './process-notes'
import { matchToolResults, toolFailed } from './command-runs'

function buildProcessNotes(
  blocks: readonly SDKContentBlock[],
  states: ReadonlyMap<string, boolean>,
  options?: Parameters<typeof renderNotes>[2],
): Map<number, string> {
  const receipts = new Map<SDKContentBlock, SDKToolResultBlock>()
  for (const block of blocks) {
    if (block.type !== 'tool_use' || typeof block.id !== 'string' || !states.has(block.id)) continue
    receipts.set(block, { type: 'tool_result', tool_use_id: block.id, content: '', is_error: states.get(block.id) })
  }
  return renderNotes(blocks, receipts, options)
}

const tool = (name: string, id: string): SDKToolUseBlock => ({
  type: 'tool_use', id, name, input: { command: 'private-command', file_path: '/private/path', _intent: 'private-intent' },
})
const result = (id: string, failed = false): SDKMessage => ({
  type: 'user', parent_tool_use_id: null,
  message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: failed, content: 'private-output' }] },
})
const hidden: SDKContentBlock = { type: 'thinking', thinking: 'private-thinking' }
const reasoning: SDKContentBlock = { type: 'reasoning', text: 'private-reasoning' }
const explanation: SDKContentBlock = { type: 'text', text: '我先确认入口在哪里。' }
const answer: SDKContentBlock = { type: 'text', text: '这是最终答复。' }

function renderTurn(
  content: SDKContentBlock[],
  results: SDKMessage[] = [],
  { isStreaming = true, partial = false } = {},
): string {
  const message: SDKAssistantMessage & { _partial: boolean } = {
    type: 'assistant', parent_tool_use_id: null, message: { content }, _partial: partial,
  }
  const turnMessages = [message, ...results]
  return renderToStaticMarkup(
    <AssistantTurnRenderer
      turn={{ type: 'assistant-turn', assistantMessages: [message], turnMessages }}
      allMessages={turnMessages}
      isStreaming={isStreaming}
    />,
  )
}

describe('缺少公开说明时的执行过程概述', () => {
  test('自动接续按实际开启的轮次展示，只渲染固定的复核分类，不展示原始指令', () => {
    const blocks = [tool('Read', 'r'), answer]
    const record: SDKMessage = { type: 'result', _tabContinuations: ['json', 'private-input', 'testing', '__proto__'] }
    const html = renderTurn(blocks, [result('r'), record], { isStreaming: false })
    expect(html).toContain('自动接续 2 次')
    expect(html).toContain('核对 JSON 格式、复验测试结果')
    expect(html).not.toContain('private-input')
    expect(renderTurn(blocks, [result('r')])).not.toContain('自动接续')
  })
  test('复核过程只显示实际结果的固定标签，历史中的异常字段与原文不能显示', () => {
    for (const [entry, label] of [
      ['original', '已从交付入口复核原稿'], ['candidate', '已从交付入口复核改稿'], ['unverified', '交付入口尚未核实'],
      ['__proto__', ''], ['private-name', ''],
    ] as const) {
      const record: SDKMessage = { type: 'result', _tabContinuations: ['inspect', 'explore', 'compare'], _tabReviewEntry: entry }
      const html = renderTurn([tool('Read', 'r'), answer], [result('r'), record], { isStreaming: false })
      expect(html).toContain('自动接续 3 次')
      expect(html).toContain('补充核验、尝试另一版、对照择优')
      if (label) expect(html).toContain(label)
      else expect(html).not.toContain('交付入口')
      expect(html).not.toContain('private-name')
    }
  })

  test('长程回读只合并相邻同类步骤，经过其他检查后保留再次回读的位置', () => {
    const record: SDKMessage = { type: 'result', _tabContinuations: ['file', 'file', 'file', 'json', 'file', 'file'] }
    const html = renderTurn([tool('Read', 'r'), answer], [result('r'), record], { isStreaming: false })
    expect(html).toContain('自动接续 6 次')
    expect(html).toContain('核对交付文件 × 3、核对 JSON 格式、核对交付文件 × 2')
  })

  test('模型只给工具调用时，准备、执行、回执都在同一处显示，不引入模型消息', () => {
    const blocks = [hidden, tool('Read', 'r')]
    const original = structuredClone(blocks)
    expect(renderTurn(blocks, [], { partial: true })).toContain('正在准备读取文件。')
    expect(renderTurn(blocks)).toContain('正在读取文件。')
    const done = renderTurn(blocks, [result('r')])
    expect(done).toContain('已读取文件。')
    expect(done).not.toContain('条消息')
    expect(done).not.toContain('private-thinking')
    expect(blocks).toEqual(original)
  })

  test('相邻搜索与读取合为一句，文件修改开启新阶段，隐藏块和空文本不占位置', () => {
    const blocks = [tool('Glob', 'a'), hidden, tool('Grep', 'b'), { type: 'text', text: ' ' }, tool('Read', 'c'), tool('Edit', 'd')]
    const notes = buildProcessNotes(blocks, new Map([['a', false], ['b', false], ['c', false]]), { isStreaming: true })
    expect([...notes]).toEqual([[0, '已查看文件信息。'], [5, '正在更新文件。']])
  })

  test('预览、读取和截图合成简短过程，单次动作更具体，成功截图不暗示画面通过验收', () => {
    const blocks = [tool('BrowserPreviewOpen', 'p'), tool('BrowserObserve', 'o'), tool('BrowserScreenshot', 's')]
    const success = new Map(blocks.map(block => [block.id, false]))
    expect([...buildProcessNotes(blocks, success)]).toEqual([[0, '已查看网页。']])
    expect([...buildProcessNotes(blocks.slice(-1), success).values()]).toEqual(['已获取页面截图。'])
    expect([...buildProcessNotes(blocks.slice(0, 1), new Map(), { isStreaming: true }).values()])
      .toEqual(['正在打开本地网页预览。'])
    expect([...buildProcessNotes(blocks, new Map(success).set('s', true)).values()]).toEqual(['查看网页时遇到错误。'])
    const click = tool('BrowserClick', 'c')
    expect([...buildProcessNotes([...blocks, click], success, { isStreaming: true }).values()])
      .toEqual(['已查看网页。', '正在操作浏览器。'])
    const html = renderTurn(blocks, blocks.map(block => result(block.id)))
    expect(html.match(/data-process-note/g)).toHaveLength(1)
    expect(html.match(/data-process-row/g)).toHaveLength(3)
    expect(html).not.toContain('通过验收')
  })

  test('画布手势和紧随的截图合为一次操作，保留各条工具，不替模型判断画面', () => {
    const drag = { ...tool('BrowserDrag', 'a'), input: { canvasDirection: 'right', tabId: 'private-id' } }
    const wheel = { ...tool('BrowserScroll', 'c'), input: { canvasWheel: true, deltaY: -120 } }
    const blocks = [drag, tool('BrowserScreenshot', 'b'), wheel, tool('BrowserScreenshot', 'd')]
    const ok = new Map(blocks.map(block => [block.id, false]))
    expect([...buildProcessNotes([drag], ok)]).toEqual([[0, '已向画布发送拖动手势。']])
    expect([...buildProcessNotes([wheel], new Map(), { isStreaming: true })]).toEqual([[0, '正在向画布发送滚轮操作。']])
    expect([...buildProcessNotes(blocks, ok)]).toEqual([[0, '已操作画布并截图。']])
    expect([...buildProcessNotes(blocks, new Map(ok).set('b', true))]).toEqual([[0, '操作画布并截图时遇到错误。']])
    const html = renderTurn(blocks, blocks.map(block => result(block.id)))
    expect(html.match(/data-process-note/g)).toHaveLength(1)
    expect(html.match(/data-process-row/g)).toHaveLength(4)
    expect(html).not.toContain('private-id')
    expect(html).not.toContain('已缩放')
  })

  test('普通滚动、元素拖动和错误参数不能伪装成画布说明，工具输入不能混入文字', () => {
    for (const block of [tool('BrowserDrag', 'a'), tool('BrowserScroll', 'a'),
      { ...tool('BrowserDrag', 'a'), input: { canvasDirection: 'private-input' } },
      { ...tool('BrowserScroll', 'a'), input: { canvasWheel: true, deltaY: 'private-input' } }]) {
      expect([...buildProcessNotes([block], new Map([['a', false]]))]).toEqual([[0, '浏览器已返回结果。']])
    }
  })

  test('同一文件反复写读仅留一句，六个工具行仍在，前后其他操作保持顺序', () => {
    const pairs = ['Write', 'Edit', 'MultiEdit'].flatMap((name, i) => [tool(name, 'w' + i), tool('Read', 'r' + i)])
    const blocks = [tool('Bash', 'before'), ...pairs, tool('WebSearch', 'after')]
    const notes = buildProcessNotes(blocks, new Map(blocks.map(block => [block.id, false])))
    expect([...notes]).toEqual([[0, '命令已返回结果。'], [1, '已更新并读取同一文件。'], [7, '已搜索网页。']])
    const html = renderTurn(pairs, pairs.map(block => result(block.id)))
    expect(html.match(/data-process-note/g)).toHaveLength(1)
    expect(html.match(/data-process-row/g)).toHaveLength(6)
    expect(html).not.toContain('验证通过')
  })

  test('真实续做会在完整写读之间更新进度，只有成功的进度更新可跨过', () => {
    const blocks = ['Write', 'Edit', 'Write'].flatMap((name, i) => [
      tool(name, 'w' + i), tool('Read', 'r' + i), tool('TaskUpdate', 'p' + i),
    ])
    const success = new Map(blocks.map(block => [block.id, false]))
    expect([...buildProcessNotes(blocks, success)]).toEqual([[0, '已更新并读取同一文件。']])
    expect(renderTurn(blocks, blocks.map(block => result(block.id))).match(/data-process-note/g)).toHaveLength(1)
    const missing = new Map(success)
    missing.delete('p0')
    expect(buildProcessNotes(blocks, missing).size).toBe(2)
    expect(buildProcessNotes(blocks, new Map(success).set('p1', true)).size).toBe(2)
    expect(buildProcessNotes(blocks.with(2, tool('TaskCreate', 'p0')), success).size).toBe(2)
    const other = blocks.map((block, i) => i === 3 || i === 4 ? { ...block, input: { path: '/other' } } : block)
    expect(buildProcessNotes(other, success).size).toBe(3)
  })

  test('批量工作反复交替两个动作时只保留首组概述，保留现场状态和全部工具行', () => {
    const batch = Array.from({ length: 19 }, (_, i) => tool(i % 2 ? 'Write' : 'CustomCheck', String(i)))
    const ok = new Map(batch.map(block => [block.id, false]))
    const notes = buildProcessNotes(batch, ok)
    expect([...notes]).toEqual([[0, '工具已返回结果。'], [1, '已更新文件。']])
    const html = renderTurn(batch, batch.map(block => result(block.id)))
    expect(html.match(/data-process-row/g)).toHaveLength(19)
    expect(html.match(/data-process-note/g)).toHaveLength(2)
    const pending = new Map(ok)
    pending.delete('18')
    expect(buildProcessNotes(batch, pending, { isStreaming: true }).get(18)).toBe('正在调用工具。')
    expect(buildProcessNotes(batch, pending, { stoppedByUser: true }).get(18)).toContain('停止')
    const broken = buildProcessNotes(batch, new Map(ok).set('6', true))
    expect(broken.get(6)).toContain('错误')
    expect(broken.get(7)).toBe('已更新文件。')
    const split = [...batch.slice(0, 4), explanation, ...batch.slice(4)]
    expect(buildProcessNotes(split, ok).get(6)).toBe('已更新文件。')
  })

  test('当前写读遇错、未确认或停止时，不将未完成的步骤并入已完成的写读', () => {
    const blocks = [tool('Write', 'w'), tool('Read', 'r')]
    const success = new Map([['w', false], ['r', false]])
    const writeDone = new Map([['w', false]])
    expect([...buildProcessNotes(blocks, writeDone, { isStreaming: true }).values()])
      .toEqual(['已更新文件。', '正在读取文件。'])
    expect(buildProcessNotes(blocks, writeDone, { stoppedByUser: true }).get(1)).toContain('已按要求停止')
    expect(buildProcessNotes(blocks, writeDone).get(1)).toContain('未收到')
    expect(buildProcessNotes(blocks, success, { stoppedByUser: true }).size).toBe(2)
    for (const failed of ['w', 'r']) {
      const results = new Map(success).set(failed, true)
      const notes = [...buildProcessNotes(blocks, results).values()]
      expect(notes).toHaveLength(2)
      expect(notes.join('')).toContain('遇到错误')
    }
    const next = [tool('Write', 'w2'), tool('Read', 'r2')]
    const live = buildProcessNotes([...blocks, ...next], new Map(success).set('w2', false), { isStreaming: true })
    expect(live.get(3)).toBe('正在读取文件。')
  })

  test('相同文件名、空路径、缺失路径或重复调用 ID 都不能证明更新与读取来自同一文件', () => {
    const success = new Map([['w', false], ['r', false]])
    const write = tool('Write', 'w')
    const read = tool('Read', 'r')
    for (const pair of [
      [write, { ...read, input: { path: '/other/path' } }],
      [{ ...write, input: {} }, { ...read, input: {} }],
      [{ ...write, input: { path: ' ' } }, { ...read, input: { path: ' ' } }],
      [write, { ...read, id: 'w' }],
    ]) expect(buildProcessNotes(pair, success).size).toBe(2)
    const same = [{ ...write, input: { path: '/private/path' } }, { ...read, input: { filePath: '/private/path' } }]
    expect([...buildProcessNotes(same, success).values()]).toEqual(['已更新并读取同一文件。'])
  })

  test('写读不跨其他工具或公开说明合并，模型已有公开说明优先', () => {
    const success = new Map([['w', false], ['r', false], ['other', false]])
    const write = tool('Write', 'w')
    const read = tool('Read', 'r')
    for (const middle of [explanation, tool('Bash', 'other'), tool('TaskUpdate', 'other')]) {
      const notes = buildProcessNotes([write, middle, read], success)
      expect([...notes.values()]).not.toContain('已更新并读取同一文件。')
    }
    expect(buildProcessNotes([explanation, write, read], success).size).toBe(0)
  })

  test('真实说明优先，任务浮层不重复播报，纯问答、思考和无效占位不生成概述', () => {
    const blocks = [explanation, tool('TaskUpdate', 'task'), tool('Grep', 'a'), hidden, tool('Read', 'b')]
    const html = renderTurn(blocks)
    expect(html.match(/我先确认入口在哪里。/g)).toHaveLength(1)
    expect(html).not.toContain('data-process-note')
    for (const content of [[answer], [reasoning, hidden], [tool('TaskCreate', 'task')], [tool('Read', '')]]) {
      expect(buildProcessNotes(content, new Map(), { isStreaming: true }).size).toBe(0)
    }
    expect(renderTurn([hidden, answer])).not.toContain('执行过程')
  })

  test('工具之后才给出的同一句公开说明替代界面概述，不删除模型后续文字', () => {
    const text = '已读取文件，接下来更新配置。'
    const html = renderTurn([tool('Read', 'a'), { type: 'text', text }, tool('Edit', 'b')], [result('a')])
    expect(html).toContain(text)
    expect(html).not.toContain('data-process-note')
  })

  test('概述在合并命令按钮之外，失败和未返回按各自回执更新，不跟随整轮状态', () => {
    const blocks = [tool('Bash', 'a'), reasoning, tool('Bash', 'b'), tool('Bash', 'c')]
    const html = renderTurn(blocks, [result('a'), result('b', true)])
    expect(html.match(/data-process-note/g)).toHaveLength(1)
    expect(html).toContain('有操作失败，正在等待其余结果。')
    expect(html.indexOf('有操作失败，正在等待其余结果。')).toBeLessThan(html.indexOf('data-command-group'))
    expect(html).toContain('1 个待返回')
    expect(html).toContain('1 个失败')
    const failed = renderTurn(blocks, [result('a'), result('b', true), result('c')])
    expect(failed).toContain('运行命令时遇到错误。')
    expect(failed).toContain('data-command-running="false"')
  })

  test('停止只影响缺回执的步骤，历史记录不能把缺失结果说成完成', () => {
    const blocks = [tool('Read', 'r'), tool('Write', 'w')]
    const results = new Map([['r', false]])
    expect([...buildProcessNotes(blocks, results, { stoppedByUser: true }).values()])
      .toEqual(['已读取文件。', '本轮已按要求停止，结果尚未确认。'])
    expect(buildProcessNotes(blocks, results).get(1)).toContain('未收到')
    expect(buildProcessNotes(blocks, new Map([['w', true]]), { stoppedByUser: true }).get(1)).toBe('更新文件时遇到错误。')
  })

  test('未知工具和 MCP 不暴露名称、输入、输出或推理内容，也不据此断言业务结果', () => {
    const blocks = [hidden, tool('private-tool', 't'), tool('mcp__private-server__private-action', 'm'), reasoning]
    const notes = [...buildProcessNotes(blocks, new Map([['t', false], ['m', true]])).values()]
    expect(notes).toEqual(['工具已返回结果。', '调用 MCP 工具时遇到错误。'])
    expect(notes.join('')).not.toContain('private')
  })

  test('可见终端只确认命令已发出，等待工具返回不等同于子任务已完成', () => {
    const blocks = [tool('TerminalExecute', 'cmd'), tool('mcp__collaboration__wait_for_delegations', 'wait')]
    const notes = buildProcessNotes(blocks, new Map([['cmd', false], ['wait', false]]))
    expect([...notes.values()]).toEqual(['已向终端发送命令。', '本次等待已结束。'])
  })

  test('本轮工具不采用前后轮同名 ID 的结果，跨系统提示返回的真实错误仍可见', () => {
    const call: SDKAssistantMessage = { type: 'assistant', parent_tool_use_id: null, message: { content: [tool('Bash', 'reused')] } }
    const user: SDKMessage = { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'text', text: '检查一次' }] } }
    const render = (after: SDKMessage[]) => renderToStaticMarkup(
      <AssistantTurnRenderer
        turn={{ type: 'assistant-turn', assistantMessages: [call], turnMessages: [call] }}
        allMessages={[result('reused'), user, call, ...after, user, result('reused')]}
        isStreaming
      />,
    )
    expect(render([])).toContain('正在运行命令。')
    const denied = render([{ type: 'system', subtype: 'permission_denied' }, result('reused', true)])
    expect(denied).toContain('运行命令时遇到错误。')
    expect(denied).toContain('aria-label="失败"')
  })

  test('同一轮复用编号，早先的成功回执不能提前结束后一次写入，后一次失败不影响先前成功', () => {
    const call = (name: string): SDKAssistantMessage => ({
      type: 'assistant', parent_tool_use_id: null, message: { content: [tool(name, 'same')] },
    })
    const read = call('Read')
    const write = call('Write')
    const render = (after: SDKMessage[]) => {
      const messages = [read, result('same'), write, ...after]
      return renderToStaticMarkup(<AssistantTurnRenderer
        turn={{ type: 'assistant-turn', assistantMessages: [read, write], turnMessages: messages }}
        allMessages={messages}
        isStreaming
      />)
    }
    const pending = render([])
    expect(pending).toContain('已读取文件。')
    expect(pending).toContain('正在更新文件。')
    expect(pending).not.toContain('已更新文件。')
    const failed = render([result('same', true)])
    expect(failed).toContain('已读取文件。')
    expect(failed).toContain('更新文件时遇到错误。')
    expect(failed.match(/aria-label="失败"/g)).toHaveLength(1)
    expect(failed.indexOf('aria-label="失败"')).toBeGreaterThan(failed.indexOf('更新文件时遇到错误。'))
  })

  test('相同编号同时在途时不推测结果，子任务回执与顶层分开', () => {
    const a = tool('Read', 'same')
    const b = tool('Write', 'same')
    const call = (block: SDKToolUseBlock, parent: string | null): SDKAssistantMessage => ({
      type: 'assistant', parent_tool_use_id: parent, message: { content: [block] },
    })
    const overlap = matchToolResults([call(a, null), call(b, null), result('same'), result('same', true)])
    expect(overlap.size).toBe(0)
    const split = matchToolResults([call(a, null), call(b, 'child'),
      { ...result('same', true), parent_tool_use_id: 'child' }, result('same')])
    expect(toolFailed(split, a)).toBe(false)
    expect(toolFailed(split, b)).toBe(true)
  })

  test('末尾最终回答在执行中保留，结束后完整移出折叠区，原始推理始终不可见', () => {
    const blocks = [hidden, tool('Bash', 'a'), answer, reasoning]
    const live = renderTurn(blocks, [result('a')])
    expect(live).toContain('命令已返回结果。')
    expect(live).toContain('这是最终答复。')
    const done = renderTurn(blocks, [result('a')], { isStreaming: false })
    expect(done).toContain('aria-expanded="false"')
    expect(done).not.toContain('data-process-note')
    expect(done.match(/这是最终答复。/g)).toHaveLength(1)
    for (const html of [live, done]) {
      expect(html).not.toContain('private-thinking')
      expect(html).not.toContain('private-reasoning')
    }
  })
})
