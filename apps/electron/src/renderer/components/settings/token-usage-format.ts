/**
 * Token 用量页的展示计算：数字/成本/百分比格式化、同期对比、趋势柱高与会话内模型占比。纯函数，不依赖 DOM。
 */

import type { TokenUsageModelRow, TokenUsageRange, TokenUsageSessionRow } from '@proma/shared'

export interface TokenBuckets {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export type TokenKind = keyof TokenBuckets

export const TOKEN_KINDS: readonly { kind: TokenKind; label: string; color: string }[] = [
  { kind: 'input', label: '普通输入', color: 'var(--token-input)' },
  { kind: 'output', label: '输出', color: 'var(--token-output)' },
  { kind: 'cacheRead', label: '缓存读取', color: 'var(--token-read)' },
  { kind: 'cacheWrite', label: '缓存写入', color: 'var(--token-write)' },
]

// ===== 数字格式 =====

const COMPACT_UNITS: readonly { size: number; suffix: string }[] = [
  { size: 1_000, suffix: 'K' },
  { size: 1_000_000, suffix: 'M' },
  { size: 1_000_000_000, suffix: 'B' },
]

/** 1234 → 1.2K；999_999 → 1.0M；1_234_567_890 → 1.2B；小于 1000 原样输出。K/M/B 统一保留 1 位小数，便于列对齐。 */
export function formatTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value < 999.5) return String(Math.round(value))
  for (const { size, suffix } of COMPACT_UNITS) {
    const scaled = Math.round((value / size) * 10) / 10
    // 四舍五入后凑满 1000 时进位到下一个单位，避免出现 1000.0K
    if (scaled < 1_000 || suffix === 'B') return `${scaled.toFixed(1)}${suffix}`
  }
  return String(Math.round(value))
}

/** 精确值，带千分位：1234567 → 1,234,567。用于悬浮提示。 */
export function formatExactTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  return Math.round(value).toLocaleString('en-US')
}

/** 估算成本（美元）：1.234 → $1.23；不足 1 分 → <$0.01；缺省表示该模型没有单价。 */
export function formatCost(cost: number | undefined): string {
  if (cost === undefined || !Number.isFinite(cost)) return '未计价'
  if (cost <= 0) return '$0.00'
  if (cost < 0.01) return '<$0.01'
  return `$${cost.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** 占比文本：0.3123 → 31.2%；极小但非零 → <0.1%。 */
export function formatShare(share: number): string {
  if (!Number.isFinite(share) || share <= 0) return '0%'
  const percent = share * 100
  if (percent < 0.1) return '<0.1%'
  if (percent >= 99.95) return '100%'
  return `${percent.toFixed(1)}%`
}

// ===== 同期对比 =====

export type ChangeDirection = 'up' | 'down' | 'flat'

export interface PercentChange {
  direction: ChangeDirection
  /** 变化幅度的绝对值，单位 %（12.3 表示 12.3%） */
  percent: number
}

/** 相对上一周期的变化。上一周期缺失或为 0 时无法给出百分比，返回 undefined（界面隐藏）。 */
export function percentChange(current: number, previous: number | undefined): PercentChange | undefined {
  if (previous === undefined || !Number.isFinite(previous) || previous <= 0) return undefined
  if (!Number.isFinite(current)) return undefined
  const percent = ((current - previous) / previous) * 100
  if (Math.abs(percent) < 0.05) return { direction: 'flat', percent: 0 }
  return { direction: percent > 0 ? 'up' : 'down', percent: Math.abs(percent) }
}

/** 12.34 → 12.3%；1264.1 → 1,264%（千分位以上不再保留小数）；持平 → 持平。 */
export function formatPercentChange(change: PercentChange): string {
  if (change.direction === 'flat') return '持平'
  if (change.percent >= 1_000) return `${Math.round(change.percent).toLocaleString('en-US')}%`
  return `${change.percent.toFixed(1)}%`
}

// ===== 时间范围文案 =====

export const RANGE_OPTIONS: readonly { value: TokenUsageRange; label: string }[] = [
  { value: 'today', label: '今天' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'all', label: '全部' },
]

export interface RangeCopy {
  /** 总量卡的小标题 */
  heroLabel: string
  /** 对比行的后缀；全部时没有对比 */
  compareLabel?: string
  /** 周期标题。全部记录翻页时另标明可见日期。 */
  trendTitle: string
  /** 空状态提示 */
  emptyText: string
}

export function rangeCopy(range: TokenUsageRange): RangeCopy {
  switch (range) {
    case 'today':
      return { heroLabel: '今天用了多少', compareLabel: '较昨日同期', trendTitle: '今天', emptyText: '这个时间范围还没有用量记录' }
    case '7d':
      return { heroLabel: '近 7 天用了多少', compareLabel: '较前 7 天', trendTitle: '近 7 天', emptyText: '这个时间范围还没有用量记录' }
    case '30d':
      return { heroLabel: '近 30 天用了多少', compareLabel: '较前 30 天', trendTitle: '近 30 天', emptyText: '这个时间范围还没有用量记录' }
    case 'all':
      return { heroLabel: '累计用了多少', trendTitle: '全部', emptyText: '这个时间范围还没有用量记录' }
  }
}

// ===== 日期与时间 =====

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** 本地日期键 YYYY-MM-DD，与后端 daily[].date 一致。 */
export function localDateKey(timestamp: number): string {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function parseDateKey(dateKey: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  if (!match) return undefined
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

/** 柱子下方的短标签：今天 / 昨天 / 10/16。 */
export function formatDayLabel(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return '今天'
  const date = parseDateKey(dateKey)
  const today = parseDateKey(todayKey)
  if (!date) return dateKey
  if (today && Math.round((today.getTime() - date.getTime()) / 86_400_000) === 1) return '昨天'
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())}`
}

/** 提示与明细里的完整日期：10 月 16 日 周五（今天 / 昨天会注明）。 */
export function formatDayLong(dateKey: string, todayKey: string): string {
  const date = parseDateKey(dateKey)
  if (!date) return dateKey
  const base = `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${WEEKDAYS[date.getDay()]}`
  if (dateKey === todayKey) return `${base}（今天）`
  return base
}

/** 14:05 */
export function formatClock(timestamp: number): string {
  const date = new Date(timestamp)
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 2026-11-07 14:05 */
export function formatDateTime(timestamp: number): string {
  return `${localDateKey(timestamp)} ${formatClock(timestamp)}`
}

/** 小时区间：14 → 14:00–15:00。 */
export function formatHourRange(hour: number): string {
  return `${pad(hour)}:00–${pad(hour + 1)}:00`
}

/** 相对时间：刚刚 / 12 分钟前 / 3 小时前 / 昨天 / 5 天前 / 日期。 */
export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const diff = Math.max(0, now - timestamp)
  const minute = 60_000
  if (diff < minute) return '刚刚'
  if (diff < 60 * minute) return `${Math.floor(diff / minute)} 分钟前`
  if (diff < 24 * 60 * minute) return `${Math.floor(diff / (60 * minute))} 小时前`
  const days = Math.floor(diff / (24 * 60 * minute))
  if (days === 1) return '昨天'
  if (days < 30) return `${days} 天前`
  return localDateKey(timestamp)
}

// ===== 四类占比 =====

export function sumBuckets(buckets: TokenBuckets): number {
  return buckets.input + buckets.output + buckets.cacheRead + buckets.cacheWrite
}

/** 各类占总量的比例（0–1）；总量为 0 时全部为 0。 */
export function bucketShares(buckets: TokenBuckets): Record<TokenKind, number> {
  const total = sumBuckets(buckets)
  const share = (value: number): number => (total > 0 ? value / total : 0)
  return { input: share(buckets.input), output: share(buckets.output), cacheRead: share(buckets.cacheRead), cacheWrite: share(buckets.cacheWrite) }
}

/** 输入侧中命中缓存的比例：cacheRead / (input + cacheRead + cacheWrite)。无输入时为 undefined。 */
export function cacheHitRate(buckets: TokenBuckets): number | undefined {
  const inputSide = buckets.input + buckets.cacheRead + buckets.cacheWrite
  return inputSide > 0 ? buckets.cacheRead / inputSide : undefined
}

/** 命中率文本：97.1%；接近 100% 时不带小数。 */
export function formatHitRate(rate: number | undefined): string {
  if (rate === undefined) return '—'
  return `${(rate * 100).toFixed(rate >= 0.995 ? 0 : 1)}%`
}

// ===== 趋势柱高 =====

export type TrendMetric = 'tokens' | 'cost'

/** 取趋势点在当前维度下的数值。 */
export function trendValue(point: { total: number; cost: number }, metric: TrendMetric): number {
  return metric === 'cost' ? point.cost : point.total
}

/**
 * 把一组数值换算成 0–1 的柱高比例（相对最大值）。
 * 有数据但很小的柱子至少保留 minRatio，避免被看成空白；全 0 或非法值时一律 0。
 */
export function barRatios(values: readonly number[], minRatio = 0.04): number[] {
  const max = values.reduce((acc, value) => (Number.isFinite(value) && value > acc ? value : acc), 0)
  if (max <= 0) return values.map(() => 0)
  return values.map((value) => {
    if (!Number.isFinite(value) || value <= 0) return 0
    return Math.max(minRatio, value / max)
  })
}

/** 平均值（含 0 的天）；空数组或全是非法值时为 0。 */
export function average(values: readonly number[]): number {
  const valid = values.filter((value) => Number.isFinite(value) && value > 0)
  if (valid.length === 0) return 0
  return valid.reduce((sum, value) => sum + value, 0) / values.length
}

/** 最大值所在下标；全部为 0 时返回 -1。并列时取最近的一个。 */
export function peakIndex(values: readonly number[]): number {
  let best = -1
  let bestValue = 0
  values.forEach((value, index) => {
    if (Number.isFinite(value) && value > 0 && value >= bestValue) {
      best = index
      bestValue = value
    }
  })
  return best
}

// ===== 模型与会话 =====

/** 没有单价的模型（cost 缺省）。 */
export function unpricedModelIds(rows: readonly TokenUsageModelRow[]): string[] {
  return rows.filter((row) => row.cost === undefined).map((row) => row.modelId)
}

/** 全部模型都没有单价时，总成本没有意义，界面显示「未计价」而不是 $0.00。 */
export function allModelsUnpriced(rows: readonly TokenUsageModelRow[]): boolean {
  return rows.length > 0 && rows.every((row) => row.cost === undefined)
}

/** 会话内各模型的占比按「该会话总量」重新计算，避免沿用全局占比。按用量降序。 */
export function sessionModelRows(session: Pick<TokenUsageSessionRow, 'total' | 'models'>): TokenUsageModelRow[] {
  const total = session.total > 0 ? session.total : session.models.reduce((sum, row) => sum + row.total, 0)
  return [...session.models]
    .sort((a, b) => b.total - a.total)
    .map((row) => ({ ...row, share: total > 0 ? row.total / total : 0 }))
}

/** 会话副标题里的模型摘要：最多两个，其余折叠成「+N」。 */
export function summarizeModelIds(models: readonly { modelId: string }[], limit = 2): string {
  if (models.length === 0) return ''
  const names = models.slice(0, limit).map((row) => row.modelId)
  const rest = models.length - names.length
  return rest > 0 ? `${names.join('、')} +${rest}` : names.join('、')
}
