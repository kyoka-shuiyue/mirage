import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import type { BrowserWindow } from 'electron'
import { browserPreviewHttpServer } from './browser-preview-http'

type Input = Record<string, unknown>

class Page extends EventEmitter {
  url = ''
  zoom = 1.5
  inputs: Input[] = []
  afterInput?: (event: Input) => void
  duringCapture?: () => void
  async capturePage() {
    this.duringCapture?.()
    return {
      isEmpty: () => false, getSize: () => ({ width: 1, height: 1 }),
      toPNG: () => Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
    }
  }
  canvas = {
    checkVisibility: () => true, isConnected: true, closest: () => null,
    getBoundingClientRect: () => ({ left: -200, right: 600, top: 100, bottom: 500 }),
  }
  document = {
    hidden: false,
    querySelectorAll: () => [this.canvas],
    elementFromPoint: (_x: number, _y: number): object | null => this.canvas,
  }
  debugger = Object.assign(new EventEmitter(), {
    attach() {}, detach() {}, isAttached: () => true,
    sendCommand: async (method: string, params: Input = {}) => {
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } }
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 22 }
      if (method === 'Runtime.callFunctionOn') {
        // 执行受测模块自带的固定几何函数，不读取或运行 HTML 内的脚本。
        const args = (params.arguments as Input[] | undefined)?.map(arg => arg.value) ?? []
        const value: unknown = runInNewContext(`(${params.functionDeclaration}).apply(canvas, args)`, {
          document: this.document, canvas: this.canvas, args,
          innerWidth: 800, innerHeight: 480, visualViewport: { scale: 1 }, getComputedStyle: () => ({ opacity: '1' }),
        })
        if (params.objectId) return { result: { value } }
        return { result: value ? { subtype: 'node', objectId: 'canvas' } : { subtype: 'null' } }
      }
      if (method === 'Input.dispatchMouseEvent') {
        this.inputs.push(params)
        this.afterInput?.(params)
      }
      return {}
    },
  })
  navigationHistory = { canGoBack: () => false, canGoForward: () => false }
  async loadURL(url: string) { this.url = url; this.emit('did-navigate', {}, url, 200) }
  getURL() { return this.url }
  getZoomFactor() { return this.zoom }
  getTitle() { return '离线夹具' }
  isLoading() { return false }
  isLoadingMainFrame() { return false }
  isDestroyed() { return false }
  setWindowOpenHandler() {}
  close() {}
  stop() {}
}

let page: Page
mock.module('electron', () => ({
  BrowserWindow: class {}, nativeImage: {},
  app: { getVersion: () => '0' },
  session: { fromPartition: () => ({
    setPermissionRequestHandler() {}, setCertificateVerifyProc() {}, webRequest: { onBeforeRequest() {} },
    getUserAgent: () => 'test', setUserAgent() {}, on() {},
  }) },
  WebContentsView: class {
    webContents = page = new Page()
    visible = false
    setBounds() {}
    setVisible(value: boolean) { this.visible = value }
    getVisible() { return this.visible }
  },
}))
mock.module('./settings-service', () => ({ getSettings: () => ({ browserRiskDisclaimerVersion: 999 }) }))

const { BrowserController } = await import('./browser-controller')
const root = resolve(import.meta.dir, '../../renderer')
const sessionId = 'gesture'
const drag = { canvasDirection: 'right' } as const
const wheel = { canvasWheel: true, deltaY: -120 } as const
let controller: InstanceType<typeof BrowserController>
let tabId: string

beforeEach(async () => {
  controller = new BrowserController()
  controller.setOwnerWindow({
    isDestroyed: () => false, isVisible: () => true, isMinimized: () => false,
    contentView: { addChildView() {}, removeChildView() {} }, webContents: { send() {}, getZoomFactor: () => 1 },
  } as unknown as BrowserWindow)
  const result = await controller.previewOpen(sessionId, 'index.html', undefined, [root], root)
  tabId = result.agentTabId!
  controller.setLayout({ sessionId, tabId, revision: 1, visible: true, bounds: { x: 0, y: 0, width: 800, height: 480 } })
})
afterEach(async () => {
  await controller.close(sessionId)
  await browserPreviewHttpServer.close()
})

test('给定部分露出的画布，沿可见区域分步拖动，滚轮按缩放补偿，账本仅记录已分派', async () => {
  expect((await controller.canvasGesture(sessionId, drag)).status).toBe('dispatched')
  expect(page.inputs[1]).toMatchObject({ type: 'mousePressed', x: 210, y: 290 })
  expect(page.inputs.filter(event => event.buttons === 1)).toHaveLength(9)
  expect(page.inputs.at(-1)).toMatchObject({ type: 'mouseReleased', x: 390, y: 290 })
  expect(controller.listTabs(sessionId).activity).toMatchObject({ action: 'drag', status: 'dispatched' })
  const receipt = await controller.canvasGesture(sessionId, wheel)
  expect(receipt).toMatchObject({ tabId, status: 'dispatched', deltaY: -120 })
  expect(page.inputs.at(-1)).toMatchObject({ type: 'mouseWheel', x: 300, y: 290, deltaY: -180 })
  expect(controller.listTabs(sessionId).activity).toMatchObject({ action: 'scroll', status: 'dispatched' })
})

test('给定遮挡、隐藏、失联或多个相近画布，拒绝输入且失败不冒充操作成功', async () => {
  page.document.elementFromPoint = x => x === 300 ? null : page.canvas
  await expect(controller.canvasGesture(sessionId, drag)).rejects.toThrow('遮挡')
  page.document.elementFromPoint = () => page.canvas
  page.document.hidden = true
  await expect(controller.canvasGesture(sessionId, wheel)).rejects.toThrow('遮挡')
  page.document.hidden = false
  page.canvas.isConnected = false
  await expect(controller.canvasGesture(sessionId, wheel)).rejects.toThrow('遮挡')
  page.document.querySelectorAll = () => [page.canvas, { ...page.canvas }]
  await expect(controller.canvasGesture(sessionId, wheel)).rejects.toThrow('主画布')
  page.document.querySelectorAll = () => []
  await expect(controller.canvasGesture(sessionId, wheel)).rejects.toThrow('主画布')
  expect(page.inputs).toEqual([])
  expect(controller.listTabs(sessionId).activity?.status).toBe('failed')
})

test('给定会话授权收回、其他会话或隐藏标签，拒绝输入', async () => {
  await expect(controller.canvasGesture('other', wheel)).rejects.toThrow('会话不存在')
  controller.setAllowedRoots(sessionId, [resolve(root, 'assets')])
  await expect(controller.canvasGesture(sessionId, drag)).rejects.toThrow('无权')
  controller.setAllowedRoots(sessionId, [root])
  controller.minimize(sessionId)
  await expect(controller.canvasGesture(sessionId, wheel)).rejects.toThrow('可见')
  expect(page.inputs).toEqual([])
})

test('给定预览刚打开或手势中缩放改变，不使用未就绪或过期的落点', async () => {
  page.isLoadingMainFrame = () => true
  await expect(controller.canvasGesture(sessionId, drag)).rejects.toThrow('仍在加载')
  expect(page.inputs).toEqual([])
  page.isLoadingMainFrame = () => false
  page.afterInput = event => { if (event.type === 'mousePressed') page.zoom = 2 }
  await expect(controller.canvasGesture(sessionId, drag)).rejects.toThrow('已就绪')
  expect(page.inputs.map(item => item.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
  expect(page.inputs.at(-1)).toMatchObject({ x: -1, y: -1, buttons: 0 })
})

test('给定可见但已非当前工作标签，即使显式提供旧标签也不操作', async () => {
  const old = page
  await controller.createNewTab(sessionId)
  controller.selectTab(sessionId, tabId)
  await expect(controller.canvasGesture(sessionId, { ...drag, tabId })).rejects.toThrow('可见')
  await expect(controller.canvasGesture(sessionId, wheel)).rejects.toThrow('本地 HTML')
  expect(page.inputs).toEqual([])
  expect(old.inputs).toEqual([])
})

test('给定原地址被替换为同令牌其他文件或外部页面，旧预览身份不能跟随导航', async () => {
  const local = page.url
  await page.loadURL(new URL('other.html', local).href)
  await expect(controller.canvasGesture(sessionId, drag)).rejects.toThrow('本地 HTML')
  await page.loadURL('https://example.invalid/')
  await expect(controller.canvasGesture(sessionId, drag)).rejects.toThrow('本地 HTML')
  page.url = local
  await expect(controller.canvasGesture(sessionId, drag)).rejects.toThrow('本地 HTML')
  expect(page.inputs).toEqual([])
})

test('给定按下时停止，只有视口外松键可以继续，随后可重新操作', async () => {
  page.afterInput = event => { if (event.type === 'mousePressed') controller.cancelSession(sessionId) }
  await expect(controller.canvasGesture(sessionId, drag)).rejects.toThrow('停止')
  expect(page.inputs.map(item => item.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
  expect(page.inputs.at(-1)).toMatchObject({ x: -1, y: -1, buttons: 0 })
  expect(controller.listTabs(sessionId).activity?.status).toBe('unknown')
  await controller.canvasGesture(sessionId, wheel)
  expect(page.inputs.at(-1)?.type).toBe('mouseWheel')
})

test('给定手势中导航，后续移动和松键均不会跨到别的站点', async () => {
  page.afterInput = event => { if (event.type === 'mousePressed') void page.loadURL('https://example.invalid/') }
  await expect(controller.canvasGesture(sessionId, drag)).rejects.toThrow('页面已变化')
  expect(page.inputs.map(item => item.type)).toEqual(['mouseMoved', 'mousePressed'])
})

test('给定按下后同 URL 重新加载且已返回 200，旧手势的清理松键不能送到新文档', async () => {
  page.afterInput = event => { if (event.type === 'mousePressed') void page.loadURL(page.url) }
  await expect(controller.canvasGesture(sessionId, drag)).rejects.toThrow('页面已变化')
  expect(page.inputs.map(item => item.type)).toEqual(['mouseMoved', 'mousePressed'])
  expect(controller.listTabs(sessionId).activity?.status).toBe('unknown')
})

test('给定按下后收回目录授权或隐藏标签，不能再向该页分派输入', async () => {
  page.afterInput = event => { if (event.type === 'mousePressed') controller.setAllowedRoots(sessionId, []) }
  await expect(controller.canvasGesture(sessionId, drag)).rejects.toThrow('已授权')
  expect(page.inputs.map(item => item.type)).toEqual(['mouseMoved', 'mousePressed'])
  page.inputs.length = 0
  controller.setAllowedRoots(sessionId, [root])
  page.afterInput = event => { if (event.type === 'mousePressed') controller.minimize(sessionId) }
  await expect(controller.canvasGesture(sessionId, drag)).rejects.toThrow('可见')
  expect(page.inputs.map(item => item.type)).toEqual(['mouseMoved', 'mousePressed'])
})

test('给定松键已发出时操作被取消，不再次分派松键', async () => {
  const abort = new AbortController()
  page.afterInput = event => { if (event.type === 'mouseReleased') abort.abort() }
  await expect(controller.canvasGesture(sessionId, drag, abort.signal)).rejects.toThrow('停止')
  expect(page.inputs.filter(event => event.type === 'mouseReleased')).toHaveLength(1)
})

test('给定手势后重新观察和查找，截图代次仍一致，同地址重载后必须不同', async () => {
  const receipt = await controller.canvasGesture(sessionId, drag)
  expect(Number.isSafeInteger(receipt.documentGeneration)).toBe(true)
  await controller.observe(sessionId)
  await controller.find(sessionId, { role: 'canvas' })
  expect((await controller.screenshot(sessionId)).documentGeneration).toBe(receipt.documentGeneration)
  await page.loadURL(page.url)
  expect((await controller.screenshot(sessionId)).documentGeneration).toBeGreaterThan(receipt.documentGeneration)
})

test('给定截图采集中途同 URL 换页，丢弃图像，不记录截图已核实', async () => {
  page.duringCapture = () => { void page.loadURL(page.url) }
  await expect(controller.screenshot(sessionId)).rejects.toThrow('页面已变化')
  expect(controller.listTabs(sessionId).activity?.action).not.toBe('screenshot')
})
