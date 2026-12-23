import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createStore, Provider } from 'jotai'
import type { SDKAssistantMessage } from '@proma/shared'
import { agentSDKMessagesCacheAtom, liveMessagesMapAtom } from '@/atoms/agent-atoms'
import { SessionUsagePanel } from './SessionUsagePanel'

test('Given 底部摘要有真实输入和缓存用量 When 渲染 Then 显示粗略总量及缓存命中且没有详情触发器', () => {
  const markup = renderToStaticMarkup(<SessionUsagePanel sessionId="summary" variant="status" transcriptUsage={{ input: 35000, output: 2848, cacheRead: 100000, cacheWrite: 0 }} />)
  expect(markup).toContain('138k')
  expect(markup).toContain('缓存命中 74%')
  expect(markup).not.toContain('<button')
  expect(markup).not.toContain('aria-haspopup')
})

test('Given 空会话 When 渲染底部 Then 完全不显示摘要', () => {
  const markup = renderToStaticMarkup(<SessionUsagePanel sessionId="empty" variant="status" />)
  expect(markup).toBe('')
})

test('Given 落盘统计尚未刷新且消息重叠 When 渲染顶部 Then 合并消息统计且不重复累计', () => {
  const store = createStore()
  const message: SDKAssistantMessage = { type: 'assistant', uuid: 'same', parent_tool_use_id: null, message: { content: [], usage: { input_tokens: 35000, output_tokens: 2848, cache_read_input_tokens: 100000 } } }
  store.set(agentSDKMessagesCacheAtom, new Map([['current', [message]]]))
  store.set(liveMessagesMapAtom, new Map([['current', [message]]]))
  const markup = renderToStaticMarkup(<Provider store={store}><SessionUsagePanel sessionId="current" /></Provider>)
  expect(markup).toContain('138k')
  expect(markup).toContain('<button')
  expect(markup).not.toContain('暂无用量')
  const other = renderToStaticMarkup(<Provider store={store}><SessionUsagePanel sessionId="other" /></Provider>)
  expect(other).toContain('暂无用量')
})

test('当前会话暂无用量时，标题栏仍显示可悬停的 token 入口', () => {
  const markup = renderToStaticMarkup(<SessionUsagePanel sessionId="no-usage" />)
  expect(markup).toContain('本会话 token 用量')
  expect(markup).toContain('暂无用量')
  expect(markup).not.toContain('点击查看')
})

test('Given 普通或壁纸主题 When 渲染 token 入口 Then 保持透明按钮', () => {
  const markup = renderToStaticMarkup(<SessionUsagePanel sessionId="no-usage" />)
  expect(markup).toContain('proma-token-usage-trigger')
  expect(markup).not.toContain('proma-surface-solid')
  expect(markup).not.toContain('bg-background/90')
  expect(markup).toContain('bg-transparent')
  const css = readFileSync(new URL('../../styles/globals.css', import.meta.url), 'utf8')
  expect(css).toContain('html.proma-wallpaper-active .proma-token-usage-trigger')
  const wallpaperRule = css.match(/html\.proma-wallpaper-active \.proma-token-usage-trigger\s*\{([^}]+)\}/)?.[1]
  expect(wallpaperRule).toContain('background-color: transparent')
})
