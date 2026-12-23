import * as React from 'react'
import { Database, Layers3, MessagesSquare, Wallet } from 'lucide-react'
import type { TokenUsageReport } from '@proma/shared'
import { SettingsCard } from './primitives'
import { TokenBreakdown } from './TokenUsageParts'
import {
  allModelsUnpriced, cacheHitRate, formatCost, formatExactTokens, formatPercentChange,
  formatShare, formatTokens, percentChange, RANGE_OPTIONS,
} from './token-usage-format'

export const periodNames = Object.fromEntries(RANGE_OPTIONS.map(({ value, label }) => [value, label]))

function compare(value: number, usual?: number): string {
  const diff = percentChange(value, usual)
  if (!diff) return usual === 0 ? '平时为零' : '暂无可比数据'
  if (diff.direction === 'flat') return '与平时持平'
  return (diff.direction === 'up' ? '比平时多 ' : '比平时少 ') + formatPercentChange(diff)
}

function minutesText(value: number): string {
  if (value < 1) return '不足 1 分钟'
  return value < 60 ? Math.round(value) + ' 分钟' : (value / 60).toFixed(1) + ' 小时'
}

export function TokenUsageOverview({ report }: { report: TokenUsageReport }): React.ReactElement {
  const { range, totals, baseline, activeDays, pricedActiveDays, byModel } = report
  const avg = totals.total / Math.max(activeDays, 1)
  const hit = cacheHitRate(totals)
  const delta = hit !== undefined && baseline.hitRate !== undefined ? Math.round((hit - baseline.hitRate) * 1000) / 10 : undefined
  const missing = totals.unpricedModels
  const unpriced = allModelsUnpriced(byModel)
  return <SettingsCard className="tu-overview" divided={false}>
    <div className="tu-figures">
      <div>
        <span><Database />{periodNames[range]}用量</span>
        <strong data-testid="token-hero-total">{formatTokens(totals.total)}</strong>
        <small>{formatExactTokens(totals.total)} Token</small>
      </div>
      <div>
        <span><Wallet />{missing && !unpriced ? '已计价部分' : '估算费用'}</span>
        <strong data-testid="token-cost">{formatCost(unpriced ? undefined : totals.cost)}</strong>
        <small>{missing ? missing + ' 个模型未计价' : '美元 · 按当前单价'}</small>
      </div>
      <div>
        <span><Layers3 />缓存命中率</span>
        <strong data-testid="token-hit">{hit === undefined ? '—' : formatShare(hit)}</strong>
        <small data-testid="token-hit-comparison">{delta === undefined ? '暂无可比数据' : !delta ? '与平时持平'
          : (delta > 0 ? '比平时高 ' : '比平时低 ') + Math.abs(delta) + ' 个百分点'}</small>
      </div>
      <div>
        <span><MessagesSquare />会话数</span>
        <strong>{formatExactTokens(totals.sessions)}</strong>
        <small>{byModel.length} 个模型 · {formatExactTokens(totals.records)} 次调用</small>
      </div>
    </div>
    <TokenBreakdown counts={totals} />
    <div className="tu-usual" data-testid="token-compare">
      <span>{range === 'today' ? '今日累计' : '活跃日均 ' + formatTokens(avg)} <b>{activeDays ? compare(avg, baseline.dailyTokens) : '暂无用量'}</b></span>
      {baseline.dailyTokens !== undefined && <span>平时日用 <b>{formatTokens(baseline.dailyTokens)}</b></span>}
      {baseline.hitRate !== undefined && <span>平时命中 <b>{formatShare(baseline.hitRate)}</b></span>}
      {baseline.minutes !== undefined && <span>平时集中使用 <b>{minutesText(baseline.minutes)}</b></span>}
      {pricedActiveDays > 0 && baseline.dailyCost !== undefined && <span>已计价日均费用 <b>{compare(totals.cost / pricedActiveDays, baseline.dailyCost)}</b></span>}
    </div>
  </SettingsCard>
}
