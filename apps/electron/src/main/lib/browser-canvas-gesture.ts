import { realpath, stat } from 'node:fs/promises'
import { sep } from 'node:path'

type Direction = 'left' | 'right' | 'up' | 'down'
export type BrowserCanvasGesture = { tabId?: string } & (
  | { canvasDirection: Direction }
  | { canvasWheel: true; deltaY: number }
)

export const MAX_CANVAS_WHEEL_DELTA = 600

/** 保留原有引用拖拽和文档滚动。画布参数有误时直接拒绝，不能回退成普通页面动作。 */
export function parseCanvasGesture(tool: 'BrowserDrag' | 'BrowserScroll', args: Record<string, unknown>): BrowserCanvasGesture | undefined {
  if (args.canvasDirection === undefined && args.canvasWheel === undefined) return
  const { tabId } = args
  if (tabId !== undefined && (typeof tabId !== 'string' || !tabId.trim())) throw new Error('画布操作需要有效的标签。')
  if (tool === 'BrowserDrag') {
    const { canvasDirection } = args
    if (args.sourceRef !== undefined || args.targetRef !== undefined || args.canvasWheel !== undefined) {
      throw new Error('画布拖动不能与元素引用或滚轮混用。')
    }
    if (canvasDirection !== 'left' && canvasDirection !== 'right' && canvasDirection !== 'up' && canvasDirection !== 'down') {
      throw new Error('canvasDirection 仅支持 left、right、up 和 down。')
    }
    return { tabId, canvasDirection }
  }
  if (args.canvasWheel !== true || args.canvasDirection !== undefined || args.selector !== undefined || args.position !== undefined) {
    throw new Error('画布滚轮需要 canvasWheel=true，不能与 selector、position 或拖动混用。')
  }
  const { deltaY } = args
  if (typeof deltaY !== 'number' || !Number.isFinite(deltaY) || deltaY === 0 || Math.abs(deltaY) > MAX_CANVAS_WHEEL_DELTA) {
    throw new Error(`画布滚轮 deltaY 必须是非零有限数字，绝对值不超过 ${MAX_CANVAS_WHEEL_DELTA}。`)
  }
  return { tabId, canvasWheel: true, deltaY }
}

/** 文件删除、链接改指、会话切换项目后，先前的预览令牌不能替代当前文件授权。 */
export async function isCanvasFileAllowed(file: string, roots: readonly string[]): Promise<boolean> {
  const actual = await realpath(file).catch(() => null)
  if (actual !== file || !(await stat(file).catch(() => null))?.isFile()) return false
  for (const root of roots) {
    const allowed = await realpath(root).catch(() => null)
    if (allowed && file.startsWith(allowed.endsWith(sep) ? allowed : allowed + sep)) return true
  }
  return false
}

type Send = (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' ? value as Record<string, unknown> : undefined
}

// 以下函数仅在主框架的命名隔离世界中执行，不取页面脚本、用户坐标或选择器。
function findCanvas(): HTMLCanvasElement | null {
  let target: HTMLCanvasElement | null = null
  let area = 0
  let second = 0
  const canvases = document.querySelectorAll('canvas')
  if (canvases.length > 64) return null
  for (const canvas of canvases) {
    if (!canvas.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) continue
    const rect = canvas.getBoundingClientRect()
    const width = Math.min(innerWidth, rect.right) - Math.max(0, rect.left)
    const height = Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top)
    if (width < 64 || height < 64) continue
    const size = width * height
    if (size > area) {
      second = area
      area = size
      target = canvas
    } else second = Math.max(second, size)
  }
  // 不在多个大小相近的视口间猜测。小型辅助图例可与主画布共存。
  return area > second * 2 ? target : null
}

function measureCanvas(this: HTMLCanvasElement, direction: Direction | null, steps: number): number[] | null {
  if (document.hidden || (visualViewport && visualViewport.scale !== 1) || !this.isConnected ||
    !this.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) ||
    this.closest('a,button,label,summary,[role="button"],[role="link"],[contenteditable]')) return null
  let opacity = 1
  for (let node: Element | null = this; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity)
  if (opacity < 0.25) return null
  const rect = this.getBoundingClientRect()
  const left = Math.max(0, rect.left)
  const top = Math.max(0, rect.top)
  const width = Math.min(innerWidth, rect.right) - left
  const height = Math.min(innerHeight, rect.bottom) - top
  if (width < 64 || height < 64) return null
  const dx = (direction === 'left' ? -1 : direction === 'right' ? 1 : 0) * Math.min(90, width / 6)
  const dy = (direction === 'up' ? -1 : direction === 'down' ? 1 : 0) * Math.min(90, height / 6)
  const path: number[] = []
  for (let step = 0; step <= steps; step++) {
    const offset = steps ? 2 * step / steps - 1 : 0
    const x = Math.round(left + width / 2 + dx * offset)
    const y = Math.round(top + height / 2 + dy * offset)
    if (document.elementFromPoint(x, y) !== this) return null
    path.push(x, y)
  }
  return path
}

/** 每步重新确认同一 DOM 对象和轨迹。CDP 指针使用 CSS 坐标，滚轮距离需补偿网页缩放。 */
export async function dispatchCanvasGesture(gesture: BrowserCanvasGesture, zoom: number, send: Send, releaseObject: (objectId: string) => Promise<unknown>): Promise<void> {
  const { frameTree } = await send('Page.getFrameTree')
  const frameId = record(record(frameTree)?.frame)?.id
  if (typeof frameId !== 'string' || !Number.isFinite(zoom) || zoom <= 0) throw new Error('无法定位预览视口。')
  const { executionContextId } = await send('Page.createIsolatedWorld', { frameId, worldName: 'mirage-preview-canvas' })
  if (typeof executionContextId !== 'number') throw new Error('无法定位预览画布。')
  const { result } = await send('Runtime.callFunctionOn', { executionContextId, functionDeclaration: findCanvas.toString() })
  const objectId = record(result)?.objectId
  if (typeof objectId !== 'string' || record(result)?.subtype !== 'node') throw new Error('未找到明确可见的主画布，请先截图确认。')
  const direction = 'canvasDirection' in gesture ? gesture.canvasDirection : null
  const steps = direction ? 8 : 0
  try {
    let points: number[] | undefined
    const dispatch = async (step: number, event: Record<string, unknown>): Promise<void> => {
      const response = await send('Runtime.callFunctionOn', {
        objectId, functionDeclaration: measureCanvas.toString(), arguments: [{ value: direction }, { value: steps }], returnByValue: true,
      })
      const path = record(response.result)?.value
      if (!Array.isArray(path) || path.length !== (steps + 1) * 2 ||
        !path.every((value, i) => Number.isSafeInteger(value) && value >= 0 && (!points || value === points[i]))) {
        throw new Error('画布被遮挡、移动或已失效，请重新截图确认。')
      }
      points ??= path
      await send('Input.dispatchMouseEvent', { ...event, x: path[2 * step], y: path[2 * step + 1] })
    }
    if ('deltaY' in gesture) {
      await dispatch(0, { type: 'mouseWheel', deltaX: 0, deltaY: gesture.deltaY * zoom })
      return
    }
    await dispatch(0, { type: 'mouseMoved', buttons: 0 })
    await dispatch(0, { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1 })
    for (let step = 1; step <= steps; step++) await dispatch(step, { type: 'mouseMoved', button: 'left', buttons: 1 })
    await dispatch(steps, { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1 })
  } finally {
    await releaseObject(objectId).catch(() => undefined)
  }
}
