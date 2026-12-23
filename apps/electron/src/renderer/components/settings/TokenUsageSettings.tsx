import * as React from 'react'
import { useAtom } from 'jotai'
import { requestedUsageDayAtom } from '@/atoms/settings-tab'
import { RefreshCw, X } from 'lucide-react'
import type { TokenModelPrice, TokenUsageRange, TokenUsageReport } from '@proma/shared'
import { Button } from '@/components/ui/button'
import { useOpenSession } from '@/hooks/useOpenSession'
import { SettingsCard, SegmentedPills } from './primitives'
import { usageRangeForDay } from './token-usage-calendar'
import { UsageCalendar } from './TokenUsageTrend'
import { UsageModels } from './TokenUsageModels'
import { UsageSessions } from './TokenUsageSessions'
import { periodNames, TokenUsageOverview } from './TokenUsageOverview'
import { formatClock, formatExactTokens, localDateKey, RANGE_OPTIONS } from './token-usage-format'
import './token-usage-dashboard.css'

const rankTabs = [{ value: 'sessions', label: '会话' }, { value: 'models', label: '模型与单价' }] as const

export function TokenUsageSettings(): React.ReactElement {
  const openSession = useOpenSession()
  const [requestedDay, setRequestedDay] = useAtom(requestedUsageDayAtom)
  const [range, setRange] = React.useState<TokenUsageRange>(() => usageRangeForDay(requestedDay))
  const [day, setDay] = React.useState(requestedDay)
  const dashboard = React.useRef<HTMLDivElement>(null)
  const jumpTo = React.useRef(requestedDay)
  React.useEffect(() => {
    if (requestedDay) setRequestedDay(undefined)
  }, [requestedDay, setRequestedDay])
  const [tab, setTab] = React.useState<'sessions' | 'models'>(requestedDay ? 'models' : 'sessions')
  const [snapshot, setReport] = React.useState<TokenUsageReport>()
  const [revision, refresh] = React.useReducer((n: number) => n + 1, 0)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [notice, setNotice] = React.useState('')
  React.useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    window.electronAPI.getTokenUsageReport(range, day).then(next => {
      if (active) setReport(next)
    }).catch((e: unknown) => {
      if (active) setError(e instanceof Error ? e.message : '用量读取失败')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [range, day, revision])
  const selectRange = (next: TokenUsageRange): void => { setRange(next); setDay(undefined); setNotice('') }
  const selectDay = (date?: string): void => {
    setDay(date)
    setTab(date ? 'models' : 'sessions')
    setNotice('')
  }
  const save = async (model: string, price: TokenModelPrice): Promise<void> => {
    await window.electronAPI.setTokenModelPrice(model, price)
    setNotice(model + ' 单价已保存')
    refresh()
  }
  const report = snapshot?.range === range ? snapshot : undefined
  const matched = report && report.selectedDay?.date === day
  const data = day ? report?.selectedDay : report
  React.useLayoutEffect(() => {
    if (!jumpTo.current || !matched || day !== jumpTo.current) return
    const heading = dashboard.current?.querySelector('.tu-ranking .tu-section-head')
    if (heading && heading.getBoundingClientRect().bottom > window.innerHeight - 100) {
      heading.scrollIntoView({ block: 'center' })
    }
    jumpTo.current = undefined
  }, [day, matched])
  return <div ref={dashboard} className="tu-dashboard" data-testid="token-usage">
    <header className="tu-page-head">
      <div><h2>Token 用量</h2><p>{report && range === 'all' && report.firstRecordAt ? localDateKey(report.firstRecordAt) + ' 至今' : '本机记录'}
        {report && range !== 'today' && ' · ' + report.activeDays + ' 个活跃日'}
        {report && ' · 更新于 ' + formatClock(report.generatedAt)}
        <button className="tu-refresh" aria-label="刷新用量" disabled={loading} onClick={refresh}><RefreshCw className={loading ? "motion-safe:animate-spin" : ""} size={14} /></button></p></div>
      <SegmentedPills options={RANGE_OPTIONS} value={range} onChange={selectRange} ariaLabel="时间范围" size="sm" className="tu-periods" />
    </header>
    {error && <div className="tu-error" role="alert">{error}<Button size="sm" variant="outline" onClick={refresh}>重新读取</Button></div>}
    {!report && !error && <p role="status" className="tu-empty">正在汇总{periodNames[range]}用量…</p>}
    {report && <div className="tu-sections" aria-busy={loading}>
      <TokenUsageOverview report={report} />
      <UsageCalendar key={report.range} report={report} selected={error && !matched ? undefined : day} onSelect={date => selectDay(date === day ? undefined : date)} />
      <SettingsCard className="tu-ranking" divided={false}>
        <div className="tu-section-head"><div><h3>{day ? '单日排行' : range === 'today' ? '今日排行' : '周期排行'}</h3><p>{day ?? periodNames[range]}
          {matched && data && ' · ' + formatExactTokens(data.totals.total) + ' Token'}</p></div>
          <SegmentedPills options={rankTabs} value={tab} onChange={setTab} ariaLabel="排行对象" size="sm" /></div>
        {day && <button className="tu-clear" onClick={() => selectDay()}><X size={12} />返回{periodNames[range]}的排行</button>}
        {notice && <p className="tu-notice" role="status">{notice}</p>}
        {!matched || !data ? <p className="tu-empty">{error ? '用量明细读取失败' : '正在读取明细…'}</p> : !data.totals.records ?
          <p className="tu-empty">{day ? '当天没有用量记录' : '这个周期还没有用量记录'}{!day && range !== 'all' && <button className="tu-link" onClick={() => selectRange('all')}>查看全部</button>}</p>
          : tab === 'models' ? <UsageModels key={(day ?? range) + '-models'} rows={data.byModel} save={save} />
            : <UsageSessions key={day ?? range} total={data.totals.total} rows={data.sessions} open={s => openSession(s.kind, s.sessionId, s.title)} />}
      </SettingsCard>
      <details className="tu-method"><summary>统计口径与单价</summary>
        <p>平时取过去 13 周内有用量的完整日期（本次 {report.baseline.activeDays} 天）。日用量与已计价日费用取中位数。多日周期按活跃日均值与平时比较；今天按截至目前的累计量比较。</p>
        <p>近 7 天显示趋势，近 30 天和更长的记录可切换热力图。趋势可按模型或 Token 类型分组。悬停或用方向键查看每天的模型和用量，点选日期可固定当天排行。命中率 = 缓存读取 ÷（普通输入 + 缓存读取 + 缓存写入），先汇总再相除。集中时长累加同日间隔不超过 30 分钟的相邻调用，再取中位数。本次有 {report.baseline.durationDays} 天可估时；缺少原始时刻的记录不参与估时。</p>
        <p>费用仅含能计价的模型，使用当前四项基础单价重算历史。内置价目 {report.pricingVersion}；自定义价格保存在本机。缺少用量回执的历史消息不计入。</p>
      </details>
    </div>}
  </div>
}
