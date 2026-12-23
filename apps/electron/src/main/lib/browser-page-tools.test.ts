import { EventEmitter } from 'node:events'
import { describe, expect, test } from 'bun:test'
import { captureBrowserPage, findBrowserPageText, resolveBrowserPageZoom } from './browser-page-tools'

class FindFixture extends EventEmitter {
  readonly calls: Array<{ text: string; options: Electron.FindInPageOptions }> = []
  readonly stops: Array<'clearSelection' | 'keepSelection' | 'activateSelection'> = []
  destroyed = false

  findInPage(text: string, options: Electron.FindInPageOptions): number {
    return this.calls.push({ text, options })
  }

  stopFindInPage(action: 'clearSelection' | 'keepSelection' | 'activateSelection'): void {
    this.stops.push(action)
  }

  isDestroyed(): boolean {
    return this.destroyed
  }

  report(requestId: number, matches: number, activeMatchOrdinal: number, finalUpdate = true): void {
    this.emit('found-in-page', {}, { requestId, matches, activeMatchOrdinal, finalUpdate })
  }
}

describe('浏览器页内查找', () => {
  test('Given 网页有多个匹配 When 首次查找并向前后移动 Then 使用 Chromium 的请求方向和最终计数', async () => {
    const browser = new FindFixture()
    const first = findBrowserPageText(browser, '价格', 'start')
    browser.report(1, 2, 0, false)
    browser.report(1, 3, 1)
    expect(await first).toEqual({ matches: 3, activeMatchOrdinal: 1 })

    const next = findBrowserPageText(browser, '价格', 'next')
    browser.report(2, 3, 2)
    expect(await next).toEqual({ matches: 3, activeMatchOrdinal: 2 })

    const previous = findBrowserPageText(browser, '价格', 'previous')
    browser.report(3, 3, 1)
    expect(await previous).toEqual({ matches: 3, activeMatchOrdinal: 1 })
    expect(browser.calls.map(call => call.options)).toEqual([
      { forward: true, findNext: true },
      { forward: true, findNext: false },
      { forward: false, findNext: false },
    ])
    expect(browser.listenerCount('found-in-page')).toBe(0)
  })

  test('Given 快速改关键词并切换结果 When 旧请求晚到 Then 忽略旧结果并能清除高亮', async () => {
    const browser = new FindFixture()
    const replaced = findBrowserPageText(browser, '价', 'start')
    const active = findBrowserPageText(browser, '价格', 'start')
    expect(await replaced).toBeNull()
    browser.report(1, 4, 1)
    browser.report(2, 2, 1)
    expect(await active).toEqual({ matches: 2, activeMatchOrdinal: 1 })

    const pending = findBrowserPageText(browser, '价格', 'next')
    expect(await findBrowserPageText(browser, '', 'start')).toBeNull()
    expect(await pending).toBeNull()
    expect(browser.stops).toEqual(['clearSelection'])
    expect(browser.listenerCount('found-in-page')).toBe(0)
  })

  test('Given 查找时关闭网页 Then 取消原生等待', async () => {
    const browser = new FindFixture()
    const pending = findBrowserPageText(browser, '价格', 'start')
    browser.destroyed = true
    browser.emit('destroyed')
    expect(await pending).toBeNull()
    expect(browser.listenerCount('found-in-page')).toBe(0)
  })
})

describe('浏览器网页缩放', () => {
  test('Given 默认或非标准百分比 When 放大、缩小和复位 Then 使用邻近预设档', () => {
    expect(resolveBrowserPageZoom(100, 'in')).toBe(110)
    expect(resolveBrowserPageZoom(104, 'out')).toBe(100)
    expect(resolveBrowserPageZoom(104, 'in')).toBe(110)
    expect(resolveBrowserPageZoom(150, 'reset')).toBe(100)
  })

  test('Given 已在边界 When 继续调整 Then 保留支持的范围', () => {
    expect(resolveBrowserPageZoom(50, 'out')).toBe(50)
    expect(resolveBrowserPageZoom(200, 'in')).toBe(200)
  })
})

describe('浏览器网页截图', () => {
  test('Given 原生视图正在提交首帧 When 截图遇到画面未就绪或空图 Then 使用同一网页的视口截图', async () => {
    const expected = { isEmpty: () => false }
    const image = await captureBrowserPage(async () => { throw new Error('Current display surface not available for capture') }, async () => expected)
    expect(image).toBe(expected)
    expect(await captureBrowserPage(async () => ({ isEmpty: () => true }), async () => expected)).toBe(expected)
  })

  test('Given 截图前网页已切换 When 调用截图 Then 返回切换错误并跳过备用路径', async () => {
    let fallbackCalled = false
    const result = captureBrowserPage(async () => {
      throw new Error('截图期间网页已变化，请重试。')
    }, async () => {
      fallbackCalled = true
      return { isEmpty: () => false }
    })
    await expect(result).rejects.toThrow('截图期间网页已变化')
    expect(fallbackCalled).toBe(false)
  })

  test('Given 原生视图已渲染 When 截图成功 Then 直接使用结果', async () => {
    const image = { isEmpty: () => false }
    expect(await captureBrowserPage(async () => image, async () => { throw new Error('已有可用截图') })).toBe(image)
  })
})
