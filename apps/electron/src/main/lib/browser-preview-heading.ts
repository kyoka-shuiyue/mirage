import type { NativeImage } from 'electron'

type Data = Record<string, unknown>
type Send = (method: string, params?: Data) => Promise<Data>
function record(value: unknown): Data | undefined {
  return value && typeof value === 'object' ? value as Data : undefined
}

/** 在受管本地预览的隔离环境内只取首屏标题框。不能读取文本、表单、属性值或执行页面函数。 */
function titleBox(): number[] | null {
  const heading = document.querySelector('h1,[role="heading"][aria-level="1"]')
  if (!heading || heading.closest('form,[contenteditable]') || !heading.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null
  const { x, y, width, height } = heading.getBoundingClientRect()
  const viewport = window.visualViewport
  if (!viewport || viewport.scale !== 1 || viewport.offsetLeft || viewport.offsetTop) return null
  const top = document.elementFromPoint(x + width / 2, y + height / 2)
  if (!top || !heading.contains(top)) return null
  return [x, y, width, height, window.innerWidth, window.innerHeight]
}

/** 只报告可见标题框的亮度分布跨度 P99.5 − P0.5。它不能代替文本对比度或可访问性检查。 */
export function titleLumaRange(pixels: Uint8Array): number | undefined {
  if (pixels.length < 256 * 4 || pixels.length % 4) return
  const histogram = new Uint32Array(256)
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] !== 255) return
    const luminance = Math.round(pixels[i]! * 0.0722 + pixels[i + 1]! * 0.7152 + pixels[i + 2]! * 0.2126)
    histogram[luminance] = histogram[luminance]! + 1
  }
  const clip = Math.floor(pixels.length / 4 * 0.005)
  let low = 0
  let high = 255
  let below = 0
  let above = 0
  while (below + histogram[low]! <= clip) below += histogram[low++]!
  while (above + histogram[high]! <= clip) above += histogram[high--]!
  return high - low
}

/** 只在用户让 Agent 截取当前项目的 HTML 预览时顺带核对，不滚动、不改焦点、不留 DOM 句柄。 */
export async function previewTitleRange(send: Send, image: NativeImage): Promise<number | undefined> {
  const { frameTree } = await send('Page.getFrameTree')
  const frameId = record(record(frameTree)?.frame)?.id
  if (typeof frameId !== 'string') return
  const { executionContextId } = await send('Page.createIsolatedWorld', { frameId, worldName: 'mirage-preview-heading' })
  if (typeof executionContextId !== 'number') return
  const { result } = await send('Runtime.callFunctionOn', {
    executionContextId, functionDeclaration: titleBox.toString(), returnByValue: true,
  })
  const bounds = record(result)?.value
  if (!Array.isArray(bounds) || bounds.length !== 6 || !bounds.every(Number.isFinite)) return
  const [x, y, w, h, viewW, viewH] = bounds as [number, number, number, number, number, number]
  if (x < 0 || y < 0 || w < 30 || h < 12 || x + w > viewW || y + h > viewH || w * h > viewW * viewH * 0.5) return
  const { width, height } = image.getSize()
  const scale = width / viewW
  if (!width || !height || Math.abs(viewH * scale - height) > 2) return
  const area = image.crop({
    x: Math.round(x * scale), y: Math.round(y * scale),
    width: Math.floor(w * scale), height: Math.floor(h * scale),
  })
  if (area.isEmpty()) return
  const sample = area.getSize().width > 768 ? area.resize({ width: 768, quality: 'good' }) : area
  return titleLumaRange(sample.toBitmap({ scaleFactor: 1 }))
}
