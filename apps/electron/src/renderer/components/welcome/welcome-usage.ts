import type { TokenUsageReport } from '@proma/shared'
import { heatScale, type HeatLevel } from '../settings/token-usage-calendar'
import { cacheHitRate, localDateKey, sumBuckets } from '../settings/token-usage-format'

type CalendarDay = TokenUsageReport['calendar'][number]

export type TrendDay = Pick<CalendarDay, 'date' | 'total'>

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
  /** 只供年历最初六天回看趋势，不计入年历活跃天数、色阶或排行。 */
  before: TrendDay[]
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
  const before = Array.from({ length: 6 }, (_, index): TrendDay => {
    const date = dateAt(index - todayIndex - 6)
    return { date, total: totals.get(date)?.total ?? 0 }
  })
  const level = heatScale(days)
  for (const day of days) day.level = level(day.total)
  let streak = 0
  while ((totals.get(dateAt(-streak))?.total ?? 0) > 0) streak++
  return {
    today: days[todayIndex]!, todayCacheRate, weekTotal: sumBuckets(week), weekCacheRate: cacheHitRate(week) ?? null,
    streak, activeDays: days.filter(day => day.total > 0).length, days, before,
  }
}

/** 紧凑布局按实际可用宽度选周数。尽量保持 10–12px 方格，宽窗直接看全年。 */
export function welcomeWeekCount(width: number): number {
  const usable = width - 20
  if (usable >= 575) return 53
  if (usable >= 510) return 45
  if (usable >= 432) return 39
  if (usable >= 366) return 32
  if (usable >= 294) return 26
  if (usable >= 229) return 20
  if (usable >= 184) return 16
  return 13
}

/** 按整周移动窗口。拖窄分屏时，选中的日期仍留在图里。 */
export function welcomeWindow(data: WelcomeUsage, weeks: number, offset: number, selected?: string) {
  const count = data.days.length / 7
  const index = selected ? data.days.findIndex(day => day.date === selected && !day.future) : -1
  const week = index === -1 ? 0 : count - 1 - Math.floor(index / 7)
  const minOffset = Math.max(0, week + 1 - weeks)
  const maxOffset = Math.min(count - weeks, index === -1 ? count : week)
  const back = Math.max(minOffset, Math.min(maxOffset, offset))
  const end = data.days.length - back * 7
  const days = data.days.slice(end - weeks * 7, end).filter(day => !day.future)
  return { days, back, oldest: back + weeks === count }
}

/** PageUp / PageDown 移动 13 周，跨年也按同一星期几定位，到边界时停在可选日期。 */
export function adjacentWelcomeDay(data: WelcomeUsage, date: string, delta: -1 | 1): string | undefined {
  const index = data.days.findIndex(day => day.date === date && !day.future)
  if (index < 0) return
  const destination = Math.max(0, Math.min(data.days.indexOf(data.today), index - delta * 13 * 7))
  return data.days[destination]?.date
}

/** 趋势末点就是所选日期。即使点年历首日也从本机历史取足七个自然日。 */
export function welcomeDaySelection(data: WelcomeUsage, days: WelcomeUsageDay[], selected?: string) {
  const day = days.find(item => item.date === selected) ?? days.at(-1) ?? data.today
  const end = data.days.indexOf(day) + 1
  const trend: TrendDay[] = data.days.slice(Math.max(0, end - 7), end)
  if (trend.length < 7) trend.unshift(...data.before.slice(trend.length - 7))
  return { day, trend }
}
