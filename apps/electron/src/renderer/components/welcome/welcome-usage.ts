import type { TokenUsageReport } from '@proma/shared'
import { heatScale, type HeatLevel } from '../settings/token-usage-calendar'
import { cacheHitRate, localDateKey, sumBuckets } from '../settings/token-usage-format'

type CalendarDay = TokenUsageReport['calendar'][number]

export interface WelcomeUsageDay extends CalendarDay {
  level: HeatLevel
  future: boolean
}

export interface WelcomeUsage {
  today: WelcomeUsageDay
  todayCacheRate: number | null
  weekTotal: number
  weekCacheRate: number | null
  /** 截至今天的连续活跃天数，允许超出网格。 */
  streak: number
  /** 网格内有用量的天数。 */
  activeDays: number
  /** 过去 52 个完整周和本周，周一到周日依次排列。 */
  days: WelcomeUsageDay[]
}

export type WelcomeUsageSource = Pick<TokenUsageReport, 'calendar' | 'daily' | 'generatedAt'>

/** 与日历共用本地自然日，分母包括旧记录中没有分模型明细的用量。 */
export function recentModelUsage(days: readonly WelcomeUsageDay[], span: 7 | 30) {
  const models = new Map<string, number>()
  let total = 0
  for (const day of days.filter(day => !day.future).slice(-span)) {
    total += day.total
    for (const item of day.models ?? []) {
      if (item.total > 0) models.set(item.model, (models.get(item.model) ?? 0) + item.total)
    }
  }
  const top = [...models].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .slice(0, 3).map(([model, count]) => ({ model, count, share: total > 0 ? count / total : 0 }))
  return { total, top }
}

export function buildWelcomeUsage(report: WelcomeUsageSource): WelcomeUsage {
  const now = new Date(report.generatedAt)
  const weekday = (now.getDay() + 6) % 7
  // 按当地日历移动，不能用固定 24 小时跨越夏令时。
  const dateAt = (offset: number): string => localDateKey(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12).getTime(),
  )
  const today = dateAt(0)
  const monday = dateAt(-weekday)
  const totals = new Map(report.calendar.map(day => [day.date, day]))
  const week = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  let todayCacheRate: number | null = null
  for (const day of report.daily) {
    if (day.date < monday || day.date > today) continue
    if (day.date === today) todayCacheRate = cacheHitRate(day) ?? null
    week.input += day.input
    week.output += day.output
    week.cacheRead += day.cacheRead
    week.cacheWrite += day.cacheWrite
  }

  const todayIndex = 52 * 7 + weekday
  const days = Array.from({ length: 53 * 7 }, (_, index): WelcomeUsageDay => {
    const date = dateAt(index - todayIndex)
    const future = index > todayIndex
    const record = future ? undefined : totals.get(date)
    return { ...record, date, future, total: record?.total ?? 0, level: 0 }
  })
  const level = heatScale(days)
  for (const day of days) day.level = level(day.total)
  let streak = 0
  while ((totals.get(dateAt(-streak))?.total ?? 0) > 0) streak++
  return {
    today: days[todayIndex]!, todayCacheRate, weekTotal: sumBuckets(week), weekCacheRate: cacheHitRate(week) ?? null,
    streak, activeDays: days.filter(day => day.total > 0).length, days,
  }
}

const quarterDays = 13 * 7
export const welcomeCalendarPages = [0, 1, 2, 3] as const

/** 四页各 13 个完整周位。额外的一周供最早可选日回看前六天。 */
export function welcomePeriod(data: WelcomeUsage, page: number): WelcomeUsageDay[] {
  const end = data.days.length - quarterDays * page
  return data.days.slice(end - quarterDays, end).filter(day => !day.future)
}

/** 按原来的周位跨页。最近一周缺少未来日期时停在今天。 */
export function adjacentWelcomeDay(
  periods: readonly WelcomeUsageDay[][], page: number, date: string, delta: -1 | 1,
): { page: number; date: string } | undefined {
  const destination = periods[page + delta]
  const index = periods[page]?.findIndex(day => day.date === date) ?? -1
  if (index < 0 || !destination?.length) return
  return { page: page + delta, date: destination[Math.min(index, destination.length - 1)]!.date }
}

/** 趋势的末点一定是所选日期，不借用所选日之后的用量。 */
export function welcomeDaySelection(data: WelcomeUsage, days: WelcomeUsageDay[], selected?: string) {
  const day = days.find(item => item.date === selected) ?? days.at(-1) ?? data.today
  const end = data.days.indexOf(day) + 1
  return { day, trend: data.days.slice(Math.max(0, end - 7), end) }
}
