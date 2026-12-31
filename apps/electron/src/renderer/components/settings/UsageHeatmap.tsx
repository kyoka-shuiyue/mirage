import * as React from 'react'
import type { TokenUsageCalendarDay } from '@proma/shared'
import { UsageDayPeek, type UsageColors } from './UsageDayPeek'
import { mondayOffset, type HeatLevel } from './token-usage-calendar'
import { formatExactTokens } from './token-usage-format'
import './usage-heatmap.css'

const weekdays = ['一', '二', '三', '四', '五', '六', '日']

interface HeatDay extends TokenUsageCalendarDay {
  level: HeatLevel
}

interface HeatmapProps {
  days: HeatDay[]
  today: string
  selected?: string
  onSelect: (date: string) => void
  onChangePage?: (date: string, delta: -1 | 1) => void
}

type HeatmapVariant =
  | { welcome: true; colors?: never; footer: React.ReactNode }
  | { welcome?: false; colors: UsageColors; footer?: never }

/** 月初对齐所在周。首尾挤不下时优先保留更新的月份。 */
function monthLabels(days: HeatDay[], offset: number, weeks: number, welcome: boolean): React.ReactNode[] {
  const labels: React.ReactNode[] = []
  let nextColumn = weeks + 1
  for (let index = days.length - 1; index >= 0; index--) {
    const { date } = days[index]!
    if (index && !date.endsWith('-01')) continue
    const week = Math.floor((offset + index) / 7) + 1
    const column = welcome || weeks <= 6 ? week : Math.min(weeks - 1, week)
    if (nextColumn - column < (weeks <= 6 ? 1 : weeks <= 12 ? 2 : 3) && labels.length) continue
    // 末月可能只有一列。只把字靠右，碰撞判断仍按真实周数，避免元旦挤掉十二月。
    const atEnd = welcome && column >= weeks - 1
    labels.push(<span key={date} style={{
      gridColumn: atEnd ? column + ' / -1' : column, gridRow: 1, justifySelf: atEnd ? 'end' : undefined,
    }}>{Number(date.slice(5, 7))}月</span>)
    nextColumn = column
  }
  return labels.reverse()
}

export function moveUsageFocus(event: React.KeyboardEvent<HTMLDivElement>, step: number): void {
  const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-date]')
  const current = Array.from(buttons).findIndex(button => button === event.target)
  const target: Record<string, number> = {
    ArrowLeft: current - step, ArrowRight: current + step,
    ArrowUp: current - 1, ArrowDown: current + 1,
    Home: 0, End: buttons.length - 1,
  }
  const next = target[event.key]
  if (next === undefined || current < 0) return
  event.preventDefault()
  buttons.item(Math.max(0, Math.min(next, buttons.length - 1)))?.focus()
}

export function UsageHeatmap({ days, today, colors, selected, onSelect, onChangePage, footer, welcome = false }: HeatmapProps & HeatmapVariant): React.ReactElement {
  const grid = React.useRef<HTMLDivElement>(null)
  const [focus, setFocus] = React.useState<string>()
  const byDate = React.useMemo(() => new Map(days.map(day => [day.date, day])), [days])
  const offset = days.length ? mondayOffset(days[0]!.date) : 0
  const weeks = Math.ceil((offset + days.length) / 7)
  const months = React.useMemo(() => monthLabels(days, offset, weeks, welcome), [days, offset, weeks, welcome])
  const labels = React.useMemo(() => days.map((day, index) => {
    const total = formatExactTokens(day.total) + ' Token'
    return welcome ? day.date + ' 周' + weekdays[(offset + index) % 7] + ' · ' + total : day.date + '，' + total
  }), [days, offset, welcome])
  const tabDay = focus && byDate.has(focus) ? focus : selected && byDate.has(selected) ? selected : days.at(-1)?.date
  // 同一个日历仅保留一个 Tab 入口，使用方向键移动，回车确认。
  const cells = React.useMemo(() => days.map((day, i) => (
    <button
      type="button" key={day.date} className={welcome ? 'welcome-day' : undefined}
      data-date={day.date} tabIndex={day.date === tabDay ? 0 : -1} data-level={day.level}
      style={i === 0 ? { gridRowStart: offset + 1 } : undefined}
      aria-label={labels[i]} aria-current={day.date === today ? 'date' : undefined}
      aria-pressed={selected === day.date}
      onFocus={() => setFocus(day.date)}
      onClick={() => onSelect(day.date)}
    />
  )), [days, offset, today, tabDay, labels, onSelect, selected, welcome])
  return <div className={'usage-heatmap ' + (welcome ? 'welcome-calendar' : 'tu-calendar-chart')}
    style={{ '--weeks': weeks } as React.CSSProperties}>
    <div className="usage-months" aria-hidden="true">{months}</div>
    <div className="usage-weekdays" aria-hidden="true">
      {weekdays.map((day, i) => <span key={day}>{i % 2 === 0 && day}</span>)}
    </div>
    <div ref={grid} className={'usage-grid ' + (welcome ? 'welcome-grid' : 'tu-grid')} role="group"
      aria-label={welcome ? '每日 Token 用量热力图，方向键移动，回车选中日期，PageUp 和 PageDown 翻页' : '每日 Token 用量热力图，方向键选日期，回车查看单日排行'}
      aria-keyshortcuts={onChangePage ? 'PageUp PageDown' : undefined}
      onKeyDown={event => {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if (onChangePage && (event.key === 'PageUp' || event.key === 'PageDown') && event.target instanceof HTMLButtonElement) {
          const date = event.target.dataset.date
          if (date) {
            event.preventDefault()
            event.stopPropagation()
            onChangePage(date, event.key === 'PageUp' ? 1 : -1)
          }
          return
        }
        moveUsageFocus(event, 7)
      }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocus(undefined) }}
    >
      {cells}
    </div>
    {colors && <UsageDayPeek group={grid} days={byDate} colors={colors} />}
    <div className="usage-heat-footer">
      {footer}
      <span className="usage-heat-scale" aria-hidden="true">
        少{[0, 1, 2, 3, 4, 5].map(level => <i key={level} data-level={level} />)}多
      </span>
    </div>
  </div>
}
