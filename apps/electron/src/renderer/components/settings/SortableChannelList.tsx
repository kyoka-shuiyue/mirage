import * as React from 'react'
import { GripVertical } from 'lucide-react'
import type { Channel } from '@proma/shared'
import { LIST_SPRING } from '@/lib/spring-easing'

/** 卡片之间的间隙（px）；邻居让位的位移 = 被拖卡片高度 + 间隙 */
const GAP = 8
/** 越过列表首尾后的橡皮筋系数：拖得越远阻力越大 */
const RUBBER = 0.35
/** 横向跟手比例与上限（px）：卡片被「拎起来」，不被锁死在一条竖线上 */
const SWAY = 0.3
const SWAY_MAX = 56
/** 被拖卡片的抬起效果 */
const LIFT_SCALE = 1.025

interface SortableChannelListProps {
  channels: Channel[]
  disabled: boolean
  onMove: (id: string, index: number) => void
  children: (channel: Channel) => React.ReactNode
}

interface DragState {
  id: string
  pointerId: number
  startX: number
  startY: number
  currentX: number
  currentY: number
  from: number
  to: number
  scrollTop: number
  scroller: HTMLElement
  rows: HTMLElement[]
  tops: number[]
  heights: number[]
}

/** 保持原始 DOM 稳定，拖拽期间仅更新 transform，松手后一次提交排序。 */
export function SortableChannelList({ channels, disabled, onMove, children }: SortableChannelListProps): React.ReactElement {
  const root = React.useRef<HTMLDivElement>(null)
  const drag = React.useRef<DragState | null>(null)
  const frame = React.useRef(0)
  const previousRects = React.useRef(new Map<string, number>())
  const [activeId, setActiveId] = React.useState<string | null>(null)
  const [announcement, setAnnouncement] = React.useState('')
  const reduced = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const rows = (): HTMLElement[] => Array.from(root.current?.querySelectorAll<HTMLElement>('[data-channel-id]') ?? [])
  const remember = (): void => {
    previousRects.current = new Map(rows().map((row) => [row.dataset.channelId!, row.getBoundingClientRect().top]))
  }
  const settle = React.useCallback((): void => {
    if (previousRects.current.size === 0) return
    for (const row of rows()) {
      const before = previousRects.current.get(row.dataset.channelId!)
      row.getAnimations().forEach((animation) => animation.cancel())
      row.style.transform = ''
      row.style.transition = ''
      const delta = before === undefined ? 0 : before - row.getBoundingClientRect().top
      if (delta && !reduced()) row.animate(
        [{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }],
        { duration: LIST_SPRING.durationMs, easing: LIST_SPRING.easing },
      )
    }
    previousRects.current.clear()
  }, [])
  React.useLayoutEffect(settle, [channels, settle])

  const finish = React.useCallback((cancel: boolean): void => {
    const state = drag.current
    if (!state) return
    remember()
    drag.current = null
    cancelAnimationFrame(frame.current)
    setActiveId(null)
    if (!cancel && state.from !== state.to) {
      onMove(state.id, state.to)
      setAnnouncement(`已移至第 ${state.to + 1} 位`)
    } else {
      settle()
      setAnnouncement(cancel ? '已取消排序' : '')
    }
  }, [onMove, settle])

  React.useEffect(() => {
    const cancel = (): void => finish(true)
    const move = (event: PointerEvent): void => {
      if (drag.current?.pointerId === event.pointerId) { drag.current.currentX = event.clientX; drag.current.currentY = event.clientY }
    }
    const release = (event: PointerEvent): void => {
      if (drag.current?.pointerId !== event.pointerId) return
      drag.current.currentX = event.clientX
      drag.current.currentY = event.clientY
      cancelAnimationFrame(frame.current)
      tick()
      finish(false)
    }
    const keydown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && drag.current) { event.preventDefault(); cancel() }
    }
    window.addEventListener('keydown', keydown)
    window.addEventListener('blur', cancel)
    // 自动滚动后，部分 Chromium 环境不会把松手事件重新派给捕获手柄。
    // 只在本次 pointerId 匹配时兜底，确保一次保存，不接管其他指针操作。
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', cancel)
    return () => {
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', cancel)
    }
  }, [finish])
  React.useEffect(() => () => { cancelAnimationFrame(frame.current) }, [])

  const tick = (): void => {
    const state = drag.current
    if (!state) return
    const bounds = state.scroller.getBoundingClientRect()
    const edge = 44
    const speed = state.currentY < bounds.top + edge
      ? -Math.min(12, (bounds.top + edge - state.currentY) / 4)
      : state.currentY > bounds.bottom - edge ? Math.min(12, (state.currentY - bounds.bottom + edge) / 4) : 0
    state.scroller.scrollTop += speed
    const height = state.heights[state.from]!
    const minOffset = state.tops[0]! - state.tops[state.from]!
    const maxOffset = state.tops.at(-1)! + state.heights.at(-1)! - height - state.tops[state.from]!
    const raw = state.currentY - state.startY + state.scroller.scrollTop - state.scrollTop
    // 越过首尾不硬夹住，而是带阻力地继续跟手（橡皮筋）；排序判断仍按夹住后的位置
    const clamped = Math.max(minOffset, Math.min(maxOffset, raw))
    const offset = raw < minOffset ? minOffset + (raw - minOffset) * RUBBER
      : raw > maxOffset ? maxOffset + (raw - maxOffset) * RUBBER : raw
    const sway = Math.max(-SWAY_MAX, Math.min(SWAY_MAX, (state.currentX - state.startX) * SWAY))
    const center = state.tops[state.from]! + clamped + height / 2
    state.to = state.from
    let nearest = Infinity
    state.tops.forEach((top, index) => {
      const distance = Math.abs(center - top - state.heights[index]! / 2)
      if (distance < nearest) { nearest = distance; state.to = index }
    })
    state.rows.forEach((row, index) => {
      if (index === state.from) {
        row.style.transform = `translate(${sway}px, ${offset}px) scale(${LIFT_SCALE})`
        return
      }
      const shift = index > state.from && index <= state.to ? -(height + GAP)
        : index < state.from && index >= state.to ? height + GAP : 0
      row.style.transform = `translateY(${shift}px)`
    })
    frame.current = requestAnimationFrame(tick)
  }

  const start = (event: React.PointerEvent<HTMLButtonElement>, channel: Channel, from: number): void => {
    if (disabled || drag.current || event.button !== 0 || !event.isPrimary) return
    event.preventDefault()
    const elements = rows()
    // 先结束之前的落位动画，记录稳定的布局位置。
    elements.forEach((row) => row.getAnimations().forEach((animation) => animation.cancel()))
    let scroller = root.current!.parentElement!
    while (scroller.parentElement && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
    drag.current = {
      id: channel.id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, currentX: event.clientX, currentY: event.clientY,
      from, to: from, scroller, scrollTop: scroller.scrollTop, rows: elements,
      tops: elements.map((row) => row.offsetTop), heights: elements.map((row) => row.offsetHeight),
    }
    elements.forEach((row, index) => {
      row.style.transition = index === from || reduced() ? 'none' : `transform ${LIST_SPRING.durationMs}ms ${LIST_SPRING.easing}`
    })
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture(event.pointerId)
    setActiveId(channel.id)
    frame.current = requestAnimationFrame(tick)
  }

  return (
    <div ref={root} className="relative flex flex-col" style={{ gap: GAP }} role="list" aria-label="供应商排序" aria-busy={disabled}>
      <p className="sr-only" id="channel-sort-help">拖动手柄排序，或聚焦手柄后按上下方向键移动。Esc 取消拖拽。</p>
      <span role="status" className="sr-only">{announcement}</span>
      {channels.map((channel, index) => (
        <div key={channel.id} data-channel-id={channel.id} role="listitem"
          className={`settings-card relative flex items-center rounded-xl transition-shadow duration-300 ${activeId === channel.id ? 'z-20 shadow-2xl ring-1 ring-primary/30' : ''}`}
          style={activeId === channel.id ? { willChange: 'transform' } : undefined}>
          <button type="button" aria-label={`拖动排序 ${channel.name}`} aria-describedby="channel-sort-help"
            disabled={channels.length < 2} aria-disabled={disabled}
            className="ml-2 flex h-10 w-8 shrink-0 touch-none select-none items-center justify-center rounded-md text-muted-foreground/60 hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30 cursor-grab active:cursor-grabbing"
            onPointerDown={(event) => start(event, channel, index)}
            onPointerMove={(event) => { if (drag.current?.pointerId === event.pointerId) { drag.current.currentX = event.clientX; drag.current.currentY = event.clientY } }}
            onPointerUp={(event) => {
              if (drag.current?.pointerId !== event.pointerId) return
              drag.current.currentX = event.clientX
              drag.current.currentY = event.clientY
              cancelAnimationFrame(frame.current)
              tick()
              finish(false)
            }}
            onPointerCancel={() => finish(true)} onLostPointerCapture={() => finish(true)}
            onKeyDown={(event) => {
              if (drag.current || disabled || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const to = event.key === 'Home' ? 0 : event.key === 'End' ? channels.length - 1
                : Math.max(0, Math.min(channels.length - 1, index + (event.key === 'ArrowUp' ? -1 : 1)))
              if (to !== index) { remember(); onMove(channel.id, to); setAnnouncement(`${channel.name} 已移至第 ${to + 1} 位`) }
            }}><GripVertical size={16} /></button>
          <div className="min-w-0 flex-1">{children(channel)}</div>
        </div>
      ))}
    </div>
  )
}
