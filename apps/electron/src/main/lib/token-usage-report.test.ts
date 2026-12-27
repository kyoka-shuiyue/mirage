import { describe, expect, test } from 'bun:test'
import { buildTokenUsageReport, deduplicateHistory, parseSessionUsage, rangeStart, type UsageRecord } from './token-usage-report'
import { estimateCost, findModelPrice } from './model-pricing'

const now = new Date(2026, 10, 7, 15, 0, 0).getTime()
const hour = 60 * 60 * 1000
const day = 24 * hour

function rec(partial: Partial<UsageRecord>): UsageRecord {
  return { t: now - hour, model: 'gpt-6.1-sol', session: 's1', kind: 'agent', input: 100, output: 50, cacheRead: 1000, cacheWrite: 0, ...partial }
}

describe('Token 用量报告', () => {
  test('给定主模型和咨询模型的不同回执，重复快照不翻倍，不能把主 result 再算一遍', () => {
    const review = { id: 'one', modelId: 'advisor', timestamp: now, input: 2, output: 3, cacheRead: 4, cacheWrite: 5 }
    const entry = JSON.stringify({ type: 'result', session_id: 'root', usage: { input_tokens: 30 },
      _tabReviewUsage: [null, review, { ...review, id: '' }] })
    const lines = [JSON.stringify({ type: 'assistant', uuid: 'one', _createdAt: now, message: { model: 'main', usage: { input_tokens: 30 } } }),
      entry, entry].join('\n')
    expect(parseSessionUsage(lines, 'root', 'agent', now)).toMatchObject([
      { requestId: 'one', model: 'main', input: 30 },
      { requestId: 'tab-review:one', sourceSession: 'root', model: 'advisor', input: 2, output: 3, cacheRead: 4, cacheWrite: 5 },
    ])
    expect(parseSessionUsage(entry, 'root', 'chat', now)).toEqual([])
  })
  test('给定独立复核回执及历史 result 副本，按回执 ID 去重且只识别专用的系统记录', () => {
    const receipt = { id: 'one', modelId: 'review', timestamp: now, input: 5, output: 3, cacheRead: 4, cacheWrite: 2 }
    const row = { type: 'system', subtype: 'tab_review_usage', session_id: 'root', _tabReviewUsage: [receipt] }
    const text = [row, row, { type: 'result', _tabReviewUsage: [receipt] },
      { ...row, subtype: 'status', _tabReviewUsage: [{ ...receipt, id: 'ignored' }] },
      { ...row, _tabReviewUsage: [{ ...receipt, id: 'another' }] },
    ].map(item => JSON.stringify(item)).join('\n')
    const records = parseSessionUsage(text, 'root', 'agent', now)
    expect(records.map(item => item.requestId)).toEqual(['tab-review:one', 'tab-review:another'])
    expect(parseSessionUsage(text, 'root', 'chat', now)).toEqual([])
    const copy = parseSessionUsage(text, 'fork', 'agent', now)
    const unique = deduplicateHistory([...copy, ...records], { root: { title: '根' }, fork: { title: '分支' } })
    expect(unique.map(item => item.session)).toEqual(['root', 'root'])
    expect(buildTokenUsageReport(unique, {}, 'all', now).byModel).toMatchObject([
      { modelId: 'review', total: 28, records: 2, input: 10, output: 6, cacheRead: 8, cacheWrite: 4 },
    ])
  })
  test('Given 会话 JSONL When 解析 Then 只取带 usage 的 assistant，同一 uuid 取用量最完整的一条', () => {
    const lines = [
      JSON.stringify({ type: 'user', message: { content: [] } }),
      JSON.stringify({ type: 'assistant', uuid: 'a', _createdAt: now, _channelModelId: 'gpt-6.1-sol', _channelProvider: 'openai-codex', message: { usage: { input_tokens: 10, output_tokens: 1 } } }),
      JSON.stringify({ type: 'assistant', uuid: 'a', _createdAt: now, _channelModelId: 'gpt-6.1-sol', message: { usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 5 } } }),
      JSON.stringify({ type: 'assistant', uuid: 'b', _createdAt: now, message: { model: 'kimi-k3.1-pro', usage: { input_tokens: 3, output_tokens: 4 } } }),
      'not json "usage"',
    ].join('\n')
    const records = parseSessionUsage(lines, 'sess', 'agent', 0)
    expect(records).toHaveLength(2)
    expect(records.find((item) => item.model === 'gpt-6.1-sol')).toMatchObject({ input: 10, output: 20, cacheRead: 5 })
    expect(records.find((item) => item.model === 'kimi-k3.1-pro')).toMatchObject({ input: 3, output: 4, session: 'sess' })
  })

  test('Given 今天和昨天的记录 When 看今日 Then 只计今天，并与昨日同一时刻对比', () => {
    const records = [rec({}), rec({ t: now - day - 2 * hour, output: 500 }), rec({ t: now - day + 2 * hour, output: 9999 })]
    const report = buildTokenUsageReport(records, { s1: { title: '整理生图' } }, 'today', now)
    expect(report.totals).toMatchObject({ input: 100, output: 50, cacheRead: 1000, total: 1150, records: 1, sessions: 1 })
    expect(report.previous?.total).toBe(100 + 500 + 1000)
    expect(report.hourly?.[14]).toBe(1150)
    expect(report.daily).toHaveLength(7)
    expect(report.daily.at(-1)).toMatchObject({ total: 1150 })
  })

  test('Given 跨年历史、分支副本和同日多模型 When 只看今日 Then 日历仍按自然日汇总去重后的四类用量和完整模型 ID', () => {
    const old = new Date(2025, 10, 7, 23, 59).getTime()
    const original = rec({ t: old, requestId: 'r1', model: 'b/model', input: 1, output: 2, cacheRead: 3, cacheWrite: 4 })
    const records = deduplicateHistory([
      rec({ model: 'a/model', input: 2, output: 0, cacheRead: 0 }),
      original, { ...original, session: 'copy' },
      rec({ t: old, kind: 'chat', session: 'chat', model: 'b/model', input: 3, output: 0, cacheRead: 0 }),
      rec({ t: old, model: 'a/model', input: 11, output: 0, cacheRead: 0 }),
      rec({ t: now + hour }),
    ], {})
    const report = buildTokenUsageReport(records, {}, 'today', now, new Map(), '2025-11-07')
    expect(report.totals.total).toBe(2)
    expect(report.calendar).toEqual([
      { date: '2025-11-07', total: 24, input: 15, output: 2, cacheRead: 3, cacheWrite: 4,
        models: [{ model: 'b/model', total: 13 }, { model: 'a/model', total: 11 }] },
      { date: '2026-11-07', total: 2, input: 2, output: 0, cacheRead: 0, cacheWrite: 0,
        models: [{ model: 'a/model', total: 2 }] },
    ])
    expect(report.calendar[0]!.models).toEqual(report.selectedDay!.byModel.map(({ modelId, total }) => ({ model: modelId, total })))
    expect(report.daily.at(-1)).toEqual({ date: '2026-11-07', total: 2, input: 2, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 })
    expect(buildTokenUsageReport([], {}, 'all', now).calendar).toEqual([])
  })

  test('Given 多个模型 When 汇总 Then 按总量排行并给出占比与估算成本，未收录单价的模型单独计数', () => {
    const records = [rec({ model: 'gpt-6.1-sol', input: 1_000_000, output: 0, cacheRead: 0 }), rec({ model: 'some-unknown-model', input: 10 })]
    const report = buildTokenUsageReport(records, {}, '7d', now)
    expect(report.byModel[0]).toMatchObject({ modelId: 'gpt-6.1-sol', cost: 2 })
    expect(report.byModel[0]!.share).toBeCloseTo(1_000_000 / report.totals.total)
    expect(report.byModel[1]!.cost).toBeUndefined()
    expect(report.totals.unpricedModels).toBe(1)
    expect(report.totals.cost).toBeCloseTo(2)
  })

  test('Given 一个会话混用多个模型 When 汇总会话 Then 会话内也有各模型排行，并带标题与父会话', () => {
    const records = [rec({ model: 'gpt-6.1-sol', session: 'p' }), rec({ model: 'deepseek-v4.1-flash', session: 'p', input: 5000 })]
    const report = buildTokenUsageReport(records, { p: { title: 'Fusion 调研', parentSessionId: 'root' } }, 'all', now)
    const session = report.sessions[0]!
    expect(session).toMatchObject({ sessionId: 'p', title: 'Fusion 调研', parentSessionId: 'root', records: 2 })
    expect(session.models.map((item) => item.modelId)).toEqual(['deepseek-v4.1-flash', 'gpt-6.1-sol'])
  })

  test('Given 时间范围 When 计算起点 Then 近 7 天含今天共 7 个自然日', () => {
    expect(rangeStart('7d', now)).toBe(new Date(2026, 10, 1).getTime())
    expect(rangeStart('all', now)).toBe(0)
  })

  test('Given 带渠道前缀与思考后缀的模型名 When 查单价 Then 能匹配到基础模型', () => {
    expect(findModelPrice('openai/gpt-6.1-sol')).not.toBeNull()
    expect(findModelPrice('kimi-k3.1-pro-high')).not.toBeNull()
    expect(estimateCost('nope-model-x', { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 })).toBeNull()
  })
})
