import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { atom, createStore, Provider } from 'jotai'
import { AgentViewContext } from '@/contexts/workspace-pane'
import type { SDKMessage } from '@proma/shared'
import { currentAgentSessionIdAtom } from '@/atoms/agent-atoms'
import { ChatToolBlock } from '../chat/ChatToolBlock'
import { ContentBlock } from './ContentBlock'

function renderTool(kind: 'Agent' | 'Chat', result?: string, name = 'Bash', owned = kind === 'Agent', isError = false) {
  const input = name === 'Read' ? { file_path: 'report.md' } : { command: 'echo ok' }
  const messages: SDKMessage[] = result === undefined ? [] : [{
    type: 'user', parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: 'call', content: result, is_error: isError }] },
  }]
  const store = createStore()
  store.set(currentAgentSessionIdAtom, 'other-session')
  const owner = owned ? { sessionId: 'source-session', modelSelectorOpen: atom(false) } : null
  const block = kind === 'Agent'
    ? <ContentBlock block={{ type: 'tool_use', name, input, id: 'call' }} allMessages={messages} isStreaming={result === undefined} />
    : <ChatToolBlock toolName={name} input={input} result={result} isCompleted={result !== undefined} />
  return renderToStaticMarkup(<Provider store={store}><AgentViewContext.Provider value={owner}>{block}</AgentViewContext.Provider></Provider>)
}

for (const kind of ['Agent', 'Chat'] as const) {
  describe(kind + ' 工具记录', () => {
    test('未返回和空白结果只显示状态，有结果才提供展开按钮', () => {
      for (const result of [undefined, '', '  \n']) {
        const html = renderTool(kind, result)
        expect(html).not.toContain('<button')
        expect(html).not.toContain('aria-expanded')
      }
      expect(renderTool(kind, 'ok')).toContain('aria-expanded="false"')
    })
  })
}

test('Agent 文件预览与展开相互独立，空文件可单独预览，读取失败只允许查看错误', () => {
  const html = renderTool('Agent', '内容', 'Read')
  expect(html).toMatch(/aria-expanded="false".*<\/button><button [^>]*title="预览文件"/s)
  expect(renderTool('Agent', '', 'Read').match(/<button /g)).toHaveLength(1)
  expect(renderTool('Agent', '无权限', 'Read', true, true)).not.toContain('预览文件')
})

test('普通 Chat 和无归属的工具记录不能把文件预览发送到后台 Agent', () => {
  for (const kind of ['Agent', 'Chat'] as const) {
    const html = renderTool(kind, '内容', 'Read', false)
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('预览文件')
    expect(renderTool(kind, '', 'Read', false)).not.toContain('<button')
  }
})
