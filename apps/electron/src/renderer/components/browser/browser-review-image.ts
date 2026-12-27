import type { BrowserPageToolInput, BrowserReviewAnchor, BrowserReviewSnapshot, BrowserViewBounds } from '@proma/shared'

/** 只存选取时的两个有限尺寸画面。不能用更新后的「原版」来猜测旧选区。 */
export interface ReviewImage {
  crop: string
  context?: string
  thumbnail?: string
  capturedAt: number
}

const limit = (value: number, maximum: number): number => Math.max(0, Math.min(maximum, value))

/** 原生点选允许滚动。只接受取消高亮后同一页、同一视口的新截图，绝不复用旧原版。 */
export function matchesPickedViewport(page: BrowserPageToolInput, anchor: BrowserReviewAnchor, snapshot: BrowserReviewSnapshot): boolean {
  const target = anchor.viewport
  const actual = snapshot.viewport
  return snapshot.sessionId === page.sessionId && snapshot.tabId === page.tabId && !!anchor.pageKey
    && snapshot.pageKey === anchor.pageKey && actual.height === target.height && actual.width === target.width
    && actual.scrollX === target.scrollX && actual.scrollY === target.scrollY
    && actual.pageWidth === target.pageWidth && actual.pageHeight === target.pageHeight
}

export async function capturePickedReference(page: BrowserPageToolInput, anchor: BrowserReviewAnchor): Promise<ReviewImage | undefined> {
  const snapshot = await window.electronAPI.captureAgentBrowserReview(page)
  if (!snapshot || !matchesPickedViewport(page, anchor, snapshot)) return
  const image = new Image()
  image.src = snapshot.dataUrl
  await image.decode()
  return captureReviewImage(snapshot, anchor.rect, image)
}

/** 文档坐标转截图的实际像素。轴向分别计算，兼容网页缩放及主进程缩图。 */
export function reviewPixelRect(
  { viewport, width, height }: BrowserReviewSnapshot, rect: BrowserViewBounds,
): BrowserViewBounds | null {
  if (!(viewport.width > 0 && viewport.height > 0 && width > 0 && height > 0)) return null
  const x = (rect.x - viewport.scrollX) * width / viewport.width
  const y = (rect.y - viewport.scrollY) * height / viewport.height
  const left = limit(Math.floor(x), width)
  const top = limit(Math.floor(y), height)
  const right = limit(Math.ceil(x + rect.width * width / viewport.width), width)
  const bottom = limit(Math.ceil(y + rect.height * height / viewport.height), height)
  if (!(rect.width > 0 && rect.height > 0 && right > left && bottom > top)) return null
  return { x: left, y: top, width: right - left, height: bottom - top }
}

function paint(
  image: HTMLImageElement, rect: BrowserViewBounds, kind: 'crop' | 'context' | 'thumbnail',
): string | undefined {
  const overview = kind !== 'crop'
  const edge = kind === 'thumbnail' ? 72 : overview ? 1080 : 1600
  const { x, y, width, height } = overview
    ? { x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight } : rect
  const scale = Math.min(1, edge / Math.max(width, height), Math.sqrt(1_300_000 / (width * height)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height)
    if (overview) {
      const sx = canvas.width / width
      const sy = canvas.height / height
      // 精确留亮选区，双线框在白底和深底都可见。单独的选区图不画标记。
      const box = [rect.x * sx, rect.y * sy, rect.width * sx, rect.height * sy] as const
      ctx.beginPath()
      ctx.rect(0, 0, canvas.width, canvas.height)
      ctx.rect(...box)
      ctx.fillStyle = 'rgba(9, 16, 27, .45)'
      ctx.fill('evenodd')
      ctx.lineWidth = 4
      ctx.strokeStyle = '#192b4c'
      ctx.strokeRect(...box)
      ctx.lineWidth = 2
      ctx.strokeStyle = '#ffffff'
      ctx.strokeRect(...box)
    }
    const png = !overview && canvas.width * canvas.height <= 600_000
    const src = png ? canvas.toDataURL('image/png') : canvas.toDataURL('image/webp', overview ? .86 : .96)
    if (/^data:image\/(png|webp);base64,/.test(src) && src.length <= 4 * 1024 * 1024) return src
  } catch {
    // 截图解码或编码失败时仍能写文字、定位和继续修改。
    return
  } finally {
    canvas.width = canvas.height = 0
  }
}

/** 直接复用完成拖选的那张已解码静帧，避免异步换页、滚动或动画改变画面。 */
export function captureReviewImage(
  snapshot: BrowserReviewSnapshot, rect: BrowserViewBounds, image: HTMLImageElement | null,
): ReviewImage | undefined {
  if (!image?.complete || image.naturalWidth !== snapshot.width || image.naturalHeight !== snapshot.height
    || image.getAttribute('src') !== snapshot.dataUrl) return
  const pixels = reviewPixelRect(snapshot, rect)
  if (!pixels) return
  const crop = paint(image, pixels, 'crop')
  if (!crop) return
  const context = paint(image, pixels, 'context')
  return { crop, context, thumbnail: context ? paint(image, pixels, 'thumbnail') : undefined, capturedAt: snapshot.capturedAt }
}
