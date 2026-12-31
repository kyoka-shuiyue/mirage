import * as React from 'react'
import { useSetAtom } from 'jotai'
import { ArrowLeft, ArrowUpRight, ChartNoAxesColumn, ChevronLeft, ChevronRight, RefreshCw, RotateCcw } from 'lucide-react'
import { requestedUsageDayAtom, settingsOpenAtom, settingsTabAtom } from '@/atoms/settings-tab'
import { formatExactTokens, formatHitRate, formatShare, formatTokens, TOKEN_KINDS } from '../settings/token-usage-format'
import { SegmentedPills } from '../settings/primitives/SettingsSegmentedControl'
import { compactModelName } from '../chat/compact-model-name'
import { UsageHeatmap } from '../settings/UsageHeatmap'
import { usageColors } from '../settings/UsageDayPeek'
import { useWelcomeUsage } from './useWelcomeUsage'
import {
  adjacentWelcomeDay, recentModelUsage, welcomeDaySelection, welcomeWeekCount, welcomeWindow,
  type TrendDay, type WelcomeUsage, type WelcomeUsageDay,
} from './welcome-usage'

interface CalendarProps {
  data: WelcomeUsage
  open: (date: string) => void
  updatingDay?: boolean
}

function UsageSparkline({ days }: { days: TrendDay[] }): React.ReactElement {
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

/** 旧报告可能只有总量。分类不完整时不要把缺项算作 0 或展示误导性的比例。 */
export function WelcomeDayBreakdown({ day }: { day: WelcomeUsageDay }): React.ReactElement {
  if (day.total === 0) return <p>这一天没有用量</p>
  const buckets = TOKEN_KINDS.map(item => ({ ...item, count: day[item.kind] }))
  if (buckets.some(({ count }) => count === undefined || !Number.isFinite(count) || count < 0)
    || buckets.reduce((sum, { count }) => sum + (count ?? 0), 0) !== day.total) {
    return <p>暂无分类明细</p>
  }
  return (
    <>
      <div className="welcome-day-strip" aria-hidden="true">
        {buckets.map(({ kind, color, count }) => <i key={kind} style={{ backgroundColor: color, flexGrow: count }} />)}
      </div>
      <dl>
        {buckets.map(({ kind, color, label, count }) => (
          <div key={kind}>
            <dt><i aria-hidden style={{ backgroundColor: color }} />{label}</dt>
            <dd>{formatExactTokens(count!)}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}

interface DayProps {
  day: WelcomeUsageDay
  trend: TrendDay[]
  today: string
  updatingDay: boolean
  showModels: () => void
  showToday: () => void
}

function WelcomeDay({ day, trend, today, updatingDay, showModels, showToday }: DayProps): React.ReactElement {
  // 连续选日沿用当前读法，返回模型占比后再选日从趋势开始。
  const [expanded, setExpanded] = React.useState(false)
  const regionId = React.useId()
  const date = new Date(day.date + 'T12:00:00')
  const total = expanded ? formatExactTokens(day.total) : formatTokens(day.total)
  return (
    <section className="welcome-inspection" aria-label="单日用量">
      <header>
        <h3><time dateTime={day.date}>{day.date.slice(0, 4) === today.slice(0, 4)
          ? (date.getMonth() + 1) + ' 月 ' + date.getDate() + ' 日'
          : day.date.replaceAll('-', '/')}</time></h3>
        <button type="button" className="welcome-return-models" onClick={showModels} aria-label="返回模型占比">
          <ArrowLeft size={13} aria-hidden />模型占比
        </button>
      </header>
      <div className="welcome-day-focus" data-detail={expanded}>
        <div className="welcome-day-readout">
          <strong aria-live="polite" aria-atomic="true" aria-label={day.date + '，' + formatExactTokens(day.total) + ' Token'}
            style={{ '--digits': total.length } as React.CSSProperties}>{total}</strong>
          <button type="button" className="welcome-day-switch" aria-expanded={expanded}
            aria-controls={regionId} onClick={() => setExpanded(value => !value)}>
            {expanded ? <><ChevronLeft size={12} aria-hidden />七天趋势</> : <>当日明细<ChevronRight size={12} aria-hidden /></>}
          </button>
        </div>
        <div id={regionId} className="welcome-day-content">
          {expanded ? (
            <div className="welcome-day-data" role="group" aria-label="当日 Token 分类" aria-live="polite">
              <WelcomeDayBreakdown day={day} />
            </div>
          ) : (
            <div className="welcome-day-trend">
              <UsageSparkline days={trend} />
              <div>
                <span>截至当日的 7 天趋势</span>
                {!updatingDay && day.date !== today && (
                  <button type="button" className="welcome-return-today" aria-label="回到今天的用量" onClick={showToday}>
                    <RotateCcw size={11} aria-hidden />今天
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

interface CalendarPosition {
  offset: number
  selected?: string
}

export function WelcomeCalendar({ data, open, updatingDay = false }: CalendarProps): React.ReactElement {
  const heat = React.useRef<HTMLDivElement>(null)
  const restoreFocus = React.useRef<string | undefined>(undefined)
  const [weeks, setWeeks] = React.useState(53)
  const [position, setPosition] = React.useState<CalendarPosition>({ offset: 0 })
  const { days, back, oldest } = React.useMemo(
    () => welcomeWindow(data, weeks, position.offset, position.selected), [data, weeks, position],
  )
  const { day, trend } = welcomeDaySelection(data, days, position.selected)
  const active = days.filter(item => item.total > 0).length
  const inspecting = position.selected === day.date
  const shortDate = (value: string): string => value.slice(5).replace('-', '/')
  const period = back ? shortDate(days[0]!.date) + ' – ' + shortDate(days.at(-1)!.date) : '近 ' + weeks + ' 周'

  React.useLayoutEffect(() => {
    const node = heat.current
    if (!node) return
    const resize = (): void => setWeeks(welcomeWeekCount(node.clientWidth))
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  React.useLayoutEffect(() => {
    const focus = restoreFocus.current
    if (!focus) return
    restoreFocus.current = undefined
    heat.current?.querySelector<HTMLButtonElement>('button[data-date="' + focus + '"]')?.focus({ preventScroll: true })
  }, [position])

  const select = React.useCallback((value: string): void => {
    setPosition({ offset: back, selected: value })
  }, [back])
  const showModels = (): void => {
    restoreFocus.current = day.date
    setPosition({ offset: back })
  }
  const changePage = (from: string, delta: -1 | 1): void => {
    const next = adjacentWelcomeDay(data, from, delta)
    if (!next) return
    restoreFocus.current = next
    setPosition({ offset: back + delta * 13, selected: next })
  }
  const turn = (delta: -1 | 1): void => {
    if (inspecting) changePage(day.date, delta)
    else setPosition({ offset: back + delta * 13 })
  }
  return (
    <div className="welcome-dates" onKeyDown={event => {
      if (inspecting && event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        event.stopPropagation()
        showModels()
      }
    }}>
      <div ref={heat} className="welcome-heat">
        <header className="welcome-usage-header">
          <h2><ChartNoAxesColumn size={17} strokeWidth={2.2} aria-hidden="true" />Token 用量</h2>
          <span className="welcome-period">{period}</span>
          <div className="welcome-calendar-actions">
            {weeks < 53 && <>
              <button type="button" disabled={oldest} aria-label="向前查看日历" onClick={() => turn(1)}>
                <ChevronLeft size={15} aria-hidden />
              </button>
              <button type="button" disabled={!back} aria-label="向后查看日历" onClick={() => turn(-1)}>
                <ChevronRight size={15} aria-hidden />
              </button>
            </>}
            <button type="button" className="welcome-usage-more" onClick={() => open(day.date)}
              aria-label={'查看 ' + day.date + ' 的用量详情'}>
              {inspecting ? '完整详情' : '查看详情'}<ArrowUpRight size={14} aria-hidden="true" />
            </button>
          </div>
        </header>
        <UsageHeatmap welcome days={days} today={updatingDay ? '' : data.today.date}
          selected={position.selected} onSelect={select} onChangePage={changePage}
          footer={<span className="welcome-active-days"><span>{period} · </span>{updatingDay ? '正在更新' : '活跃 ' + active + ' 天'}</span>} />
      </div>
      <div className="welcome-breakdown">
        {/* 日历和模型共用一块右栏。保留挂载，返回时仍是刚才选的 7 天或 30 天。 */}
        <div hidden={inspecting}><WelcomeModels data={data} /></div>
        {inspecting && (
          <WelcomeDay day={day} trend={trend} today={data.today.date} updatingDay={updatingDay}
            showModels={showModels} showToday={() => {
              restoreFocus.current = data.today.date
              setPosition({ offset: 0, selected: data.today.date })
            }} />
        )}
      </div>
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
        {data.activeDays > 0
          ? <WelcomeMetrics data={data} updatingDay={updatingDay} />
          : <p className="welcome-load-state">近期还没有用量记录。产生用量后，日历会自动更新。</p>}
      </>}
    </section>
  )
})
