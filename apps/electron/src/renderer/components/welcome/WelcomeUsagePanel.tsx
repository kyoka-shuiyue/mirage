import * as React from 'react'
import { useSetAtom } from 'jotai'
import { ArrowUpRight, ChartNoAxesColumn, RefreshCw, RotateCcw } from 'lucide-react'
import { requestedUsageDayAtom, settingsOpenAtom, settingsTabAtom } from '@/atoms/settings-tab'
import { formatExactTokens, formatHitRate, formatShare, formatTokens } from '../settings/token-usage-format'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { SegmentedPills } from '../settings/primitives/SettingsSegmentedControl'
import { compactModelName } from '../chat/compact-model-name'
import { UsageHeatmap } from '../settings/UsageHeatmap'
import { usageColors } from '../settings/UsageDayPeek'
import { useWelcomeUsage } from './useWelcomeUsage'
import {
  adjacentWelcomeDay, recentModelUsage, welcomeCalendarPages, welcomeDaySelection, welcomePeriod,
  type WelcomeUsage, type WelcomeUsageDay,
} from './welcome-usage'

interface CalendarProps {
  data: WelcomeUsage
  open: (date: string) => void
  updatingDay?: boolean
}

function UsageSparkline({ days }: { days: WelcomeUsageDay[] }): React.ReactElement {
  const gradientId = React.useId()
  const peak = Math.max(1, ...days.map(day => day.total))
  const points = days.map(({ total }, index) => ({
    x: 5 + index * 28,
    y: 40 - 35 * total / peak,
  }))
  const end = points.at(-1)!
  // 每段控制点都落在两端读数之间，峰谷不会超出实际数据。零用量保留平线。
  const path = points.map(({ x, y }, i) => i === 0
    ? `M ${x} ${y}`
    : `C ${x - 14} ${points[i - 1]!.y} ${x - 14} ${y} ${x} ${y}`).join(' ')
  return (
    <svg className="welcome-trend" viewBox="0 0 178 45" role="img"
      aria-label={'截至所选日近 7 天的用量，' + days.map(day => day.date + ' ' + formatExactTokens(day.total)).join('，')}>
      <defs>
        <linearGradient id={gradientId} x1="0" y1="4" x2="0" y2="40" gradientUnits="userSpaceOnUse">
          <stop stopColor="currentColor" stopOpacity=".14" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".008" />
        </linearGradient>
      </defs>
      <path d={path + ' L ' + end.x + ' 40 H 5 Z'} fill={'url(#' + gradientId + ')'} />
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
      <circle cx={end.x} cy={end.y} r="3.5" fill="currentColor" />
    </svg>
  )
}

export function WelcomeCalendar({ data, open, updatingDay = false }: CalendarProps): React.ReactElement {
  const [page, setPage] = React.useState(0)
  const [selected, setSelected] = React.useState<string>()
  const periods = React.useMemo(() => welcomeCalendarPages.map(index => welcomePeriod(data, index)), [data])
  const days = periods[page]!
  const { day, trend } = welcomeDaySelection(data, days, selected)
  const date = new Date(day.date + 'T12:00:00')
  const label = (d: WelcomeUsageDay): string => d.date.slice(5).replace('-', '/')
  const active = days.filter(item => item.total > 0).length
  const calendar = React.useRef<HTMLDivElement>(null)
  const restoreFocus = React.useRef(false)
  const jump = (targetPage: number, targetDay: string): void => {
    restoreFocus.current = true
    setPage(targetPage)
    setSelected(targetDay)
  }
  React.useLayoutEffect(() => {
    if (!restoreFocus.current) return
    restoreFocus.current = false
    calendar.current?.querySelector<HTMLButtonElement>('button[data-date][aria-pressed="true"]')?.focus({ preventScroll: true })
  }, [page, day.date])
  const changePage = (date: string, delta: -1 | 1): void => {
    const next = adjacentWelcomeDay(periods, page, date, delta)
    if (next) jump(next.page, next.date)
  }
  return (
    <div ref={calendar} className="welcome-dates">
      <div className="welcome-heat">
        <header className="welcome-usage-header">
          <h2><ChartNoAxesColumn size={17} strokeWidth={2.2} aria-hidden="true" />Token 用量</h2>
          <Select value={String(page)} onValueChange={value => { setPage(Number(value)); setSelected(undefined) }}>
            <SelectTrigger className="welcome-range" aria-label="日历时间范围">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {periods.map((period, i) => (
                <SelectItem key={i} value={String(i)}>
                  {i === 0 ? '近 13 周' : label(period[0]!) + ' – ' + label(period.at(-1)!)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </header>
        <UsageHeatmap welcome days={days} today={updatingDay ? '' : data.today.date} selected={day.date}
          onSelect={setSelected} onChangePage={changePage} />
      </div>
      <section className="welcome-inspection" aria-label="单日用量">
        <header>
          <span className="welcome-active-days">{updatingDay ? '正在更新' : '活跃 ' + active + ' 天'}</span>
          <button type="button" className="welcome-usage-more" onClick={() => open(day.date)}
            aria-label={'查看 ' + day.date + ' 的用量详情'}>
            查看详情<ArrowUpRight size={14} aria-hidden="true" />
          </button>
        </header>
        <div aria-live="polite" aria-atomic="true" className="welcome-day-readout">
          <time dateTime={day.date}>{day.date.slice(0, 4) === data.today.date.slice(0, 4)
            ? (date.getMonth() + 1) + ' 月 ' + date.getDate() + ' 日'
            : day.date.replaceAll('-', '/')}</time>
          <strong aria-label={formatExactTokens(day.total) + ' Token'}>{formatTokens(day.total)}</strong>
          <span className="welcome-day-caption">
            当日用量
            {!updatingDay && day.date !== data.today.date && (
              <button type="button" className="welcome-return-today" aria-label="回到今天的用量"
                onClick={() => jump(0, data.today.date)}>
                <RotateCcw size={11} aria-hidden />今天
              </button>
            )}
          </span>
        </div>
        <div className="welcome-day-trend">
          <UsageSparkline days={trend} />
          <span>截至当日的 7 天趋势</span>
        </div>
      </section>
    </div>
  )
}

export function WelcomeMetrics({ data, updatingDay = false }: { data: WelcomeUsage; updatingDay?: boolean }): React.ReactElement {
  return (
    <dl className="welcome-metrics">
      <div>
        <dt>{updatingDay ? <time dateTime={data.today.date}>{data.today.date.slice(5).replace('-', '/')} 用量</time> : '今日用量'}</dt>
        <dd>{formatTokens(data.today.total)}</dd>
      </div>
      <div>
        <dt>{updatingDay ? '当周用量' : '本周用量'}<small className="welcome-week-hint">{updatingDay ? '截至当日' : '周一至今'}</small></dt>
        <dd>{formatTokens(data.weekTotal)}</dd>
      </div>
      <div><dt>{updatingDay ? '当周缓存命中' : '本周缓存命中'}</dt><dd>{formatHitRate(data.weekCacheRate ?? undefined)}</dd></div>
      <div><dt>连续活跃</dt><dd>{data.streak}<small>天</small></dd></div>
    </dl>
  )
}

const spans = [{ value: 'week', label: '7 天' }, { value: 'month', label: '30 天' }] as const

export function WelcomeModels({ data }: { data: WelcomeUsage }): React.ReactElement {
  const [range, setRange] = React.useState<'week' | 'month'>('week')
  const span = range === 'week' ? 7 : 30
  const { total, top } = React.useMemo(() => recentModelUsage(data.days, span), [data, span])
  const colors = React.useMemo(() => usageColors(data.days), [data])
  return (
    <section className="welcome-models" aria-label="模型用量占比前三">
      <div className="flex items-center justify-between gap-2">
        <h3>模型占比</h3>
        <SegmentedPills size="sm" options={spans} value={range} onChange={setRange} ariaLabel="模型占比时间范围" />
      </div>
      <div aria-live="polite">
        {top.length === 0
          ? <p>{total > 0 ? '暂无分模型明细' : `近 ${span} 天没有用量`}</p>
          : top.map(({ model, count, share }) => (
            <div className="welcome-model" key={model} aria-label={`${model}，${formatExactTokens(count)} Token，${formatShare(share)}`}>
              <span>{compactModelName(model)}</span>
              <b>{formatShare(share)}</b>
              <div aria-hidden><i style={{ backgroundColor: colors.get(model), transform: `scaleX(${share})` }} /></div>
            </div>
          ))}
      </div>
    </section>
  )
}

export const WelcomeUsagePanel = React.memo(function WelcomeUsagePanel(): React.ReactElement {
  const { data: current, previousDay, error, loading, refresh } = useWelcomeUsage()
  // 保留完整日历的高度，避免午夜短暂换成加载卡片，把正在输入的草稿往下推。
  const data = current ?? previousDay
  const updatingDay = previousDay !== undefined
  const setTab = useSetAtom(settingsTabAtom)
  const setOpen = useSetAtom(settingsOpenAtom)
  const setDay = useSetAtom(requestedUsageDayAtom)
  const open = React.useCallback((date?: string): void => {
    setDay(date)
    setTab('token-usage')
    setOpen(true)
  }, [setDay, setTab, setOpen])
  return (
    <section className="welcome-usage" aria-label="Token 用量" aria-busy={loading}>
      {!data && <header className="welcome-usage-header">
        <h2><ChartNoAxesColumn size={17} strokeWidth={2.2} aria-hidden="true" />Token 用量</h2>
        <button type="button" className="welcome-usage-more" onClick={() => open()}>
          查看详情<ArrowUpRight size={14} aria-hidden="true" />
        </button>
      </header>}
      {error && <div className="welcome-load-state" role="status">
        {error}{data && '，显示上次记录'}
        <button type="button" onClick={refresh}><RefreshCw size={13} />重试</button>
      </div>}
      {!data && loading && <div className="welcome-load-state" role="status">正在读取本机用量…</div>}
      {data && <>
        <WelcomeCalendar key={data.today.date} data={data} open={open} updatingDay={updatingDay} />
        <WelcomeModels data={data} />
        {data.activeDays > 0
          ? <WelcomeMetrics data={data} updatingDay={updatingDay} />
          : <p className="welcome-load-state">近期还没有用量记录。产生用量后，日历会自动更新。</p>}
      </>}
    </section>
  )
})
