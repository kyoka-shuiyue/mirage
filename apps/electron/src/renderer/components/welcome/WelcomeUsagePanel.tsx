import * as React from 'react'
import { useSetAtom } from 'jotai'
import { ArrowUpRight, ChartNoAxesColumn, RefreshCw } from 'lucide-react'
import { requestedUsageDayAtom, settingsOpenAtom, settingsTabAtom } from '@/atoms/settings-tab'
import { formatExactTokens, formatHitRate, formatShare, formatTokens } from '../settings/token-usage-format'
import { SegmentedPills } from '../settings/primitives/SettingsSegmentedControl'
import { compactModelName } from '../chat/compact-model-name'
import { UsageHeatmap } from '../settings/UsageHeatmap'
import { usageColors } from '../settings/UsageDayPeek'
import { useWelcomeUsage } from './useWelcomeUsage'
import { recentModelUsage, type WelcomeUsage } from './welcome-usage'

interface CalendarProps {
  data: WelcomeUsage
  open: (date: string) => void
}

export function WelcomeCalendar({ data, open }: CalendarProps): React.ReactElement {
  const grid = React.useRef<HTMLDivElement>(null)
  const [weeks, setWeeks] = React.useState(53)
  React.useEffect(() => {
    const element = grid.current
    if (!element) return
    const measure = (): void => {
      const width = element.clientWidth - 21
      setWeeks(width >= 575 ? 53 : width >= 410 ? 35 : width >= 284 ? 26 : 17)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const days = React.useMemo(() => data.days.slice(-weeks * 7).filter(day => !day.future), [data, weeks])
  const colors = React.useMemo(() => usageColors(data.days), [data])
  return <div ref={grid} className="welcome-heat">
    <UsageHeatmap welcome days={days} today={data.today.date} colors={colors} onSelect={open} />
  </div>
}

export function WelcomeMetrics({ data }: { data: WelcomeUsage }): React.ReactElement {
  return (
    <dl className="welcome-metrics">
      <div><dt>今日用量</dt><dd>{formatTokens(data.today.total)}</dd></div>
      <div><dt>本周用量<small className="welcome-week-hint">周一至今</small></dt><dd>{formatTokens(data.weekTotal)}</dd></div>
      <div><dt>本周缓存命中</dt><dd>{formatHitRate(data.weekCacheRate ?? undefined)}</dd></div>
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
  const { data, error, loading, refresh } = useWelcomeUsage()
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
      <header className="welcome-usage-header">
        <h2><ChartNoAxesColumn size={17} strokeWidth={2.2} aria-hidden="true" />Token 用量</h2>
        <button type="button" className="welcome-usage-more" onClick={() => open()}>
          查看详情<ArrowUpRight size={14} aria-hidden="true" />
        </button>
      </header>
      {error && <div className="welcome-load-state" role="status">
        {error}{data && '，显示上次记录'}
        <button type="button" onClick={refresh}><RefreshCw size={13} />重试</button>
      </div>}
      {!data && loading && <div className="welcome-load-state" role="status">正在读取本机用量…</div>}
      {data && (data.activeDays
        ? <WelcomeMetrics data={data} />
        : <p className="welcome-load-state">最近 53 周还没有用量记录。产生用量后，日历会自动更新。</p>)}
      {data && <WelcomeCalendar data={data} open={open} />}
      {data && data.activeDays > 0 && <WelcomeModels data={data} />}
    </section>
  )
})
