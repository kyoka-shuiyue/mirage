import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { PageEvidence } from './pi-page-evidence'

const cwd = resolve('示例项目')
const url = 'http://127.0.0.1:4567/103da229-4e81-4fb5-8bfa-4b885b809a51/index.html'
const otherUrl = url.replace('103da229', 'dae58703')
const outside = 'https://localhost.example.org/index.html'

function file(path: string): string {
  const absolute = resolve(cwd, path)
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute
}

// BrowserViewState 的扁平字段对应用户查看的网页，Agent 可在另一个标签工作。
function state(address = url, id = 'work') {
  return {
    activeTabId: 'display', agentTabId: id, url: outside,
    tabs: [{ tabId: 'display', url: outside }, { tabId: id, url: address }],
  }
}

function preview(pages: PageEvidence, path = 'index.html', address = url, id = 'work'): void {
  pages.record({ toolName: 'BrowserPreviewOpen', details: state(address, id) }, { path })
}

function screenshot(pages: PageEvidence, address = url, args: Record<string, unknown> = {}): void {
  pages.record({ toolName: 'BrowserScreenshot', details: { url: address, mimeType: 'image/png', bytes: 1234 } }, args)
}

function observe(pages: PageEvidence, address = url, tabId = 'work'): void {
  pages.record({
    toolName: 'BrowserObserve',
    details: { tabId, url: address, generation: 4, elements: [{ ref: 'e1', role: 'button', name: '选择' }] },
  }, {})
}

describe('Ultra 按写入版本核对本地页面', () => {
  test('两个目录下的同名文件各自验收，预览、外站和另一页的重复截图均不能抵消缺口', () => {
    const pages = new PageEvidence(cwd)
    pages.write(file('draft/index.html'))
    pages.write(file('out/index.html'))
    const both = pages.gap()
    preview(pages, './draft')
    preview(pages, './out/index.html', otherUrl, 'out')
    screenshot(pages, outside)
    screenshot(pages, 'about:blank')
    pages.record({ toolName: 'BrowserScreenshot' }, {})
    expect(pages.gap()).toEqual(both)
    screenshot(pages, otherUrl + '?test=1#graph')
    const remaining = pages.gap()
    expect(remaining?.key).not.toEqual(both?.key)
    expect(remaining?.message).toContain('页面')
    observe(pages, otherUrl, 'out')
    expect(pages.gap()).toEqual(remaining)
    screenshot(pages, url, { tabId: 'work' })
    expect(pages.hasPending()).toBe(false)
  })

  test('即使只有一份成品，打开旧草稿或未知授权地址都不算看过这份成品', () => {
    const pages = new PageEvidence(cwd)
    pages.write(file('out/index.html'))
    preview(pages, 'draft/index.html')
    observe(pages)
    screenshot(pages, otherUrl)
    expect(pages.hasPending()).toBe(true)
    preview(pages, 'out', otherUrl, 'new')
    observe(pages, otherUrl, 'new')
    expect(pages.gap()).toBeUndefined()
  })

  test('旧标签复用同一预览不会加载改写后的内容。重新导航并查看后才消除提醒', () => {
    const pages = new PageEvidence(cwd)
    preview(pages)
    pages.write(file('index.html'))
    observe(pages)
    preview(pages)
    screenshot(pages)
    expect(pages.hasPending()).toBe(true)
    pages.record({ toolName: 'BrowserNavigate', details: state() }, { url })
    expect(pages.hasPending()).toBe(true)
    observe(pages)
    expect(pages.gap()).toBeUndefined()
    pages.write(file('index.html'))
    screenshot(pages)
    expect(pages.hasPending()).toBe(true)
    preview(pages, '.', url, 'new')
    screenshot(pages)
    expect(pages.hasPending()).toBe(false)
  })

  test('本地开发服务按项目相对路径识别目录、中文文件名及端口，不接受外站或其他路径', () => {
    const pages = new PageEvidence(cwd)
    pages.write(file('index.html'))
    pages.write(file('out/图 表.htm'))
    const before = pages.gap()
    for (const invalid of [outside, 'http://localhost:5173/draft/index.html', 'http://[::1]/%ZZ', 'file:///index.html']) {
      screenshot(pages, invalid)
    }
    expect(pages.gap()).toEqual(before)
    screenshot(pages, 'http://localhost:5173/')
    expect(pages.hasPending()).toBe(true)
    observe(pages, 'http://[::1]:4173/out/' + encodeURIComponent('图 表.htm'))
    expect(pages.hasPending()).toBe(false)
  })

  test('开发服务的默认标签从观察结果识别，后续无标签字段的截图仍属于该旧标签', () => {
    const pages = new PageEvidence(cwd)
    const address = 'http://localhost:5173/'
    observe(pages, address)
    pages.write(file('index.html'))
    screenshot(pages, address)
    expect(pages.hasPending()).toBe(true)
    pages.record({ toolName: 'BrowserNavigate', details: state(address) }, { url: address })
    screenshot(pages, address)
    expect(pages.hasPending()).toBe(false)
  })

  test('样式和 SVG 共用一次页面核对，后续只改样式时仍需看到新版', () => {
    const pages = new PageEvidence(cwd)
    for (const path of ['index.html', 'assets/site.css', 'assets/mark.svg']) pages.write(file(path))
    preview(pages)
    screenshot(pages)
    expect(pages.hasPending()).toBe(false)
    pages.write(file('assets/theme.scss'))
    screenshot(pages)
    expect(pages.hasPending()).toBe(true)
    pages.record({ toolName: 'BrowserNavigate', details: state() }, { url })
    screenshot(pages)
    expect(pages.hasPending()).toBe(false)
    pages.reset()
    pages.write(file('app.less'))
    screenshot(pages, outside)
    expect(pages.hasPending()).toBe(true)
    screenshot(pages, 'http://localhost:4173/')
    expect(pages.hasPending()).toBe(false)
  })

  test('仅旧版未绑定的单页可以接受无地址截图，重置后不继承上轮工具信息', () => {
    const pages = new PageEvidence(cwd)
    pages.write(file('index.html'))
    pages.write(file('other.html'))
    pages.record({ toolName: 'BrowserScreenshot' }, {})
    expect(pages.hasPending()).toBe(true)
    preview(pages)
    pages.reset()
    expect(pages.gap()).toBeUndefined()
    pages.write(file('out/index.html'))
    pages.record({ toolName: 'BrowserScreenshot', isError: true }, {})
    expect(pages.hasPending()).toBe(true)
    pages.record({ toolName: 'BrowserScreenshot' }, {})
    expect(pages.hasPending()).toBe(false)
  })
})

describe('Ultra 区分页面操作和操作结果', () => {
  test('仅等到地址、空结构和空提取都不能代替查看页面内容', () => {
    const pages = new PageEvidence(cwd)
    pages.write(file('index.html'))
    preview(pages)
    const target = { tabId: 'work', url }
    pages.record({ toolName: 'BrowserWaitFor', details: { ...target, matched: true } }, { kind: 'url' })
    pages.record({ toolName: 'BrowserObserve', details: { ...target, elements: [] } }, {})
    pages.record({ toolName: 'BrowserExtract', details: { ...target, result: { ok: true, text: '' } } }, {})
    expect(pages.hasPending()).toBe(true)
    screenshot(pages)
    expect(pages.gap()).toBeUndefined()
  })

  test('提取失败、DOM 失败、等待未命中与空截图都不能作为成功检查，提示不带任何外部文本', () => {
    const pages = new PageEvidence(cwd)
    pages.write(file('不要泄露/index.html'))
    preview(pages, '不要泄露', url, '不要泄露')
    const target = { tabId: '不要泄露', url: url + '?key=不要泄露' }
    const details = { ...target, result: { ok: false, error: '不要泄露' } }
    pages.record({ toolName: 'BrowserExtract', details }, {})
    expect(pages.gap()?.message).toContain('预期结果')
    pages.record({ toolName: 'BrowserDomAction', details }, { action: 'inspect', selector: '不要泄露' })
    pages.record({ toolName: 'BrowserWaitFor', details: { ...target, matched: false } }, {})
    const failure = pages.gap()
    pages.record({ toolName: 'BrowserScreenshot', details: { ...target, bytes: 0 } }, {})
    pages.record({ toolName: 'BrowserObserve', details, isError: true }, {})
    expect(pages.gap()).toEqual(failure)
    expect(failure?.message).toContain('页面')
    expect(failure?.message).not.toMatch(/不要泄露|103da229|127\.0|http|index\.html/)
    pages.record({ toolName: 'BrowserExtract', details: { ...target, result: { ok: true, text: '已完成' } } }, {})
    expect(pages.gap()).toBeUndefined()
  })

  test('看过页面不必强行点击，实际点击后只读确认同标签结果，别的标签不能抵消', () => {
    const pages = new PageEvidence(cwd)
    pages.write(file('index.html'))
    preview(pages)
    observe(pages)
    expect(pages.hasPending()).toBe(false)
    pages.record({ toolName: 'BrowserClick', details: state() }, { ref: 'e1' })
    const gap = pages.gap()
    expect(gap?.message).toContain('不重复')
    observe(pages, url, 'another')
    expect(pages.gap()).toEqual(gap)
    pages.record({ toolName: 'BrowserWaitFor', details: { tabId: 'work', url, matched: true } }, { kind: 'text' })
    expect(pages.gap()).toBeUndefined()
  })

  test('BrowserAct 自带等待时只认确实命中的条件，空等待和超时仍需看结果', () => {
    const pages = new PageEvidence(cwd)
    pages.write(file('index.html'))
    preview(pages)
    const act = (matched?: boolean) => pages.record({
      toolName: 'BrowserAct', details: { state: state(), wait: matched == null ? null : { matched, tabId: 'work', url } },
    }, { ref: 'e1' })
    act()
    expect(pages.gap()?.message).toContain('操作后')
    act(false)
    expect(pages.gap()?.message).toContain('预期结果')
    act(true)
    expect(pages.gap()).toBeUndefined()
  })
})
