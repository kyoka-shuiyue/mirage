import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { WelcomeCalendar, WelcomeMetrics, WelcomeModels } from './WelcomeUsagePanel'
import { adjacentWelcomeDay, buildWelcomeUsage, welcomeCalendarPages, welcomeDaySelection, welcomePeriod } from './welcome-usage'

describe('不同配色共用首页日历和概览', () => {
  test('排行保留时间切换和无记录说明，不在空白日构造模型', () => {
    const data = buildWelcomeUsage({ generatedAt: new Date(2026, 11, 14, 9).getTime(), calendar: [], daily: [] })
    const html = renderToStaticMarkup(<WelcomeModels data={data} />)
    expect(html).toContain('模型占比时间范围')
    expect(html).toContain('7 天')
    expect(html).toContain('30 天')
    expect(html).toContain('近 7 天没有用量')
    expect(html).not.toContain('class="welcome-model"')
  })
  test('周一以当天为唯一 Tab 入口，不为未来日期渲染可点的占位格', () => {
    const data = buildWelcomeUsage({
      generatedAt: new Date(2026, 11, 14, 9).getTime(),
      calendar: [{ date: '2026-12-14', total: 20260 }], daily: [],
    })
    const html = renderToStaticMarkup(<WelcomeCalendar data={data} open={() => {}} />)
    expect(html.match(/data-date=/g)).toHaveLength(85)
    expect(html.match(/tabindex="0"/gi)).toHaveLength(1)
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(html).toContain('查看 2026-12-14 的用量详情')
    expect(html).toContain('当日用量')
    expect(html).toContain('aria-current="date"')
    expect(html).toContain('aria-keyshortcuts="PageUp PageDown"')
    expect(html).not.toContain('回到今天的用量')
    expect(html).toContain('2026-12-14 周一 · 20,260 Token')
    expect(html).not.toContain('2026-12-15')
    expect(html).toContain('活跃 1 天')
    expect(html).toContain('12月')
    expect(html).not.toContain('8月')
  })

  test('换日读取沿用真实网格，标明统计日期，不把昨天的格子和周累计称作今天或本周', () => {
    const data = buildWelcomeUsage({
      generatedAt: new Date(2026, 11, 27, 23, 59).getTime(),
      calendar: [{ date: '2026-12-27', total: 111 }], daily: [],
    })
    const html = renderToStaticMarkup(<>
      <WelcomeCalendar data={data} open={() => {}} updatingDay />
      <WelcomeMetrics data={data} updatingDay />
    </>)
    expect(html.match(/data-date=/g)).toHaveLength(91)
    expect(html).toContain('正在更新')
    expect(html).toContain('12/27 用量')
    expect(html).toContain('111 Token')
    expect(html).toContain('截至当日')
    expect(html).not.toContain('aria-current="date"')
    expect(html).not.toMatch(/今日用量|本周用量|本周缓存命中|周一至今|回到今天/)
  })

  test('向前翻页时各页互不重复，跨年后仍从周一开始，选中其他页的日期会回到当前页末日', () => {
    const data = buildWelcomeUsage({ generatedAt: new Date(2027, 0, 3, 9).getTime(), calendar: [], daily: [] })
    const pages = welcomeCalendarPages.map(index => welcomePeriod(data, index))
    expect(new Set(pages.flat().map(day => day.date)).size).toBe(4 * 91)
    expect(pages[0]![0]!.date).toBe('2026-10-05')
    expect(welcomeDaySelection(data, pages[1]!, data.today.date).day.date).toBe('2026-10-04')
    expect(welcomeDaySelection(data, pages[3]!, pages[3]![0]!.date).trend).toHaveLength(7)
  })
  test('键盘翻页保留同一周位，跨年、周一截断、首尾边界和过期光标都不跳到未来', () => {
    const data = buildWelcomeUsage({ generatedAt: new Date(2027, 0, 4, 10).getTime(), calendar: [], daily: [] })
    const pages = welcomeCalendarPages.map(page => welcomePeriod(data, page))
    expect(adjacentWelcomeDay(pages, 0, '2027-01-04', 1)).toEqual({ page: 1, date: '2026-10-05' })
    expect(adjacentWelcomeDay(pages, 1, '2026-10-11', -1)).toEqual({ page: 0, date: '2027-01-04' })
    expect(adjacentWelcomeDay(pages, 0, '2027-01-04', -1)).toBeUndefined()
    expect(adjacentWelcomeDay(pages, 3, pages[3]![0]!.date, 1)).toBeUndefined()
    expect(adjacentWelcomeDay(pages, 1, '2027-01-04', 1)).toBeUndefined()
  })

  test('点选无用量日期如实显示零，近七天趋势截止所选日，不能读到未来的峰值', () => {
    const data = buildWelcomeUsage({ generatedAt: new Date(2026, 11, 27, 9).getTime(),
      calendar: [{ date: '2026-12-19', total: 843 }, { date: '2026-12-21', total: 6789 }], daily: [] })
    const { day, trend } = welcomeDaySelection(data, welcomePeriod(data, 0), '2026-12-20')
    expect(day.total).toBe(0)
    expect(trend.map(item => item.total)).toEqual([0, 0, 0, 0, 0, 843, 0])
    expect(trend.at(-1)?.date).toBe(day.date)
  })

  test('缓存命中无分母时显示横线，真实的零命中仍显示百分比', () => {
    const data = buildWelcomeUsage({ generatedAt: Date.now(), calendar: [], daily: [] })
    const render = (weekCacheRate: number | null): string =>
      renderToStaticMarkup(<WelcomeMetrics data={{ ...data, weekCacheRate }} />)
    expect(render(null)).toContain('<dd>—</dd>')
    expect(render(0)).toContain('<dd>0.0%</dd>')
    expect(render(0.6582)).toContain('<dd>65.8%</dd>')
  })
})
