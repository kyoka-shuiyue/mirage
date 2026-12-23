import * as React from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { TokenUsageReport } from '@proma/shared'
import { UsageDayPeek, usageColors, type UsageColors, type UsageDay } from './UsageDayPeek'
import { UsageHeatmap, moveUsageFocus } from './UsageHeatmap'
import { heatScale, usagePageForDay, usageWindow } from './token-usage-calendar'
import { useTickCount } from './token-usage-motion'
import { SegmentedPills, SettingsCard } from './primitives'
import {
  formatDayLabel, formatShare, peakIndex, rangeCopy, TOKEN_KINDS,
  formatDayLong, formatExactTokens, formatTokens, localDateKey,
} from './token-usage-format'

const breakdowns = [{ value: 'models', label: '按模型' }, { value: 'kinds', label: '按类型' }] as const
const views = [{ value: 'calendar', label: '热力图' }, { value: 'trend', label: '趋势' }] as const

interface CalendarProps {
  report: TokenUsageReport
  selected?: string
  onSelect: (date?: string) => void
}

interface PlotProps {
  days: UsageDay[]
  today: string
  colors: UsageColors
  byModel: boolean
  maximum: number
  selected?: string
  onSelect: (date: string) => void
}

function UsagePlot({ days, today, colors, byModel, maximum, selected, onSelect }: PlotProps): React.ReactElement {
  const group = React.useRef<HTMLDivElement>(null)
  const [focused, setFocused] = React.useState<string>()
  const byDate = React.useMemo(() => new Map(days.map(day => [day.date, day])), [days])
  const tabDay = focused ?? selected ?? days.at(-1)?.date
  const ticks = Math.min(days.length, useTickCount(group))
  const tickIndices = new Set(Array.from({ length: ticks }, (_, i) => Math.round(i * (days.length - 1) / Math.max(1, ticks - 1))))
  return <div className="tu-plot" ref={group} role="group" aria-label="每日 Token 用量趋势"
    onKeyDown={event => moveUsageFocus(event, 1)}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(undefined) }}>
    <UsageDayPeek group={group} days={byDate} colors={colors} />
    <div className="tu-axis" aria-hidden><span>{formatTokens(maximum)}</span><span>{maximum > 1 ? formatTokens(maximum / 2) : ''}</span><span>0</span></div>
    {days.map((day, i) => (
      <button type="button" key={day.date} data-date={day.date} tabIndex={day.date === tabDay ? 0 : -1}
        aria-label={day.date + '，' + formatExactTokens(day.total) + ' Token'} aria-pressed={selected === day.date}
        onFocus={() => setFocused(day.date)} onClick={() => onSelect(day.date)}>
        <span className="tu-stack" data-used={day.total > 0} style={{ height: maximum ? day.total / maximum * 100 + '%' : 0 }}>
          {byModel && day.models?.length ? day.models.map(({ model, total }) =>
            <i key={model} data-model-id={model} style={{ flexGrow: total, background: colors.get(model) }} />)
            : TOKEN_KINDS.map(({ kind, color }) => <i key={kind} style={{ flexGrow: day[kind] ?? 0, background: color }} />)}
        </span>
        {tickIndices.has(i) && <span className="tu-tick">{formatDayLabel(day.date, today)}</span>}
      </button>
    ))}
    {!maximum && <span className="tu-plot-empty">这段时间暂无用量</span>}
  </div>
}

function DayModels({ day, colors, selected }: { day: UsageDay; colors: UsageColors; selected: boolean }): React.ReactElement {
  const rows = day.models ?? []
  return <div className="tu-day-models">
    <p>{selected ? '选中日' : '峰值日'}模型用量</p>
    {rows.slice(0, 4).map(({ model, total }) => <div key={model} data-model-id={model}>
      <span title={model}>{model}</span>
      <b>{formatTokens(total)}</b><small>{formatShare(total / day.total)}</small>
      <div aria-hidden="true"><i style={{ width: total / day.total * 100 + '%', background: colors.get(model) }} /></div>
    </div>)}
    {rows.length > 4 && <small>另有 {rows.length - 4} 个模型</small>}
  </div>
}

export function UsageCalendar({ report, selected, onSelect }: CalendarProps): React.ReactElement | null {
  const today = localDateKey(report.generatedAt)
  const [entryDay] = React.useState(selected)
  const [offset, setOffset] = React.useState(() => usagePageForDay(today, selected))
  const [view, setView] = React.useState<'trend' | 'calendar'>('calendar')
  const [breakdown, setBreakdown] = React.useState<'models' | 'kinds'>('models')
  const { days, page, lastPage, showHeatmap } = React.useMemo(() => usageWindow(report, offset, entryDay), [report, offset, entryDay])
  const calendar = showHeatmap && view === 'calendar'
  const colors = React.useMemo(() => usageColors(days), [days])
  const heatDays = React.useMemo(() => {
    if (!calendar) return []
    const level = heatScale(report.range === 'all' ? report.calendar : days)
    return days.map(day => ({ ...day, level: level(day.total) }))
  }, [days, calendar, report])
  if (report.range === 'today' || !days.length || (report.range === 'all' && !report.firstRecordAt && !entryDay)) return null
  const byModel = breakdown === 'models' && colors.size > 0
  const first = days[0]!.date, last = days.at(-1)!.date
  const peak = days[peakIndex(days.map(day => day.total))]
  const maximum = peak?.total ?? 0
  const scope = lastPage ? '本页' : rangeCopy(report.range).trendTitle
  const active = days.filter(day => day.total > 0).length
  const chosen = report.selectedDay?.date === selected ? report.selectedDay : undefined
  const reading = selected ? days.find(day => day.date === selected) : peak
  const leadingModel = chosen?.byModel[0]
  const contributors = leadingModel ? (chosen?.sessions ?? []).map(row => ({
    id: row.sessionId, title: row.title, total: row.models.find(m => m.modelId === leadingModel.modelId)?.total ?? 0,
  })).filter(row => row.total > 0).sort((a, b) => b.total - a.total).slice(0, 2) : []
  const short = calendar && days.length <= 77
  const showModels = short && !!reading?.models?.length
  const movePage = (next: number): void => {
    setOffset(next)
    if (selected) onSelect()
  }

  return <SettingsCard className="tu-calendar" divided={false}>
    <div className="tu-section-head">
      <div><h3>每日用量 <span>{lastPage ? '本页 ' + days.length + ' 天' : scope}</span></h3>
        <p>{first} — {last}{lastPage > 0 && ' · 本页 ' + formatExactTokens(days.reduce((sum, day) => sum + day.total, 0)) + ' Token'}</p>
      </div>
      {showHeatmap && <div className="tu-calendar-nav">
        {lastPage > 0 && <>
          <button type="button" aria-label="更早的日期" disabled={page === lastPage} onClick={() => movePage(page + 1)}><ChevronLeft size={15} /></button>
          <button type="button" aria-label="更晚的日期" disabled={!page} onClick={() => movePage(page - 1)}><ChevronRight size={15} /></button>
        </>}
        <SegmentedPills size="sm" ariaLabel="每日用量视图" options={views} value={view} onChange={setView} />
      </div>}
    </div>
    {!calendar && maximum > 0 && <div className="tu-series">
      {colors.size > 0 && <SegmentedPills size="sm" ariaLabel="用量分组" options={breakdowns} value={breakdown} onChange={setBreakdown} />}
      <div className="tu-series-labels" aria-label={byModel ? '模型图例' : 'Token 类型图例'}>
        {byModel ? <>
          {[...colors].slice(0, 4).map(([model, color]) => <span key={model}><i style={{ background: color }} /><span title={model}>{model}</span></span>)}
          {colors.size > 4 && <small>另 {colors.size - 4} 个</small>}
        </> : TOKEN_KINDS.map(({ kind, label, color }) => <span key={kind}><i style={{ background: color }} />{label}</span>)}
      </div>
    </div>}
    <div className="tu-calendar-body" key={view + page} data-compact={short}>
      {calendar ? <UsageHeatmap days={heatDays} today={today} colors={colors} selected={selected} onSelect={onSelect} />
        : <UsagePlot days={days} today={today} maximum={maximum} colors={colors} byModel={byModel} selected={selected} onSelect={onSelect} />}
      <div className="tu-calendar-reading" key={selected ?? 'peak'} aria-live="polite">
        {selected && !chosen ? <p>正在读取 {selected}…</p> : chosen ? <>
          <p>选中日 · {formatDayLong(chosen.date, today)}</p><strong>{formatTokens(chosen.totals.total)}</strong>
          <small>{formatExactTokens(chosen.totals.total)} Token</small>
          {leadingModel ? <>{!showModels && <><span>用量最多的模型</span><b>{leadingModel.modelId}</b><small>占当天 {formatShare(leadingModel.share)}</small></>}
            <div className="tu-contributors"><span>{showModels ? '首位模型的主要会话' : '该模型的主要会话'}</span>
              {contributors.map(row => <div key={row.id}><span>{row.title}</span><b>{formatTokens(row.total)}</b></div>)}
            </div>
          </> : <span>当天没有用量记录</span>}
        </> : peak ? <>
          <p>{scope}峰值 · {formatDayLong(peak.date, today)}</p>
          <strong>{formatTokens(maximum)}</strong><small>{formatExactTokens(maximum)} Token</small>
          <span>活跃 {active} 天</span>
          <button type="button" className="tu-link" onClick={() => onSelect(peak.date)}>查看峰值日 <span aria-hidden>→</span></button>
        </> : <><p>这段时间暂无用量记录</p>{calendar && <small>有新用量时，对应的日期会自动着色。</small>}</>}
      </div>
      {showModels && reading && <DayModels day={reading} colors={colors} selected={!!selected} />}
    </div>
  </SettingsCard>
}
