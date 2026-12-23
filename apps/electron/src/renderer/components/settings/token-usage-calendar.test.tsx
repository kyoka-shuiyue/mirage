import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { TokenUsageRange } from '@proma/shared'
import { buildTokenUsageReport, type UsageRecord } from '../../../main/lib/token-usage-report'
import { localDateKey } from './token-usage-format'
import { heatScale, usagePageForDay, usageRangeForDay, usageWindow } from './token-usage-calendar'
import { UsageCalendar } from './TokenUsageTrend'

const time = (offset: number): number => new Date(2026, 11, 23 + offset, 12).getTime()
const date = (offset: number): string => localDateKey(time(offset))
const record = (offset: number, total: number): UsageRecord => ({
  t: time(offset), session: 'parent', kind: 'agent', model: 'local-' + Math.abs(offset),
  input: total, output: 0, cacheRead: 0, cacheWrite: 0,
})
const history = [record(-300, 1e8), record(-30, 1e7), record(-29, 1700), record(-7, 300), record(-6, 80), record(0, 10)]
const report = (range: TokenUsageRange, entries = history) => buildTokenUsageReport(entries, {}, range, time(0))
const render = (range: TokenUsageRange, entries = history) =>
  renderToStaticMarkup(<UsageCalendar report={report(range, entries)} onSelect={() => {}} />)

describe('每日用量只显示选定的自然日', () => {
  test('今日直接看排行。近七日不提供热力图，峰值不读取第八天及以前的记录', () => {
    expect(render('today')).toBe('')
    const markup = render('7d')
    expect(markup.match(/data-date=/g)).toHaveLength(7)
    expect(markup).toContain('每日 Token 用量趋势')
    expect(markup).not.toContain('热力图')
    expect(markup).not.toContain('每日用量视图')
    expect(markup).toContain('80 Token')
    expect(markup).not.toContain(date(-7))
    expect(markup).not.toContain('local-300')
    expect(usageWindow(report('7d')).days.reduce((total, day) => total + day.total, 0)).toBe(90)
  })

  test('近三十天从当天倒数 29 天，只有 30 个无数字按钮，与总览、模型和排行一致', () => {
    const markup = render('30d')
    expect(markup).toContain('每日 Token 用量热力图')
    expect(markup).not.toContain('更早的日期')
    expect(markup.match(/data-date="[^"]+"[^>]*><\/button>/g)).toHaveLength(30)
    expect(markup.match(/aria-current="date"/g)).toHaveLength(1)
    expect(markup).toContain(date(-29) + ' — ' + date(0))
    expect(markup).toContain('1,700 Token')
    expect(markup).not.toContain(date(-30))
    const data = report('30d')
    const { days } = usageWindow(data)
    expect(days.reduce((total, day) => total + day.total, 0)).toBe(data.totals.total)
    expect(days[0]?.models).toEqual([{ model: 'local-29', total: 1700 }])
    expect(days.filter(day => day.total > 0)).toHaveLength(data.activeDays)
  })

  test('最近没有调用时仍显示 30 个零值格，不补入其它日期的峰值', () => {
    const markup = render('30d', [record(-30, 1e6)])
    expect(markup.match(/data-level="0"[^>]*aria-label=/g)).toHaveLength(30)
    expect(markup).not.toContain('查看峰值日')
    expect(markup).not.toContain('NaN')
    expect(render('all', [])).toBe('')
    expect(render('all', [record(-6, 11)])).not.toContain('热力图')
  })

  test('全部记录逐页拼回原始日期，跨年、闰日、短尾和空白日期不重复也不漏算', () => {
    for (const age of [28, 29, 60, 177, 178, 179, 206, 207, 360, 365, 1050]) {
      const data = report('all', [record(-age, 12), record(-3, 18)])
      const { lastPage, showHeatmap } = usageWindow(data)
      expect(showHeatmap).toBe(age >= 29)
      const pages = Array.from({ length: lastPage + 1 }, (_, index) => usageWindow(data, lastPage - index))
      const days = pages.flatMap(page => page.days)
      expect(days.map(day => day.date)).toEqual(Array.from({ length: age + 1 }, (_, i) => date(i - age)))
      expect(days.reduce((total, day) => total + day.total, 0)).toBe(data.totals.total)
      if (showHeatmap) expect(pages.every(p => p.days.length >= 30)).toBe(true)
      if (age === 1050) expect(days.some(day => day.date === '2024-02-29')).toBe(true)
    }
  })

  test('从首页进入时，定位落在对应范围，首条用量之前的空格也可独立查看', () => {
    expect(usageRangeForDay(undefined, time(0))).toBe('today')
    expect(usageRangeForDay(date(-29), time(0))).toBe('30d')
    expect(usageRangeForDay(date(-30), time(0))).toBe('all')
    for (const age of [30, 177, 178, 180, 300, 365]) {
      const entry = date(-age)
      const target = usageWindow(report('all'), usagePageForDay(date(0), entry), entry)
      expect(target.days.find(day => day.date === entry)?.total).toBe(history.find(item => item.t === time(-age))?.input ?? 0)
    }
  })

  test('不足 20 个活跃日时仍能分辨日常差异，0 与最小的非零值不同色', () => {
    const totals = [0, 1, 4, 9, 16, 25, 1e8]
    const level = heatScale(totals.map((total, i) => ({ date: date(-i), total })))
    expect(totals.map(level)).toEqual([0, 1, 2, 3, 4, 5, 5])
    expect(heatScale([])(0)).toBe(0)
    expect(heatScale([{ date: date(0), total: 10 }])(10)).toBe(5)
  })
})
