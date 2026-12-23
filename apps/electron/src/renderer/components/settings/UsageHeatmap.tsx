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
  colors: UsageColors
  selected?: string
  onSelect: (date: string) => void
  welcome?: boolean
}

/** 月初对齐所在周。首尾挤不下时优先保留更新的月份。 */
function monthLabels(days: HeatDay[], offset: number, weeks: number): React.ReactNode[] {
  const labels: React.ReactNode[] = []
  let nextColumn = weeks + 1
  for (let index = days.length - 1; index >= 0; index--) {
    const { date } = days[index]!
    if (index && !date.endsWith('-01')) continue
    const column = Math.min(weeks <= 6 ? weeks : weeks - 1, Math.floor((offset + index) / 7) + 1)
    if (nextColumn - column < (weeks <= 6 ? 1 : weeks <= 12 ? 2 : 3) && labels.length) continue
    labels.push(<span key={date} style={{ gridColumn: column, gridRow: 1 }}>{Number(date.slice(5, 7))}月</span>)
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

export function UsageHeatmap({ days, today, colors, selected, onSelect, welcome = false }: HeatmapProps): React.ReactElement {
  const grid = React.useRef<HTMLDivElement>(null)
  const [hover, setHover] = React.useState<string>()
  const [focus, setFocus] = React.useState<string>()
  const byDate = React.useMemo(() => new Map(days.map(day => [day.date, day])), [days])
  const offset = days.length ? mondayOffset(days[0]!.date) : 0
  const weeks = Math.ceil((offset + days.length) / 7)
  const months = React.useMemo(() => monthLabels(days, offset, weeks), [days, offset, weeks])
  const labels = React.useMemo(() => days.map((day, index) => {
    const total = formatExactTokens(day.total) + ' Token'
    return welcome ? day.date + ' 周' + weekdays[(offset + index) % 7] + ' · ' + total : day.date + '，' + total
  }), [days, offset, welcome])
  const active = React.useMemo(() => days.filter(day => day.total > 0).length, [days])
  const tabDay = focus && byDate.has(focus) ? focus : selected && byDate.has(selected) ? selected : days.at(-1)?.date
  // 悬停只更新日期读数，避免每次都重新构建整年的按钮。
  const cells = React.useMemo(() => days.map((day, i) => (
    <button
      type="button" key={day.date} className={welcome ? 'welcome-day' : undefined}
      data-date={day.date} tabIndex={day.date === tabDay ? 0 : -1} data-level={day.level}
      style={i === 0 ? { gridRowStart: offset + 1 } : undefined}
      aria-label={labels[i]} aria-current={day.date === today ? 'date' : undefined}
      aria-pressed={welcome ? undefined : selected === day.date}
      onPointerEnter={welcome ? () => setHover(day.date) : undefined}
      onFocus={() => setFocus(day.date)}
      onClick={() => onSelect(day.date)}
    />
  )), [days, offset, today, tabDay, labels, onSelect, selected, welcome])
  const index = days.findIndex(day => day.date === (hover ?? focus))
  return <div className={'usage-heatmap ' + (welcome ? 'welcome-calendar' : 'tu-calendar-chart')}
    style={{ '--weeks': weeks } as React.CSSProperties}>
    <div className="usage-months" aria-hidden="true">{months}</div>
    <div className="usage-weekdays" aria-hidden="true">
      {weekdays.map((day, i) => <span key={day}>{i % 2 === 0 && day}</span>)}
    </div>
    <div ref={grid} className={'usage-grid ' + (welcome ? 'welcome-grid' : 'tu-grid')} role="group"
      aria-label="每日 Token 用量热力图，方向键选日期，回车查看单日排行"
      onPointerLeave={() => setHover(undefined)}
      onKeyDown={event => { setHover(undefined); moveUsageFocus(event, 7) }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocus(undefined) }}
    >
      {cells}
    </div>
    <UsageDayPeek group={grid} days={byDate} colors={colors} />
    <div className="usage-heat-footer">
      {welcome && <span className="welcome-usage-detail" data-inspecting={index >= 0}>
        {labels[index] ?? '近 ' + weeks + ' 周 · 活跃 ' + active + ' 天'}
      </span>}
      <span className="usage-heat-scale" aria-hidden="true">
        少{[0, 1, 2, 3, 4, 5].map(level => <i key={level} data-level={level} />)}多
      </span>
    </div>
  </div>
}
