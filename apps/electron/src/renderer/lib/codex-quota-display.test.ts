import { describe, expect, test } from 'bun:test'
import { getPlanQuotaDisplay } from './channel-plan-quota-display'
import { parseCodexPlanQuotaResponse } from '../../main/lib/codex-plan-quota'

describe('Codex 额度可见状态', () => {
  test('加载中与查询失败保留标签和实际原因，不静默消失', () => {
    expect(getPlanQuotaDisplay(null, 'openai-codex')?.summary).toBe('额度加载中')
    const result = { supported: false, provider: 'openai-codex' as const, windows: [], updatedAt: 1, message: 'HTTP 403' }
    expect(getPlanQuotaDisplay(result, 'openai-codex')).toMatchObject({ summary: '额度不可用', title: 'HTTP 403' })
  })
  test('真实账号只有每周窗口时保留实际额度，不构造 5H', () => {
    const quota = parseCodexPlanQuotaResponse({ plan_type: 'prolite', rate_limit: { primary_window: null, secondary_window: { used_percent: 41, limit_window_seconds: 604800 } } })
    expect(getPlanQuotaDisplay(quota, 'openai-codex')?.summary).toBe('周 59%')
    expect(quota.windows).toHaveLength(1)
  })
})
