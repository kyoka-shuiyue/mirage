import * as React from 'react'
import { Eye, RotateCw, X } from 'lucide-react'
import type { BrowserReviewSnapshot, BrowserReviewViewport, BrowserViewBounds } from '@proma/shared'
import { Button } from '@/components/ui/button'
import type { BrowserReviewController } from './useBrowserElementFeedback'
import { captureReviewImage, type ReviewImage } from './browser-review-image'

interface Point { x: number; y: number }
interface Selection { start: Point; end: Point }

const clamp = (value: number, min = 0, max = 1): number => Math.max(min, Math.min(max, value))

/** 相对于实际显示的图片取比例，略过留白、设备像素比和网页缩放。 */
export function reviewRegionBounds({ start, end }: Selection, viewport: BrowserReviewViewport): BrowserViewBounds | null {
  const left = Math.round(clamp(Math.min(start.x, end.x)) * viewport.width)
  const top = Math.round(clamp(Math.min(start.y, end.y)) * viewport.height)
  const width = Math.round(clamp(Math.max(start.x, end.x)) * viewport.width) - left
  const height = Math.round(clamp(Math.max(start.y, end.y)) * viewport.height) - top
  if (width < 3 || height < 3 || !Number.isFinite(width + height)) return null
  return { x: Math.round(viewport.scrollX + left), y: Math.round(viewport.scrollY + top), width, height }
}

function point(event: React.PointerEvent<HTMLDivElement>): Point {
  const rect = event.currentTarget.getBoundingClientRect()
  return { x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) }
}

function RegionCanvas({ snapshot, onSelect, onError }: {
  snapshot: BrowserReviewSnapshot
  onSelect: (rect: BrowserViewBounds, reference?: ReviewImage) => void
  onError: () => void
}): React.ReactElement {
  const drag = React.useRef<{ pointer: number; start: Point } | null>(null)
  const source = React.useRef<HTMLImageElement>(null)
  const helpId = React.useId()
  const focusRegion = React.useCallback((node: HTMLDivElement | null) => { node?.focus() }, [])
  const [selection, setSelection] = React.useState<Selection | null>(null)
  const [tooSmall, setTooSmall] = React.useState(false)
  const commit = (value: Selection): void => {
    const rect = reviewRegionBounds(value, snapshot.viewport)
    if (rect) onSelect(rect, captureReviewImage(snapshot, rect, source.current))
    else {
      setSelection(null)
      setTooSmall(true)
    }
  }
  const keyboard = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter' && selection) {
      event.preventDefault()
      commit(selection)
      return
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    setTooSmall(false)
    const { start, end } = selection ?? { start: { x: 0.35, y: 0.35 }, end: { x: 0.65, y: 0.65 } }
    const dx = event.key === 'ArrowLeft' ? -0.02 : event.key === 'ArrowRight' ? 0.02 : 0
    const dy = event.key === 'ArrowUp' ? -0.02 : event.key === 'ArrowDown' ? 0.02 : 0
    if (event.shiftKey) {
      setSelection({ start, end: { x: clamp(end.x + dx, start.x + 0.02), y: clamp(end.y + dy, start.y + 0.02) } })
    } else {
      const x = clamp(dx, -start.x, 1 - end.x)
      const y = clamp(dy, -start.y, 1 - end.y)
      setSelection({ start: { x: start.x + x, y: start.y + y }, end: { x: end.x + x, y: end.y + y } })
    }
  }
  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden bg-muted/50 [container-type:size]">
        <div
          ref={focusRegion}
          role="group" aria-label="框选网页区域" aria-describedby={helpId} tabIndex={0}
          className="relative cursor-crosshair touch-none select-none overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
          style={{ aspectRatio: `${snapshot.width} / ${snapshot.height}`, width: `min(100cqw, ${100 * snapshot.width / snapshot.height}cqh)` }}
          onKeyDown={keyboard}
          onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary) return
            event.currentTarget.setPointerCapture(event.pointerId)
            const start = point(event)
            drag.current = { pointer: event.pointerId, start }
            setTooSmall(false)
            setSelection({ start, end: start })
          }}
          onPointerMove={event => {
            if (drag.current?.pointer === event.pointerId) setSelection({ start: drag.current.start, end: point(event) })
          }}
          onPointerUp={event => {
            if (drag.current?.pointer !== event.pointerId) return
            const start = drag.current.start
            drag.current = null
            commit({ start, end: point(event) })
          }}
          onLostPointerCapture={() => {
            if (drag.current) {
              drag.current = null
              setSelection(null)
            }
          }}
        >
          <img ref={source} src={snapshot.dataUrl} draggable={false} alt="待框选的网页" className="pointer-events-none block size-full" onError={onError} />
          {selection && <div
            aria-hidden="true"
            className="pointer-events-none absolute border-2 border-primary bg-primary/10 shadow-[0_0_0_9999px_rgb(0_0_0/0.25)]"
            style={{
              left: `${100 * Math.min(selection.start.x, selection.end.x)}%`,
              top: `${100 * Math.min(selection.start.y, selection.end.y)}%`,
              width: `${100 * Math.abs(selection.start.x - selection.end.x)}%`,
              height: `${100 * Math.abs(selection.start.y - selection.end.y)}%`,
            }}
          />}
        </div>
      </div>
      <p id={helpId} role="status" className="shrink-0 px-2 py-1 text-[11px] text-muted-foreground">
        {tooSmall ? '选区太小，请重新拖动。' : '拖动框选，或用方向键移动、Shift 加方向键调整大小，按 Enter 确认。'}
      </p>
    </>
  )
}

export function BrowserReviewCanvas({ review }: { review: BrowserReviewController }): React.ReactElement | null {
  const { frame, cancel } = review
  const [before, setBefore] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  const release = (): void => setBefore(false)
  React.useEffect(() => {
    window.addEventListener('blur', release)
    return () => window.removeEventListener('blur', release)
  }, [])
  if (!frame) return null
  const compare = frame.mode === 'compare'
  const different = compare && (['scrollX', 'scrollY', 'width', 'height'] as const)
    .some(field => Math.abs(frame.original.viewport[field] - frame.current.viewport[field]) > 1)
  const photo = (snapshot: BrowserReviewSnapshot, label: string): React.ReactElement => (
    <figure className="flex min-h-0 min-w-0 flex-1 flex-col">
      <figcaption className="shrink-0 px-2 py-1 text-center text-[11px] text-muted-foreground">
        {label} · {new Date(snapshot.capturedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
      </figcaption>
      <img className="min-h-0 w-full flex-1 select-none object-contain object-top" src={snapshot.dataUrl} draggable={false} alt={label} onError={() => setFailed(true)} />
    </figure>
  )
  return (
    <section
      className="browser-review-canvas flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      aria-label={compare ? '前后对照' : '框选批注'}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          cancel()
        }
      }}
    >
      <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-1 border-b border-border/70 px-2 py-1 text-xs">
        <span className="mr-auto font-medium">{compare ? '前后对照' : '框选批注'}</span>
        {compare && (
          <>
            <Button
              type="button" size="sm" variant="outline" aria-label="按住看原版" aria-pressed={before}
              className="browser-review-hold h-7 touch-none gap-1 px-2"
              onPointerDown={event => {
                if (event.button !== 0) return
                event.currentTarget.setPointerCapture(event.pointerId)
                setBefore(true)
              }}
              onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} onBlur={release}
              onKeyDown={event => {
                if (event.key === ' ' || event.key === 'Enter') {
                  event.preventDefault()
                  setBefore(true)
                }
              }}
              onKeyUp={event => { if (event.key === ' ' || event.key === 'Enter') release() }}
            >
              <Eye />按住看原版
            </Button>
            <Button type="button" autoFocus size="sm" variant="ghost" aria-label="刷新当前版" className="h-7 gap-1 px-1.5" onClick={() => void review.run('compare')}>
              <RotateCw /><span className="browser-review-refresh-label">刷新当前版</span>
            </Button>
          </>
        )}
        <Button type="button" size="icon-sm" variant="ghost" aria-label={compare ? '关闭对照' : '取消框选'} onClick={cancel}><X /></Button>
      </div>
      {failed ? <div role="alert" className="m-auto p-2 text-xs text-destructive">无法显示截图，请退出后重新获取。</div>
        : compare ? (
          <>
            <div className="browser-review-pair min-h-0 min-w-0 flex-1 gap-px bg-muted/40" data-before={before}>
              {photo(frame.original, '原版')}
              {photo(frame.current, '当前版')}
            </div>
            {different && <p className="px-2 py-1 text-[11px] text-muted-foreground">两次截图的窗口尺寸或滚动位置不同。</p>}
          </>
        ) : <RegionCanvas snapshot={frame.current} onSelect={review.addRegion} onError={() => setFailed(true)} />}
    </section>
  )
}
