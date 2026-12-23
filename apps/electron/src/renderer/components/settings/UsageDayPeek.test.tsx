import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { PeekContent, placeUsagePeek, usageColors, type UsageDay } from './UsageDayPeek'
import { buildWelcomeUsage } from '../welcome/welcome-usage'

const day: UsageDay = {
  date: '2026-12-11', total: 4056, input: 1000, output: 56, cacheRead: 2800, cacheWrite: 200,
  models: [{ model: 'custom/model-a', total: 3056 }, { model: 'custom/model-b', total: 1000 }],
}

describe('查看某天的 Token 明细', () => {
  test('各日期的颜色按整个图表稳定分配，模型排序变化不影响同一模型的颜色', () => {
    const second = { ...day, date: '2026-12-12', models: [{ model: 'custom/model-b', total: 4056 }] }
    const colors = usageColors([day, second])
    expect([...colors.keys()]).toEqual(['custom/model-b', 'custom/model-a'])
    const html = renderToStaticMarkup(<PeekContent day={day} colors={colors} />)
    expect(html).toContain('4,056 Token')
    expect(html).toContain('4.1K')
    expect(html).toContain('75.3%')
    expect(html.match(/data-kind=/g)).toHaveLength(4)
    expect(html).toContain('data-model-id="custom/model-b" data-total="1000"')
    expect(html).toContain('data-kind="cacheRead" data-total="2800"')
    expect(html).toContain('background:' + colors.get('custom/model-b'))
  })

  test('白色首页也保留七天以前的模型明细，缺少明细的历史报告仅展示总数', () => {
    const report = buildWelcomeUsage({ generatedAt: new Date(2026, 11, 19).getTime(), daily: [], calendar: [day] })
    expect(report.days.find(d => d.date === day.date)).toMatchObject(day)
    const render = (total: number) => renderToStaticMarkup(<PeekContent day={{ date: day.date, total }} colors={new Map()} />)
    expect(render(0)).toContain('当天没有用量记录')
    expect(render(4056)).toContain('4,056 Token')
    expect(render(4056)).not.toContain('data-kind')
    expect(render(4056)).not.toContain('data-model-id')
  })

  test('超过五个模型时展示其余合计，完整排行仍可由日期打开', () => {
    const models = Array.from({ length: 7 }, (_, i) => ({ model: 'provider/m' + i, total: 100 }))
    const data = { date: day.date, total: 700, models }
    const html = renderToStaticMarkup(<PeekContent day={data} colors={usageColors([data])} />)
    expect(html.match(/data-model-id=/g)).toHaveLength(5)
    expect(html).toContain('其余 2 个模型')
    expect(html).toContain('<b>200</b>')
  })

  test('超长模型名保留区分版本的尾段和完整的无障碍名称', () => {
    const model = 'custom/very-long-model-with-many-code-name-parts-v2-fast'
    const data = { ...day, models: [{ model, total: day.total }] }
    const html = renderToStaticMarkup(<PeekContent day={data} colors={usageColors([data])} />)
    expect(html).toContain('…v2-fast')
    expect(html).toContain(`aria-label="${model}"`)
  })
})

describe('悬停读数跟随当前方格和指针', () => {
  const view = { width: 1000, height: 700 }
  const card = { width: 314, height: 205 }
  const day = { x: 400, y: 410, width: 52, height: 20 }
  test('周六、周日只让出当前行，同格内移动时横向跟随', () => {
    for (const y of [410, 432]) {
      for (const x of [403, 426, 450]) {
        const pos = placeUsagePeek({ ...day, y }, card, view, { x, y: y + 10 })
        expect(pos).toEqual({ x: x + 14, y: y - 5 - card.height })
      }
    }
  })
  test('大方格切换时即使浮层提前定位，缩放和整像素对齐后仍与焦点相隔至少 5px', () => {
    for (const size of [24, 25.25, 28]) {
      const y = 318.9
      const pos = placeUsagePeek({ x: 410, y, width: size, height: size }, card, view, { x: 420, y: y + size / 2 })
      const top = y - size * .075 / 2
      expect(top - (Math.round(pos.y) + card.height)).toBeGreaterThanOrEqual(5)
    }
  })
  test('趋势图同一天的高低位置使用实际悬停点，键盘则贴近可见焦点', () => {
    const bar = { ...day, y: 310, height: 140 }
    for (const y of [316, 435]) {
      expect(placeUsagePeek(bar, card, view, { x: 408, y }).y).toBe(y - 10 - card.height)
    }
    expect(placeUsagePeek(day, card, view)).toEqual({ x: 269, y: 200 })
  })
  test('靠顶移到下方，靠右平滑贴边，末行仍可完整查看', () => {
    const top = { ...day, x: 940, y: 16 }
    expect(placeUsagePeek(top, card, view, { x: 962, y: 26 })).toEqual({ x: 678, y: 41 })
    const last = { ...top, y: 676 }
    expect(placeUsagePeek(last, card, view, { x: 962, y: 686 })).toEqual({ x: 678, y: 466 })
  })
  test('小窗多模型上下都不够高时侧放，不能遮住正在看的日期', () => {
    const compact = { width: 800, height: 600 }
    const tall = { ...card, height: 358 }
    for (const x of [5, 360, 410, 727]) {
      const cell = { ...day, x, y: 288 }
      const pos = placeUsagePeek(cell, tall, compact, { x: x + 26, y: 297 })
      expect(pos.x >= 8 && pos.x + tall.width <= compact.width - 8).toBe(true)
      expect(pos.y >= 8 && pos.y + tall.height <= compact.height - 8).toBe(true)
      expect(pos.x + tall.width <= x - 5 || pos.x >= x + cell.width + 5).toBe(true)
    }
  })
})
