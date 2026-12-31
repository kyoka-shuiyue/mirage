import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { WelcomeCalendar, WelcomeDayBreakdown, WelcomeMetrics, WelcomeModels } from './WelcomeUsagePanel'
import { adjacentWelcomeDay, buildWelcomeUsage, welcomeDaySelection, welcomeWeekCount, welcomeWindow } from './welcome-usage'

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
    expect(html.match(/data-date=/g)).toHaveLength(365)
    expect(html.match(/data-date="[^"]+"[^>]*tabindex="0"/gi)).toHaveLength(1)
    expect(html).toMatch(/data-date="2026-12-14"[^>]*tabindex="0"/i)
    expect(html).not.toContain('aria-pressed="true"')
    expect(html).toContain('查看 2026-12-14 的用量详情')
    expect(html).toContain('模型占比时间范围')
    expect(html).not.toContain('单日用量')
    expect(html).not.toContain('当日明细')
    expect(html).toContain('近 53 周')
    expect(html).toContain('usage-heat-scale')
    expect(html).toContain('aria-current="date"')
    expect(html).toContain('aria-keyshortcuts="PageUp PageDown"')
    expect(html).not.toContain('回到今天的用量')
    expect(html).toContain('2026-12-14 周一 · 20,260 Token')
    expect(html).not.toContain('2026-12-15')
    expect(html).toContain('活跃 1 天')
    expect(html).toContain('12月')
    expect(html).toContain('8月')
  })

  test('月初只在最右边出现一两列时，月份贴右显示，前一个月仍可读', () => {
    for (let month = 0; month < 12; month++) {
      const data = buildWelcomeUsage({
        generatedAt: new Date(2027, month, 1, 12).getTime(), calendar: [], daily: [],
      })
      const html = renderToStaticMarkup(<WelcomeCalendar data={data} open={() => {}} />)
      const months = Array.from(html.matchAll(/>(\d{1,2})月<\/span>/g), match => Number(match[1]))
      expect(months.slice(-12)).toEqual(Array.from({ length: 12 }, (_, i) => (month + 1 + i) % 12 + 1))
      expect(html).toContain('justify-self:end')
    }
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
    expect(html.match(/data-date=/g)).toHaveLength(371)
    expect(html).toContain('正在更新')
    expect(html).toContain('12/27 用量')
    expect(html).toContain('111 Token')
    expect(html).toContain('截至当日')
    expect(html).not.toContain('aria-current="date"')
    expect(html).not.toMatch(/今日用量|本周用量|本周缓存命中|周一至今|回到今天/)
  })

  test('宽窗直接看 53 周，窄窗以整周压缩，所有历史日期仍可访问', () => {
    const data = buildWelcomeUsage({ generatedAt: new Date(2027, 0, 3, 9).getTime(), calendar: [], daily: [] })
    expect(welcomeWeekCount(626)).toBe(53)
    expect(welcomeWeekCount(240)).toBe(16)
    for (const width of [630, 540, 390, 281, 229, 190]) {
      const weeks = welcomeWeekCount(width)
      const dates = new Set<string>()
      for (let offset = 0; offset <= 52; offset += 13) {
        const { days, oldest } = welcomeWindow(data, weeks, offset)
        expect(days).toHaveLength(weeks * 7)
        expect(new Date(days[0]!.date + 'T12:00:00').getDay()).toBe(1)
        days.forEach(item => dates.add(item.date))
        if (oldest) break
      }
      expect(dates.size).toBe(53 * 7)
    }
  })
  test('缩窄到 13 周时依旧看得见刚点的那天，拖回全年时自动回到零偏移', () => {
    const data = buildWelcomeUsage({ generatedAt: new Date(2027, 0, 4, 10).getTime(), calendar: [], daily: [] })
    for (const item of data.days.filter(day => !day.future)) {
      const window = welcomeWindow(data, 13, 0, item.date)
      expect(window.days.includes(item)).toBe(true)
      expect(welcomeWindow(data, 53, window.back, item.date).back).toBe(0)
    }
  })
  test('键盘跨年按 13 周定位，到两端停住，不跳向未来', () => {
    const data = buildWelcomeUsage({ generatedAt: new Date(2027, 0, 4, 10).getTime(), calendar: [], daily: [] })
    expect(adjacentWelcomeDay(data, '2027-01-04', 1)).toBe('2026-10-05')
    expect(adjacentWelcomeDay(data, '2026-10-11', -1)).toBe('2027-01-04')
    expect(adjacentWelcomeDay(data, '2027-01-04', -1)).toBe('2027-01-04')
    expect(adjacentWelcomeDay(data, data.days[0]!.date, 1)).toBe(data.days[0]!.date)
    expect(adjacentWelcomeDay(data, '2027-01-05', 1)).toBeUndefined()
  })
  test('年历最初几天也有完整趋势，画面外的数据不计入图中活跃天数或色阶', () => {
    const data = buildWelcomeUsage({ generatedAt: new Date(2027, 0, 4, 10).getTime(),
      calendar: [{ date: '2025-12-30', total: 20000 }, { date: '2026-01-04', total: 700 },
        { date: '2026-01-05', total: 25 }, { date: '2026-01-07', total: 20 }], daily: [] })
    const { days } = welcomeWindow(data, 53, 0)
    expect(days[0]?.date).toBe('2026-01-05')
    expect(data.activeDays).toBe(2)
    expect(days[0]?.level).toBe(5)
    const first = welcomeDaySelection(data, days, days[0]!.date)
    expect(first.trend.map(item => item.total)).toEqual([20000, 0, 0, 0, 0, 700, 25])
    for (const day of days.slice(0, 8)) {
      const { trend } = welcomeDaySelection(data, days, day.date)
      expect(trend).toHaveLength(7)
      expect(trend.at(-1)?.date).toBe(day.date)
    }
  })

  test('点选无用量日期如实显示零，近七天趋势截止所选日，不能读到未来的峰值', () => {
    const data = buildWelcomeUsage({ generatedAt: new Date(2026, 11, 27, 9).getTime(),
      calendar: [{ date: '2026-12-19', total: 843 }, { date: '2026-12-21', total: 6789 }], daily: [] })
    const { day, trend } = welcomeDaySelection(data, welcomeWindow(data, 53, 0).days, '2026-12-20')
    expect(day.total).toBe(0)
    expect(trend.map(item => item.total)).toEqual([0, 0, 0, 0, 0, 843, 0])
    expect(trend.at(-1)?.date).toBe(day.date)
  })

  test('点开当日明细时，分类条、精确读数和真实的 0 取自所选日', () => {
    const data = buildWelcomeUsage({
      generatedAt: new Date(2026, 11, 31, 9).getTime(), daily: [],
      calendar: [
        { date: '2026-12-25', total: 211236, input: 59146, output: 12674, cacheRead: 130967, cacheWrite: 8449 },
        { date: '2026-12-31', total: 1024, input: 1024, output: 0, cacheRead: 0, cacheWrite: 0 },
      ],
    })
    const { day } = welcomeDaySelection(data, data.days, '2026-12-25')
    const html = renderToStaticMarkup(<WelcomeDayBreakdown day={day} />)
    for (const label of ['普通输入', '输出', '缓存读取', '缓存写入']) expect(html).toContain(label)
    expect(html.match(/<dd>[^<]+<\/dd>/g)).toEqual(['<dd>59,146</dd>', '<dd>12,674</dd>', '<dd>130,967</dd>', '<dd>8,449</dd>'])
    expect(html).toContain('flex-grow:130967')
    const today = renderToStaticMarkup(<WelcomeDayBreakdown day={data.today} />)
    expect(today.match(/<dd>0<\/dd>/g)).toHaveLength(3)
    expect(today).toContain('<dd>1,024</dd>')
  })

  test('空日、旧记录缺项与分类合计不符分别处理，不用假比例填满右栏', () => {
    const { today } = buildWelcomeUsage({ generatedAt: Date.now(), daily: [], calendar: [] })
    expect(renderToStaticMarkup(<WelcomeDayBreakdown day={today} />)).toContain('这一天没有用量')
    for (const day of [{ ...today, total: 50, input: 50 }, { ...today, total: 50, input: 20, output: 0, cacheRead: 1, cacheWrite: 0 }]) {
      const html = renderToStaticMarkup(<WelcomeDayBreakdown day={day} />)
      expect(html).toContain('暂无分类明细')
      expect(html).not.toContain('<dd>')
    }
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
