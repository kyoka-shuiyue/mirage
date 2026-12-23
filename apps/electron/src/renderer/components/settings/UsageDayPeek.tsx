import * as React from 'react'
import { createPortal } from 'react-dom'
import type { TokenUsageReport } from '@proma/shared'
import { formatExactTokens, formatShare, formatTokens, TOKEN_KINDS } from './token-usage-format'
import { compactModelName } from '../chat/compact-model-name'
import './usage-day-peek.css'

export type UsageDay = TokenUsageReport['calendar'][number]
export type UsageColors = ReadonlyMap<string, string>
const palette = ['#508be4', '#28a08a', '#936ed9', '#d99241', '#da7080', '#4ba5b8']

/** 同一图表的所有日期按同一顺序着色，稀疏日不会把第二个模型错涂成第一个。 */
export function usageColors(days: UsageDay[]): UsageColors {
  const totals = new Map<string, number>()
  for (const day of days) {
    for (const { model, total } of day.models ?? []) totals.set(model, (totals.get(model) ?? 0) + total)
  }
  const entries = [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  return new Map(entries.map(([model], index) => [model, palette[index] ?? `hsl(${(index * 137.5) % 360} 48% 52%)`]))
}

interface PeekContentProps {
  day: UsageDay
  colors: UsageColors
}

export function PeekContent({ day, colors }: PeekContentProps): React.ReactElement {
  const models = day.models ?? []
  const shown = models.slice(0, 5)
  const rest = models.slice(shown.length).reduce((sum, m) => sum + m.total, 0)
  const weekday = '日一二三四五六'[new Date(day.date + 'T12:00:00').getDay()]
  const hasBreakdown = TOKEN_KINDS.every(({ kind }) => day[kind] !== undefined)
  return <>
    <div className="udp-date">{day.date}　周{weekday}</div>
    {!day.total ? <p className="udp-empty">0 Token · 当天没有用量记录</p> : <>
      <div className="udp-total">
        <strong>{formatTokens(day.total)}</strong>
        <span>{formatExactTokens(day.total)} Token</span>
      </div>
      {shown.length > 0 && <div className="udp-models">
        {shown.map(({ model, total }) => (
          <div key={model} data-model-id={model} data-total={total}>
            <i style={{ background: colors.get(model) }} />
            <span aria-label={model}>{model.length > 36 ? compactModelName(model) : model}</span>
            <b>{formatTokens(total)}</b><small>{formatShare(total / day.total)}</small>
          </div>
        ))}
        {rest > 0 && <div><i /><span>其余 {models.length - shown.length} 个模型</span>
          <b>{formatTokens(rest)}</b><small>{formatShare(rest / day.total)}</small></div>}
      </div>}
      {hasBreakdown && <>
        <div className="udp-strip" aria-hidden="true">
          {TOKEN_KINDS.map(({ kind, color }) => <i key={kind} style={{ flexGrow: day[kind], background: color }} />)}
        </div>
        <div className="udp-kinds">
          {TOKEN_KINDS.map(({ kind, label, color }) => (
            <div key={kind} data-kind={kind} data-total={day[kind]}>
              <i style={{ background: color }} />{label}<b>{formatTokens(day[kind]!)}</b>
            </div>
          ))}
        </div>
      </>}
    </>}
  </>
}

interface UsageDayPeekProps {
  group: React.RefObject<HTMLDivElement | null>
  days: ReadonlyMap<string, UsageDay>
  colors: UsageColors
}

interface Point { x: number; y: number }
interface Size { width: number; height: number }

/** 与网页版一样贴着指针，给小日格留出整格。键盘以所选格为锚点。 */
export function placeUsagePeek(anchor: Point & Size, card: Size, view: Size, cursor?: Point): Point {
  const edge = 8
  const fit = (value: number, max: number): number => Math.max(edge, Math.min(value, max - edge))
  const x = cursor?.x ?? anchor.x + anchor.width / 2
  const y = cursor?.y ?? anchor.y + anchor.height / 2
  const right = x + 14
  const left = x - 14 - card.width
  const maxX = view.width - card.width
  const maxY = view.height - card.height
  // 靠近右边缘时贴边停住，扫过相邻日期不突然跳到鼠标另一侧。
  const start = cursor ? right : x - card.width / 2
  // 趋势柱的可点区域高达整张图，鼠标悬停时不能把柱顶当作指针位置。
  const cell = !cursor || anchor.height <= 32
  // 快速横扫时，定位可能早于悬停缩放结束。为大方格和像素取整多留 2px。
  const gap = cell && cursor && anchor.height > 20 ? 7 : 5
  const above = (cell ? Math.min(anchor.y - gap, y - 10) : y - 10) - card.height
  const below = cell ? Math.max(anchor.y + anchor.height + gap, y + 10) : y + 10
  if (above >= edge) return { x: fit(start, maxX), y: above }
  if (below <= maxY - edge) return { x: fit(start, maxX), y: below }
  // 不足以放在上下方时移到较宽的一侧，保留指针命中区。
  const side = x < view.width / 2 ? Math.max(right, anchor.x + anchor.width + gap)
    : Math.min(left, anchor.x - card.width - gap)
  return { x: fit(side, maxX), y: fit(y - card.height / 2, maxY) }
}

/** 整张图只挂一个读数浮层。悬停和键盘只读，点击仍交给日期按钮处理。 */
export function UsageDayPeek({ group, days, colors }: UsageDayPeekProps): React.ReactPortal | null {
  const [target, setTarget] = React.useState<HTMLButtonElement>()
  const card = React.useRef<HTMLDivElement>(null)
  const cursor = React.useRef<Point>()
  const reposition = React.useRef<() => void>()
  const id = React.useId()
  React.useEffect(() => {
    const root = group.current
    if (!root) return
    let timer: number | undefined
    let frame = 0
    let showing = false
    let tracking: HTMLButtonElement | null = null
    const close = (): void => {
      window.clearTimeout(timer)
      window.cancelAnimationFrame(frame)
      frame = 0
      tracking = null
      cursor.current = undefined
      showing = false
      setTarget(undefined)
    }
    const move = (event: PointerEvent): void => {
      if (event.pointerType === 'touch' || !tracking || !(event.target instanceof Node) || !tracking.contains(event.target)) return
      cursor.current = { x: event.clientX, y: event.clientY }
      if (showing && !frame) frame = window.requestAnimationFrame(() => {
        frame = 0
        reposition.current?.()
      })
    }
    const inspect = (event: PointerEvent | FocusEvent): void => {
      if ('pointerType' in event && event.pointerType === 'touch') return
      const button = event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('button[data-date]:enabled') : null
      if (!button || !root.contains(button)) return
      const keyboard = event.type === 'focusin'
      if (keyboard && !button.matches(':focus-visible')) return
      tracking = button
      cursor.current = 'clientX' in event ? { x: event.clientX, y: event.clientY } : undefined
      window.clearTimeout(timer)
      const show = (): void => {
        if (!button.isConnected) return
        showing = true
        setTarget(button)
      }
      if (keyboard || showing) show()
      else timer = window.setTimeout(show, 65)
    }
    const leave = (event: PointerEvent | FocusEvent): void => {
      if (event.relatedTarget instanceof Element && root.contains(event.relatedTarget.closest('button[data-date]:enabled'))) return
      window.clearTimeout(timer)
      timer = window.setTimeout(close, 75)
    }
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && tracking) {
        if (showing) {
          event.preventDefault()
          event.stopPropagation()
        }
        close()
      }
    }
    root.addEventListener('pointerover', inspect)
    root.addEventListener('pointermove', move, { passive: true })
    root.addEventListener('pointerout', leave)
    root.addEventListener('focusin', inspect)
    root.addEventListener('focusout', leave)
    root.addEventListener('click', close)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      window.clearTimeout(timer)
      window.cancelAnimationFrame(frame)
      root.removeEventListener('pointerover', inspect)
      root.removeEventListener('pointermove', move)
      root.removeEventListener('pointerout', leave)
      root.removeEventListener('focusin', inspect)
      root.removeEventListener('focusout', leave)
      root.removeEventListener('click', close)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
    }
  }, [group])

  const date = target?.dataset.date
  const day = date ? days.get(date) : undefined
  React.useLayoutEffect(() => {
    const node = card.current
    if (!node || !target) return
    const anchor = target.getBoundingClientRect()
    const size = node.getBoundingClientRect()
    const view = { width: window.innerWidth, height: window.innerHeight }
    reposition.current = () => {
      const { x, y } = placeUsagePeek(anchor, size, view, cursor.current)
      node.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`
    }
    reposition.current()
    target.setAttribute('aria-describedby', id)
    return () => {
      reposition.current = undefined
      target.removeAttribute('aria-describedby')
    }
  }, [target, day, id])

  if (!date || !target?.isConnected) return null
  return createPortal(
    <div className="usage-day-peek" ref={card} role="tooltip" id={id} data-date={date} data-empty={!day?.total}>
      <PeekContent day={day || { date, total: 0 }} colors={colors} />
    </div>, document.body,
  )
}
