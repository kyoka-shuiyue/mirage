import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { BrowserViewState } from '@proma/shared'
import { TooltipProvider } from '@/components/ui/tooltip'
import { BrowserToolbar } from './BrowserToolbar'

const page = {
  tabId: 'page',
  title: '网页',
  url: 'https://example.org/about',
  loading: false,
  openedByAgent: false,
  openedByPopup: false,
}
const state: BrowserViewState = {
  sessionId: 'workspace-session', activeTabId: page.tabId, agentTabId: null, executionSource: 'user',
  tabs: [page], title: page.title, url: page.url, loading: false, visible: true, canGoBack: true,
  canGoForward: false, activity: null, trace: [],
}

function render(options: { disabled?: boolean; zoomPercent?: number } = {}): string {
  return renderToStaticMarkup(
    <TooltipProvider>
      <BrowserToolbar sessionId={state.sessionId} tabId={page.tabId} state={{ ...state, tabs: [{ ...page, zoomPercent: options.zoomPercent }] }} disabled={options.disabled ?? false} />
    </TooltipProvider>,
  )
}

describe('右栏浏览器工具栏', () => {
  test('Given 当前浏览器页面 When 初次显示工具栏 Then 地址和默认浏览器可用，低频工具默认收起', () => {
    const result = render({ zoomPercent: 125 })
    for (const label of ['网页导航', '浏览器地址', '通过默认浏览器打开', '网页工具']) {
      expect(result).toContain(`aria-label="${label}"`)
    }
    for (const label of ['刷新网页', '页内查找', '复制网页地址', '复制网页截图', '页面缩放']) {
      expect(result).not.toContain(`aria-label="${label}"`)
    }
    expect(result).toContain(page.url)
  })

  test('Given 浏览器需要先确认 When 显示工具栏 Then 新操作和默认浏览器按钮处于禁用状态', () => {
    const result = render({ disabled: true })
    for (const label of ['网页工具', '通过默认浏览器打开']) {
      const button = result.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0]
      expect(button).toContain('disabled=""')
    }
  })

  test('Given 同一会话的两张网页同时显示 When 渲染非活动网页 Then 地址输入和历史操作取本栏标签', () => {
    const peer = { ...page, tabId: 'peer', url: 'https://example.org/peer', visible: true, canGoBack: false, canGoForward: true }
    const result = renderToStaticMarkup(
      <TooltipProvider>
        <BrowserToolbar sessionId={state.sessionId} tabId={peer.tabId} state={{ ...state, tabs: [page, peer] }} disabled={false} />
      </TooltipProvider>,
    )
    expect(result).toContain(peer.url)
    expect(result.match(/<input[^>]*aria-label="浏览器地址"[^>]*>/)?.[0]).not.toContain('disabled=""')
    expect(result.match(/<button[^>]*aria-label="后退"[^>]*>/)?.[0]).toContain('disabled=""')
    expect(result.match(/<button[^>]*aria-label="前进"[^>]*>/)?.[0]).not.toContain('disabled=""')
  })
})
