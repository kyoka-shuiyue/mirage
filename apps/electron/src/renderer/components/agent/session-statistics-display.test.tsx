import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createStore, Provider } from 'jotai'
import type { SDKAssistantMessage, SDKMessage, SDKUserMessage } from '@proma/shared'
import { agentStreamingStatesAtom } from '@/atoms/agent-atoms'
import { ContextUsageBadge } from './ContextUsageBadge'
import { SessionStatisticsBar } from './SessionStatisticsBar'
import { SessionUsagePanel } from './SessionUsagePanel'

const userMessage: SDKUserMessage = {
  type: 'user',
  uuid: 'user-1',
  parent_tool_use_id: null,
  message: { content: [{ type: 'text', text: '继续处理' }] },
}

const assistantMessage: SDKAssistantMessage = {
  type: 'assistant',
  uuid: 'assistant-1',
  parent_tool_use_id: null,
  _generationDurationMs: 1000,
  message: {
    content: [{ type: 'text', text: '已完成' }],
    usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 850 },
  },
}

function renderWithStore(element: React.ReactElement, store = createStore()): string {
  return renderToStaticMarkup(<Provider store={store}>{element}</Provider>)
}

function renderStatistics(messages: SDKMessage[], store = createStore()): string {
  return renderWithStore(
    <SessionStatisticsBar
      sessionId="display-test"
      messages={messages}
      isProcessing={false}
      onCompact={() => undefined}
    />,
    store,
  )
}

function renderContextBadge(sessionId: string, store: ReturnType<typeof createStore>, variant: 'status' | 'toolbar' = 'status'): string {
  return renderWithStore(
    <ContextUsageBadge
      sessionId={sessionId}
      variant={variant}
      isProcessing={false}
      onCompact={() => undefined}
    />,
    store,
  )
}

describe('会话底栏统计展示', () => {
  test('给定完全没有真实用量的会话，底栏没有占位文字且空 grid 不保留垂直空间', () => {
    const markup = renderStatistics([])

    expect(markup).toContain('data-session-statistics')
    expect(markup).not.toContain('data-session-statistics-item')
    expect(markup).not.toContain('tok')
    expect(markup).not.toContain('上下文')
    expect(markup).not.toContain('—')
    expect(markup).toContain('empty:pt-0')
  })

  test('给定只有用户输入的历史，只显示正数轮次，不补 0 步或测速占位', () => {
    const markup = renderStatistics([userMessage])

    expect(markup).toContain('1 轮')
    expect(markup).not.toContain('>0 步<')
    expect(markup).not.toContain('tok/s')
    expect(markup).not.toContain('—')
  })

  test('给定只有主 Agent 响应且没有测速或 token 用量，只显示正数步骤', () => {
    const responseWithoutUsage: SDKAssistantMessage = {
      ...assistantMessage,
      _generationDurationMs: undefined,
      message: { content: [{ type: 'text', text: '已完成' }] },
    }
    const markup = renderStatistics([responseWithoutUsage])

    expect(markup).toContain('1 步')
    expect(markup).not.toContain('>0 轮<')
    expect(markup).not.toContain('tok/s')
    expect(markup).not.toContain('data-token-summary')
  })

  test('给定真实消息用量，展示总量、正缓存命中率和测速，摘要不生成弹出按钮', () => {
    const markup = renderStatistics([userMessage, assistantMessage])

    expect(markup).toContain('data-session-statistics-item="metrics"')
    expect(markup).toContain('data-token-summary')
    expect(markup).toContain('1.0k tok')
    expect(markup).toContain('缓存命中 89%')
    expect(markup).toContain('平均 50 tok/s')
    expect(markup).not.toContain('aria-haspopup')
    expect(markup).not.toContain('<button')
  })

  test('给定只有输出 token，用量摘要出现但不推导缓存命中率', () => {
    const markup = renderWithStore(
      <SessionUsagePanel
        sessionId="output-only"
        variant="status"
        transcriptUsage={{ input: 0, output: 40, cacheRead: 0, cacheWrite: 0 }}
      />,
    )

    expect(markup).toContain('40 tok')
    expect(markup).not.toContain('缓存命中')
    expect(markup).not.toContain('<button')
  })

  test('给定空 status 摘要，用量组件返回空内容', () => {
    const markup = renderWithStore(
      <SessionUsagePanel
        sessionId="empty-summary"
        variant="status"
        transcriptUsage={{ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }}
      />,
    )

    expect(markup).toBe('')
  })
})

describe('上下文占用底栏状态', () => {
  test('给定无上下文数据或舍入为 0% 的占用，status 不渲染占位', () => {
    const emptyStore = createStore()
    emptyStore.set(agentStreamingStatesAtom, new Map([['empty-context', { running: false }]]))
    expect(renderContextBadge('empty-context', emptyStore)).toBe('')

    const roundedZeroStore = createStore()
    roundedZeroStore.set(agentStreamingStatesAtom, new Map([['tiny-context', {
      running: false,
      inputTokens: 10,
      contextWindow: 100_000,
    }]]))
    expect(renderContextBadge('tiny-context', roundedZeroStore)).toBe('')
  })

  test('给定可计算的正占用，只显示真实百分比', () => {
    const store = createStore()
    store.set(agentStreamingStatesAtom, new Map([['used-context', {
      running: false,
      inputTokens: 10_000,
      contextWindow: 100_000,
    }]]))

    const markup = renderContextBadge('used-context', store)
    expect(markup).toContain('data-session-statistics-item="context"')
    expect(markup).toContain('上下文 10%')
    expect(markup).not.toContain('—')
  })

  test('给定压缩中但仍有效的占用，status 保留数据；toolbar 继续显示原压缩 spinner', () => {
    const statusStore = createStore()
    statusStore.set(agentStreamingStatesAtom, new Map([['compacting-status', {
      running: true,
      inputTokens: 10_000,
      contextWindow: 100_000,
      isCompacting: true,
    }]]))
    const statusMarkup = renderContextBadge('compacting-status', statusStore, 'status')
    expect(statusMarkup).toContain('上下文 10%')
    expect(statusMarkup).not.toContain('animate-spin')

    const toolbarStore = createStore()
    toolbarStore.set(agentStreamingStatesAtom, new Map([['compacting-toolbar', {
      running: true,
      inputTokens: 10_000,
      contextWindow: 100_000,
      isCompacting: true,
    }]]))
    const toolbarMarkup = renderContextBadge('compacting-toolbar', toolbarStore, 'toolbar')
    expect(toolbarMarkup).toContain('animate-spin')
  })

  test('给定无数据的 toolbar，继续保持原来的不显示行为', () => {
    const store = createStore()
    store.set(agentStreamingStatesAtom, new Map([['empty-toolbar', { running: false }]]))
    expect(renderContextBadge('empty-toolbar', store, 'toolbar')).toBe('')
  })
})
