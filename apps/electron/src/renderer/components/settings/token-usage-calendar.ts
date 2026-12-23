import type { TokenUsageCalendarDay, TokenUsageRange, TokenUsageReport } from '@proma/shared'
import { localDateKey } from './token-usage-format'

export type HeatLevel = 0 | 1 | 2 | 3 | 4 | 5

/** 让极少数大调用不至于压平所有常用日期。空白格专属于零用量。 */
export function heatScale(days: readonly TokenUsageCalendarDay[]): (total: number) => HeatLevel {
  const values = days.map(day => day.total).filter(n => n > 0).sort((a, b) => a - b)
  // 样本不足 20 天时，向上取整的 P95 就是最大值。只要有足够可比日，排除单次异常峰值。
  const ceiling = values[values.length < 5 ? values.length - 1 : Math.floor((values.length - 1) * .95)] ?? 1
  return total => total > 0 ? Math.min(5, Math.ceil(5 * Math.sqrt(total / ceiling))) as HeatLevel : 0
}

// 输入已经是本地自然日。只按年月日算序号，跨夏令时也不丢格或重复。
const dayNumber = (key: string): number => Date.parse(key + 'T00:00:00Z') / 86_400_000
const dateKey = (n: number): string => new Date(n * 86_400_000).toISOString().slice(0, 10)
export const mondayOffset = (key: string): number => (new Date(key + 'T12:00:00').getDay() + 6) % 7

export function usageRangeForDay(date?: string, now = Date.now()): TokenUsageRange {
  if (!date) return 'today'
  return dayNumber(localDateKey(now)) - dayNumber(date) < 30 ? '30d' : 'all'
}

const pageDays = 26 * 7
function latestPageStart(today: string): number {
  return dayNumber(today) - mondayOffset(today) - (pageDays - 7)
}

export function usagePageForDay(today: string, date?: string): number {
  return date ? Math.max(0, Math.ceil((latestPageStart(today) - dayNumber(date)) / pageDays)) : 0
}

interface UsageWindow {
  days: TokenUsageCalendarDay[]
  page: number
  lastPage: number
  showHeatmap: boolean
}

/** 近 7/30 天只读该周期。全部记录按 26 周翻页，热力图和趋势共用同一组自然日。 */
export function usageWindow(report: TokenUsageReport, page = 0, entryDay?: string): UsageWindow {
  const today = localDateKey(report.generatedAt)
  const calendar = new Map(report.calendar.map(day => [day.date, day]))
  if (report.range !== 'all') {
    // 旧协议的 today.daily 同时带前六天，不让它们进入今日视图。
    const days = report.daily.slice(report.range === 'today' ? -1 : report.range === '7d' ? -7 : -30)
      .map(day => ({ ...day, models: calendar.get(day.date)?.models }))
    return { days, page: 0, lastPage: 0, showHeatmap: report.range === '30d' }
  }
  const first = report.firstRecordAt ? localDateKey(report.firstRecordAt) : report.calendar[0]?.date ?? today
  // 从欢迎页进入时，即使点到首条记录之前的空格，也保留对应日期及其位置。
  const start = entryDay && entryDay < first ? entryDay : first
  // 最早一页不足 30 天时并入前一页，避免只剩一列或一个孤立日期。
  const lastPage = usagePageForDay(today, dateKey(dayNumber(start) + 29))
  const current = Math.min(lastPage, Math.max(0, page))
  const monday = latestPageStart(today) - current * pageDays
  const from = current === lastPage ? dayNumber(start) : monday
  const to = Math.min(dayNumber(today), monday + pageDays - 1)
  const days = Array.from({ length: to - from + 1 }, (_, i) => {
    const date = dateKey(from + i)
    return calendar.get(date) ?? { date, total: 0 }
  })
  return { days, page: current, lastPage, showHeatmap: dayNumber(today) - dayNumber(start) >= 29 }
}
