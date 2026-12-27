import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildTokenUsageReport, type UsageRecord } from '../../../main/lib/token-usage-report'
import { resolveAppearance } from '../../atoms/theme'
import { TokenUsageOverview } from './TokenUsageOverview'
import { UsageCalendar } from './TokenUsageTrend'
import { TokenBreakdown } from './TokenUsageParts'

const now = new Date(2026, 11, 18, 14).getTime()
const record: UsageRecord = { t: now, session: 'parent', model: 'custom', kind: 'agent', input: 10, output: 20, cacheRead: 90, cacheWrite: 0 }
const render = (records: UsageRecord[]) => renderToStaticMarkup(
  <TokenUsageOverview report={buildTokenUsageReport(records, {}, 'today', now)} />,
)

describe('Token 用量总览', () => {
  test('有缓存命中和输出时，构成按全部 Token 计算，命中率只按输入侧计算', () => {
    const markup = render([record])
    expect(markup).toContain('120 Token')
    expect(markup).toContain('90.0%')
    expect(markup).toContain('75.0%')
    expect(markup).toContain('未计价')
    expect(markup).not.toContain('$0.00')
    const mini = renderToStaticMarkup(<TokenBreakdown counts={record} compact />)
    expect(mini).toContain('75.0%')
    expect(mini).toContain('普通输入')
  })
  test('没有输入时不臆造命中率，零值不生成无效比例', () => {
    expect(render([])).toContain('data-testid="token-hit">—')
    expect(render([{ ...record, input: 0, cacheRead: 0 }])).toContain('data-testid="token-hit">—')
    expect(render([])).not.toContain('NaN')
  })
  test('选择一天后，周期合计不变，趋势保持单一键盘入口并可读取精确值', () => {
    const report = buildTokenUsageReport([record, { ...record, t: now - 86400000 }], {}, '30d', now, new Map(), '2026-12-17')
    const markup = renderToStaticMarkup(<UsageCalendar report={report} selected="2026-12-17" onSelect={() => {}} />)
    expect(report.totals.total).toBe(240)
    expect(markup).toContain('2026-12-17，120 Token')
    expect(markup).toContain('选中日')
    expect(markup.match(/data-date=/g)).toHaveLength(30)
    expect(markup.match(/data-date="[^"]+" tabindex="0"/gi)).toHaveLength(1)
  })
})

describe('普通配色与旧配置兼容', () => {
  test('旧浅色、深色或跟随系统设置不会改变八种外观的固定明暗', () => {
    for (const mode of ['dark', 'light', 'system'] as const) {
      for (const palette of ['tide', 'pine', 'clay', 'ocean', 'vellum', 'crystal', 'obsidian', 'carbon'] as const) {
        const tone = ['pine', 'obsidian', 'carbon'].includes(palette) ? 'dark' : 'light'
        expect(resolveAppearance(mode, palette)).toEqual({ mode: tone, palette })
      }
      expect(resolveAppearance(mode, 'iris')).toEqual({ mode: 'dark', palette: 'obsidian' })
    }
  })
  test('旧主题按原色系归入固定外观，经典蓝始终为浅色', () => {
    expect(resolveAppearance('special', 'forest-light')).toEqual({ mode: 'dark', palette: 'pine' })
    expect(resolveAppearance('special', 'terminal-dark')).toEqual({ mode: 'dark', palette: 'pine' })
    expect(resolveAppearance('special', 'slate-dark')).toEqual({ mode: 'dark', palette: 'obsidian' })
    expect(resolveAppearance('light', 'slate-dark')).toEqual({ mode: 'dark', palette: 'obsidian' })
    expect(resolveAppearance('special', 'ocean-dark')).toEqual({ mode: 'light', palette: 'ocean' })
  })
})
