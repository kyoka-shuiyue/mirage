import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'bun:test'
import type { AgentInputReceipt, AgentToolFeedback } from '@proma/shared'
import { AgentRuntimeFeedbackBar } from './AgentRuntimeFeedbackBar'

function renderFeedback(
  receipts: AgentInputReceipt[] = [],
  tools: AgentToolFeedback[] = [],
  isStopping = false,
): string {
  const inputs = Object.fromEntries(receipts.map((receipt) => [receipt.messageId, receipt]))
  const toolMap = Object.fromEntries(tools.map((tool) => [tool.toolUseId, tool]))
  return renderToStaticMarkup(React.createElement(AgentRuntimeFeedbackBar, {
    feedback: { inputs, tools: toolMap },
    isStopping,
  }))
}

describe('AgentRuntimeFeedbackBar', () => {
  test('Given stopping When rendering Then the stop message takes priority', () => {
    const markup = renderFeedback(
      [{ messageId: 'm1', status: 'queued', timestamp: 1 }],
      [{ toolUseId: 't1', toolName: 'Read', phase: 'running', elapsedSeconds: 4 }],
      true,
    )

    expect(markup).toContain('role="status"')
    expect(markup).toContain('aria-live="polite"')
    expect(markup).toContain('正在停止，等待当前操作结束')
    expect(markup).not.toContain('正在使用 Read')
    expect(markup).not.toContain('已收到补充指令')
  })

  test('Given a running tool and queued input When rendering Then both are visible with real elapsed seconds', () => {
    const markup = renderFeedback(
      [{ messageId: 'm1', status: 'queued', timestamp: 1 }],
      [{ toolUseId: 't1', toolName: 'Read', phase: 'running', elapsedSeconds: 7.4 }],
    )

    expect(markup).toContain('正在使用 Read')
    expect(markup).toContain('7.4 秒')
    expect(markup).toContain('aria-hidden="true" class="shrink-0 tabular-nums')
    expect(markup).toContain('已收到补充指令，等待采用')
  })

  test('Given each latest receipt When rendering Then the copy describes receipt handling without claiming completion', () => {
    expect(renderFeedback([{ messageId: 'm1', status: 'consumed', timestamp: 1 }]))
      .toContain('补充指令已加入本轮上下文')
    expect(renderFeedback([{ messageId: 'm1', status: 'handled', timestamp: 1 }]))
      .toContain('补充指令已由输入处理器处理')
    expect(renderFeedback([{ messageId: 'm1', status: 'cancelled', timestamp: 1 }]))
      .toContain('该补充指令未在本轮采用')
    expect(renderFeedback([{ messageId: 'm1', status: 'handled', timestamp: 1 }]))
      .not.toContain('已按补充指令完成')
  })

  test('Given no running tool or receipt When rendering Then the bar is absent', () => {
    expect(renderFeedback()).toBe('')
  })
})
