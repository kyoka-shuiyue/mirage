import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { WelcomeCalendar, WelcomeMetrics, WelcomeModels } from './WelcomeUsagePanel'
import { buildWelcomeUsage } from './welcome-usage'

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
    expect(html.match(/<button /g)).toHaveLength(365)
    expect(html.match(/tabindex="0"/gi)).toHaveLength(1)
    expect(html).toContain('aria-current="date"')
    expect(html).toContain('2026-12-14 周一 · 20,260 Token')
    expect(html).not.toContain('2026-12-15')
    expect(html).toContain('活跃 1 天')
    // 去年 12 月仅剩两列，与 1 月标签会相撞。优先标注今年 1 到 12 月。
    const months = [...html.matchAll(/>(\d+)月<\/span>/g)].map(match => Number(match[1]))
    expect(months).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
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
