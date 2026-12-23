import { describe, expect, test } from 'bun:test'
import type { BrowserElementPickChange, BrowserReviewAnchor, BrowserReviewViewport } from '@proma/shared'
import { BrowserElementPicker } from './browser-element-picker'
import { browserReviewPageKey, captureBrowserReview, projectReviewRegion, revealBrowserReview } from './browser-review'

const target = { sessionId: 'one', tabId: 'tab' }
const viewport: BrowserReviewViewport = { width: 800, height: 500, scrollX: 0, scrollY: 900, pageWidth: 800, pageHeight: 2500 }
const url = 'http://127.0.0.1:8040/grant-secret/demo.html?account=private-query#route'
const page = '本地预览 · demo.html'
const pageKey = browserReviewPageKey(target, url)
const rect = { x: 50, y: 1000, width: 100, height: 50 }
const anchor: BrowserReviewAnchor = { pageKey, rect, viewport }

class FrameFixture {
  constructor(private readonly width = 4096) {}
  getSize() { return { width: this.width, height: this.width / 2 } }
  resize({ width }: { width: number }) { return new FrameFixture(width) }
  toPNG() {
    const buffer = Buffer.alloc(24)
    buffer.writeUInt32BE(this.width, 16)
    buffer.writeUInt32BE(this.width / 2, 20)
    return buffer
  }
}

function fixture(options: { sensitive?: boolean; after?: BrowserReviewViewport; label?: string; pixelRatio?: number } = {}) {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  let measurements = 0
  const send = async (method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> => {
    calls.push({ method, params })
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'frame' } } }
    if (method === 'Page.createIsolatedWorld') return { executionContextId: 17 }
    if (method === 'DOM.describeNode') return { node: { nodeType: 1, localName: 'button', attributes: ['id', 'private-query', 'class', 'grant-secret primary', 'value', 'private-form'] } }
    if (method === 'DOM.resolveNode') return { object: { objectId: 'selected-node' } }
    if (method === 'Accessibility.getPartialAXTree') return { nodes: [{ backendDOMNodeId: 13, name: { value: options.label ?? '继续查看' } }] }
    if (method === 'Runtime.callFunctionOn') {
      if (!params?.returnByValue) return { result: { objectId: 'new-node', subtype: 'node' } }
      const current = measurements++ ? options.after ?? viewport : viewport
      return { result: { value: { viewport: current, rect, locator: '0.1.3', sensitive: options.sensitive, pixelRatio: options.pixelRatio } } }
    }
    return {}
  }
  const changes: BrowserElementPickChange[] = []
  const picker = new BrowserElementPicker(target, send, change => changes.push(change), () => undefined)
  async function select(requestId: string) {
    await picker.start(requestId, page, url)
    picker.handleMessage('Overlay.inspectNodeRequested', { backendNodeId: 13 })
    await Bun.sleep(0)
  }
  return { calls, send, changes, select }
}

describe('浏览器批注的归属与脱敏', () => {
  test('Given 同一个标签 When 刷新、换路由、换凭据或切到同名网页 Then 只有原页面匹配', () => {
    expect(browserReviewPageKey({ ...target }, url)).toBe(pageKey)
    expect(pageKey).toMatch(/^[0-9a-f]{64}$/)
    expect(browserReviewPageKey({ ...target, tabId: 'other' }, url)).not.toBe(pageKey)
    expect(browserReviewPageKey({ ...target, sessionId: 'other' }, url)).not.toBe(pageKey)
    for (const part of ['grant-secret', 'private-query', '#route']) {
      expect(browserReviewPageKey(target, url.replace(part, 'changed'))).not.toBe(pageKey)
    }
  })

  test('Given 同页逐次点选 When 读取隔离世界中的节点 Then 保留文档坐标与结构路径，不传表单、URL 参数或合成点击', async () => {
    const { select, changes, calls } = fixture()
    await select('a')
    await select('b')
    expect(changes.map(item => [item.requestId, item.status])).toEqual([['a', 'selected'], ['a', 'cancelled'], ['b', 'selected']])
    expect(changes.at(-1)).toEqual({
      ...target, requestId: 'b', status: 'selected',
      element: { page, selector: 'button.primary', label: '继续查看', anchor: { ...anchor, locator: '0.1.3' } },
    })
    expect(JSON.stringify(changes)).not.toMatch(/private-|grant-secret/)
    expect(calls.some(call => call.method.startsWith('Input.'))).toBe(false)
    expect(calls.filter(call => call.method === 'Runtime.releaseObject')).toHaveLength(2)
    expect(calls.find(call => call.method === 'DOM.resolveNode')?.params?.executionContextId).toBe(17)
  })

  test('Given 包含表单的元素或名称回显链接 When 生成定位信息 Then 不使用可能带值的名称', async () => {
    for (const options of [{ sensitive: true }, { label: '账户 private-query' }, { label: 'https://site.test/?x=y' }]) {
      const { select, changes, calls } = fixture(options)
      await select('safe')
      expect(changes[0]).toMatchObject({ status: 'selected', element: { anchor } })
      expect(JSON.stringify(changes)).not.toContain('"label"')
      if ('sensitive' in options) expect(calls.some(call => call.method === 'Accessibility.getPartialAXTree')).toBe(false)
    }
  })
})

describe('原生网页定位与抓取', () => {
  test('Given 已换页面或非法定位参数 When 请求跳转 Then 拒绝操作页面', async () => {
    const { send, calls } = fixture()
    for (const input of [
      { anchor: { ...anchor, pageKey: 'other-page' } },
      { anchor: { ...anchor, rect: { ...rect, x: Number.NaN } } },
      { anchor: { ...anchor, locator: 'evil()' } },
      { anchor, selector: 'button:has(input)' },
    ]) {
      expect(await revealBrowserReview({ ...target, ...input }, pageKey, send, 1)).toBe(false)
    }
    expect(calls).toHaveLength(0)
  })

  test('Given 已滚动并缩放的页面 When 恢复框选 Then 文档坐标跟随页面比例，高亮以滚动后的可见位置为准', async () => {
    const { send, calls } = fixture({ after: { ...viewport, scrollY: 800 } })
    expect(projectReviewRegion(anchor, { ...viewport, pageWidth: 400, pageHeight: 5000 })).toEqual({ x: 25, y: 2000, width: 50, height: 100 })
    expect(await revealBrowserReview({ ...target, anchor }, pageKey, send, 1.5)).toBe(true)
    expect(calls.at(-1)).toMatchObject({ method: 'Overlay.highlightRect', params: { x: 75, y: 300, width: 150, height: 75 } })
  })

  test('Given 200% 屏幕和 150% 网页缩放 When 高亮框选 Then 抵消原生 Overlay 多乘的设备缩放', async () => {
    const { send, calls } = fixture({ pixelRatio: 3 })
    expect(await revealBrowserReview({ ...target, anchor }, pageKey, send, 1.5)).toBe(true)
    expect(calls.at(-1)).toMatchObject({ method: 'Overlay.highlightRect', params: { x: 38, y: 75, width: 75, height: 38 } })
  })

  test('Given 点选名称含引号 When 重新定位 Then 只作调用参数，固定函数不含外部文本且释放节点句柄', async () => {
    const { send, calls } = fixture()
    const label = '特殊名称 " \n(1)'
    expect(await revealBrowserReview({ ...target, anchor, selector: 'button.primary', label }, pageKey, send, 1)).toBe(true)
    const params = calls.find(call => call.method === 'Runtime.callFunctionOn')?.params
    expect(params?.functionDeclaration).not.toContain('特殊名称')
    expect(params?.arguments).toEqual([{ value: 'button.primary' }, { value: null }, { value: label }])
    expect(calls.at(-1)).toEqual({ method: 'Runtime.releaseObject', params: { objectId: 'new-node' } })
  })

  test('Given 正在滚动 When 截图与页面位置不一致 Then 丢弃画面，不向 renderer 提供错位数据', async () => {
    const { send } = fixture({ after: { ...viewport, scrollY: 902 } })
    await expect(captureBrowserReview(target, page, pageKey, send, async () => new FrameFixture())).rejects.toThrow('截图时网页位置或大小已变化')
  })

  test('Given 超大画面 When 生成对照静帧 Then 限制图片边长且保留原始网页坐标与所有者', async () => {
    const { send } = fixture()
    const snapshot = await captureBrowserReview(target, page, pageKey, send, async () => new FrameFixture())
    expect(snapshot).toMatchObject({ ...target, page, pageKey, viewport, width: 2048, height: 1024 })
    expect(snapshot.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    expect(JSON.stringify(snapshot)).not.toMatch(/grant-secret|private-query/)
  })
})

