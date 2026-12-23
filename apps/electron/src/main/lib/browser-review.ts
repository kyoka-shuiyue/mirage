import { createHmac, randomBytes } from 'node:crypto'
import type {
  BrowserPageToolInput, BrowserReviewAnchor, BrowserReviewRevealInput, BrowserReviewSnapshot,
  BrowserReviewViewport, BrowserViewBounds,
} from '@proma/shared'

type CdpCommand = (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>

interface ReviewImage {
  getSize(): { width: number; height: number }
  resize(options: { width: number; quality: 'best' }): ReviewImage
  toPNG(): Buffer
}
const processKey = randomBytes(32)
const maxPngBytes = 4 * 1024 * 1024
const maxEdge = 2048
const selectorPattern = /^[a-zA-Z_][\w-]{0,49}(?:#[a-zA-Z_][\w-]{0,59}|(?:\.[a-zA-Z_][\w-]{0,59}){0,2})$/
const locatorPattern = /^0(?:\.(?:\d{1,6}|s)){0,48}$/

/** 同一标签刷新可沿用批注。页面路由、授权预览、会话或标签变化时拒绝套用。 */
export function browserReviewPageKey(target: BrowserPageToolInput, url: string): string {
  return createHmac('sha256', processKey).update(JSON.stringify([target.sessionId, target.tabId, url])).digest('hex')
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 100_000_000
}

function isViewport(value: unknown): value is BrowserReviewViewport {
  const view = record(value)
  return !!view && finite(view.scrollX) && finite(view.scrollY) && finite(view.width) && view.width > 0 &&
    finite(view.height) && view.height > 0 && finite(view.pageWidth) && view.pageWidth > 0 && finite(view.pageHeight) && view.pageHeight > 0
}

function isRect(value: unknown): value is BrowserViewBounds {
  const rect = record(value)
  return !!rect && finite(rect.x) && finite(rect.y) && finite(rect.width) && rect.width > 0 && finite(rect.height) && rect.height > 0
}

// 下面两个函数仅在 Chromium 命名隔离世界中运行，保持自包含。只传固定函数，
// 页面数据通过 CDP arguments 传递，不拼接成脚本，不使用页面覆写的函数或更改 DOM。
async function measureReviewPage(this: Window | Element, settle: boolean, center?: { x: number; y: number }) {
  if (center) window.scrollTo({ left: center.x - innerWidth / 2, top: center.y - innerHeight / 2, behavior: 'instant' })
  if (settle) await new Promise<void>(resolve => {
    // 在等待下一帧时窗口也可能被遮住或最小化，不能无限等待 RAF。
    const timer = setTimeout(resolve, 250)
    requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve() }))
  })
  const root = document.scrollingElement ?? document.documentElement
  const viewport = {
    width: innerWidth, height: innerHeight, scrollX, scrollY,
    pageWidth: Math.max(root.scrollWidth, innerWidth), pageHeight: Math.max(root.scrollHeight, innerHeight),
  }
  if (!(this instanceof Element)) return { viewport, pixelRatio: window.devicePixelRatio }
  const box = this.getBoundingClientRect()
  const rect = { x: box.x + scrollX, y: box.y + scrollY, width: box.width, height: box.height }
  const form = 'input, textarea, select, [contenteditable], [role="textbox"], [role="searchbox"], [role="combobox"]'
  const sensitive = !!(this.closest(form) || this.querySelector(form))
  const path: string[] = []
  let node: Element | null = this
  while (node && node !== document.documentElement && path.length < 48) {
    const parent: ParentNode | null = node.parentNode
    if (!parent || !(parent instanceof Element || parent instanceof ShadowRoot)) break
    path.unshift(String(Array.prototype.indexOf.call(parent.children, node)))
    if (parent instanceof ShadowRoot) {
      path.unshift('s')
      node = parent.host
    } else node = parent
  }
  const locator = node === document.documentElement ? ['0', ...path].join('.') : undefined
  return { viewport, rect, locator, sensitive }
}

function findReviewElement(selector: string, locator?: string, label?: string): Element | null {
  let structural: Element | undefined = locator ? document.documentElement : undefined
  let root: Document | ShadowRoot = document
  for (const part of locator?.split('.').slice(1) ?? []) {
    if (!structural) break
    if (part === 's') {
      if (!structural.shadowRoot) return null
      root = structural.shadowRoot
    } else {
      const parent: Element | ShadowRoot = structural.shadowRoot === root ? root : structural
      structural = parent.children[Number(part)]
    }
  }
  const matches = root.querySelectorAll(selector)
  const visible = (node: Element) => node.getClientRects().length > 0
  const sameLabel = (node: Element): boolean => {
    if (!label || !(node instanceof HTMLElement)) return false
    return [node.getAttribute('aria-label'), node.innerText].some(text => text?.replace(/\s+/g, ' ').trim().slice(0, 110) === label)
  }
  let target = structural?.matches(selector) && visible(structural) ? structural : null
  // 同类按钮被插入或重排时，优先按点选时的可见名称识别。
  if (label && matches.length > 1 && (!target || !sameLabel(target))) {
    for (let i = 0; i < Math.min(matches.length, 200); i++) {
      const candidate = matches[i]
      if (candidate && visible(candidate) && sameLabel(candidate)) { target = candidate; break }
    }
  }
  if (!target && matches.length === 1 && matches[0] && visible(matches[0])) target = matches[0]
  if (!target) return null
  target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
  return target
}

async function isolatedContext(send: CdpCommand): Promise<number> {
  const { frameTree } = await send('Page.getFrameTree')
  const frameId = record(record(frameTree)?.frame)?.id
  if (typeof frameId !== 'string') throw new Error('网页尚未就绪。')
  const { executionContextId } = await send('Page.createIsolatedWorld', { frameId, worldName: 'mirage-browser-review' })
  if (typeof executionContextId !== 'number') throw new Error('无法定位网页。')
  return executionContextId
}

async function measure(send: CdpCommand, context: { executionContextId: number } | { objectId: string }, settle = false, center?: { x: number; y: number }) {
  const response = await send('Runtime.callFunctionOn', {
    ...context, functionDeclaration: measureReviewPage.toString(), arguments: [{ value: settle }, { value: center ?? null }],
    returnByValue: true, awaitPromise: true,
  })
  const info = record(record(response.result)?.value)
  if (!info || !isViewport(info.viewport)) throw new Error('无法读取网页可见区域。')
  return { viewport: info.viewport, rect: info.rect, locator: info.locator, sensitive: info.sensitive === true,
    pixelRatio: finite(info.pixelRatio) && info.pixelRatio > 0 ? info.pixelRatio : undefined }
}

export async function readBrowserReviewElement(send: CdpCommand, backendNodeId: number, pageKey: string): Promise<{ anchor: BrowserReviewAnchor; sensitive: boolean }> {
  const executionContextId = await isolatedContext(send)
  const { object } = await send('DOM.resolveNode', { backendNodeId, executionContextId })
  const objectId = record(object)?.objectId
  if (typeof objectId !== 'string') throw new Error('元素已失效。')
  try {
    const { rect, viewport, locator, sensitive } = await measure(send, { objectId })
    if (!isRect(rect)) throw new Error('无法读取元素位置。')
    const anchor: BrowserReviewAnchor = { pageKey, viewport, rect }
    if (typeof locator === 'string' && locatorPattern.test(locator)) anchor.locator = locator
    return { anchor, sensitive }
  } finally {
    await send('Runtime.releaseObject', { objectId }).catch(() => undefined)
  }
}

export async function captureBrowserReview(
  target: BrowserPageToolInput, page: string, pageKey: string, send: CdpCommand, capture: () => Promise<ReviewImage>,
): Promise<BrowserReviewSnapshot> {
  const context = { executionContextId: await isolatedContext(send) }
  const { viewport } = await measure(send, context, true)
  const original = await capture()
  const capturedAt = Date.now()
  const { viewport: after } = await measure(send, context)
  if ((Object.keys(viewport) as (keyof BrowserReviewViewport)[]).some(key => viewport[key] !== after[key])) {
    throw new Error('截图时网页位置或大小已变化，请稍后重试。')
  }

  const size = original.getSize()
  if (!size.width || !size.height) throw new Error('网页画面尚未就绪。')
  // 大屏和高 DPI 下限制内存。读取 PNG 的实际像素尺寸，不能用 NativeImage 的逻辑尺寸替代。
  let ratio = Math.min(1, maxEdge / Math.max(size.width, size.height))
  for (let i = 0; i < 3; i++) {
    const image = ratio < 1 ? original.resize({ width: Math.max(1, Math.floor(size.width * ratio)), quality: 'best' }) : original
    const png = image.toPNG()
    if (png.length < 24) break
    const width = png.readUInt32BE(16)
    const height = png.readUInt32BE(20)
    if (width && height && Math.max(width, height) <= maxEdge && png.length <= maxPngBytes) {
      return {
        sessionId: target.sessionId, tabId: target.tabId, page, pageKey, viewport, width, height, capturedAt,
        dataUrl: 'data:image/png;base64,' + png.toString('base64'),
      }
    }
    ratio *= Math.min(maxEdge / Math.max(width, height), Math.sqrt(maxPngBytes / png.length) * 0.88)
  }
  throw new Error('网页画面过大，请缩小窗口后重试。')
}

/** 按文档比例恢复框选，再从真实滚动位置换算到当前视口。 */
export function projectReviewRegion(anchor: BrowserReviewAnchor, current: BrowserReviewViewport): BrowserViewBounds {
  const sx = current.pageWidth / anchor.viewport.pageWidth
  const sy = current.pageHeight / anchor.viewport.pageHeight
  return { x: anchor.rect.x * sx, y: anchor.rect.y * sy, width: anchor.rect.width * sx, height: anchor.rect.height * sy }
}

export async function revealBrowserReview(input: BrowserReviewRevealInput, pageKey: string, send: CdpCommand, zoom: number): Promise<boolean> {
  const { anchor, selector, label } = input
  if (!anchor || anchor.pageKey !== pageKey || !isRect(anchor.rect) || !isViewport(anchor.viewport)) return false
  if (selector !== undefined && (typeof selector !== 'string' || !selectorPattern.test(selector))) return false
  if (label !== undefined && (typeof label !== 'string' || label.length > 110)) return false
  if (anchor.locator !== undefined && (typeof anchor.locator !== 'string' || !locatorPattern.test(anchor.locator))) return false

  const executionContextId = await isolatedContext(send)
  const color = { r: 99, g: 96, b: 225, a: 0.2 }
  const outlineColor = { ...color, a: 1 }
  if (selector) {
    const { result } = await send('Runtime.callFunctionOn', {
      executionContextId, functionDeclaration: findReviewElement.toString(),
      arguments: [selector, anchor.locator ?? null, label ?? null].map(value => ({ value })),
    })
    const objectId = record(result)?.objectId
    if (typeof objectId !== 'string' || record(result)?.subtype !== 'node') return false
    try {
      await send('Overlay.highlightNode', { objectId, highlightConfig: { showInfo: false, contentColor: color, borderColor: outlineColor } })
      return true
    } finally {
      await send('Runtime.releaseObject', { objectId }).catch(() => undefined)
    }
  }

  const context = { executionContextId }
  const { viewport } = await measure(send, context)
  const rect = projectReviewRegion(anchor, viewport)
  if (!isRect(rect)) return false
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  const { viewport: scrolled, pixelRatio } = await measure(send, context, true, center)
  const left = Math.max(0, rect.x - scrolled.scrollX)
  const top = Math.max(0, rect.y - scrolled.scrollY)
  const right = Math.min(scrolled.width, rect.x + rect.width - scrolled.scrollX)
  const bottom = Math.min(scrolled.height, rect.y + rect.height - scrolled.scrollY)
  if (left >= right || top >= bottom) return false
  // Chromium 的 Overlay.highlightRect 在高 DPI 下会额外乘一次屏幕缩放。
  const screenScale = pixelRatio ? pixelRatio / zoom : 1
  const scale = zoom / screenScale
  await send('Overlay.highlightRect', {
    x: Math.round(left * scale), y: Math.round(top * scale),
    width: Math.max(1, Math.round((right - left) * scale)), height: Math.max(1, Math.round((bottom - top) * scale)),
    color, outlineColor,
  })
  return true
}

