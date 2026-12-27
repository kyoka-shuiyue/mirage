import { describe, expect, test } from 'bun:test'
import { createStore } from 'jotai'
import { buildTokenUsageReport, type UsageRecord } from '../../../main/lib/token-usage-report'
import { localDateKey } from '../settings/token-usage-format'
import { createWelcomeUsageAtom } from './useWelcomeUsage'
import { buildWelcomeUsage, recentModelUsage, type WelcomeUsageSource } from './welcome-usage'

// 元旦是周五。用本地零点附近的记录，避免 UTC 日期和自然周边界被混淆。
const at = (offset: number): number => new Date(2027, 0, 1 + offset, 0, 1).getTime()
const record = (offset: number, usage: Partial<UsageRecord>): UsageRecord => ({
  t: at(offset), model: 'test', session: 'a', kind: 'agent',
  input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...usage,
})
const empty = (generatedAt: number): WelcomeUsageSource => ({ generatedAt, calendar: [], daily: [] })

describe('欢迎页用量和设置页采用同一份本机记录', () => {
  test('模型排行跨年汇总最近 7 和 30 个自然日，当天计入，未来与范围外记录不计入', () => {
    const report = buildTokenUsageReport([
      record(-30, { input: 900, model: 'old' }), record(-29, { input: 150, model: 'b' }),
      record(-7, { input: 50, model: 'b' }), record(-6, { cacheRead: 50, model: 'a' }),
      record(-3, { input: 10, model: 'c' }), record(-1, { output: 5, model: 'd' }),
      record(0, { output: 35, model: 'a' }), record(1, { output: 500, model: 'next' }),
    ], {}, 'all', at(0))
    const { days } = buildWelcomeUsage(report)
    expect(recentModelUsage(days, 7)).toEqual({ total: 100, top: [
      { model: 'a', count: 85, share: .85 }, { model: 'c', count: 10, share: .1 },
      { model: 'd', count: 5, share: .05 },
    ] })
    const month = recentModelUsage(days, 30)
    expect(month.total).toBe(300)
    expect(month.top.map(item => item.model)).toEqual(['b', 'a', 'c'])
    expect(month.top[0]?.share).toBeCloseTo(2 / 3)
  })

  test('没有用量或缺少模型明细时不制造排行，缺项也不从分母扣除', () => {
    const data = buildWelcomeUsage(empty(at(0)))
    expect(recentModelUsage(data.days, 7)).toEqual({ total: 0, top: [] })
    const report = buildTokenUsageReport([record(0, { output: 20 })], {}, 'all', at(0))
    const mixed = buildWelcomeUsage({ ...report, calendar: [...report.calendar.filter(day => day.total > 0), { date: localDateKey(at(-2)), total: 80 }] })
    expect(recentModelUsage(mixed.days, 7).top[0]?.share).toBe(.2)
  })

  test('跨年时只累加本周一以来的四类用量，按输入侧总量计算命中率', () => {
    const report = buildTokenUsageReport([
      record(-5, { input: 100_000 }), record(-4, { input: 900 }),
      record(-1, { kind: 'chat', output: 500 }), record(0, { input: 10, output: 200, cacheRead: 80, cacheWrite: 10 }),
    ], {}, '7d', at(0))
    const data = buildWelcomeUsage(report)
    expect(data.today).toMatchObject({ date: '2027-01-01', total: 300, future: false })
    expect(data.todayCacheRate).toBeCloseTo(0.8)
    expect(data.weekTotal).toBe(1700)
    expect(data.weekCacheRate).toBeCloseTo(0.08)
    expect(data.streak).toBe(2)
    expect(data.activeDays).toBe(4)
    expect(data.days.slice(-7).map(day => day.total)).toEqual([900, 0, 0, 500, 300, 0, 0])
    expect(data.days.slice(-2).every(day => day.future && day.level === 0)).toBe(true)
  })

  test('周一空白页保留本地闰日，并将未来六天留空，缺少输入时不展示虚假命中率', () => {
    const data = buildWelcomeUsage(empty(new Date(2024, 2, 4, 23, 59).getTime()))
    expect(data.days).toHaveLength(53 * 7)
    expect(new Set(data.days.map(day => day.date)).size).toBe(53 * 7)
    expect(data.days.at(-11)?.date).toBe('2024-02-29')
    expect(data.days.at(-7)).toBe(data.today)
    expect(data.days.filter(day => day.future)).toHaveLength(6)
    expect(data.days.every(day => day.level === 0)).toBe(true)
    expect(data).toMatchObject({ todayCacheRate: null, weekCacheRate: null, weekTotal: 0, streak: 0, activeDays: 0 })
    const outputOnly = buildWelcomeUsage(buildTokenUsageReport([record(0, { output: 3 })], {}, '7d', at(0)))
    expect(outputOnly).toMatchObject({ todayCacheRate: null, weekCacheRate: null, weekTotal: 3 })
  })

  test('周日是最后一格，连续活跃可超出网格，单个峰值不抹平普通日期的色阶', () => {
    const calendar = Array.from({ length: 410 }, (_, i) => ({
      date: localDateKey(at(2 - i)), total: i === 0 ? 1e10 : (i % 5 + 1) ** 2,
    }))
    const data = buildWelcomeUsage({ ...empty(at(2)), calendar })
    expect(data.days.at(-1)).toBe(data.today)
    expect(data.streak).toBe(410)
    expect(data.activeDays).toBe(371)
    expect(data.days.slice(-6).map(day => day.level)).toEqual([1, 5, 4, 3, 2, 5])
    expect(buildWelcomeUsage({ ...empty(at(3)), calendar }).streak).toBe(0)
  })
})

describe('欢迎页按窗口共享读取', () => {
  test('分屏并发、短时间重复聚焦只扫描一次，手动刷新可以跳过缓存', async () => {
    const store = createStore()
    const ranges: string[] = []
    const usage = createWelcomeUsageAtom(async range => {
      ranges.push(range)
      return empty(at(0))
    }, () => at(0))
    expect(store.get(usage).loading).toBe(true)
    await Promise.all([store.set(usage), store.set(usage)])
    await store.set(usage)
    expect(ranges).toEqual(['7d'])
    await store.set(usage, 'refresh')
    expect(ranges).toEqual(['7d', '7d'])
    expect(store.get(usage)).toMatchObject({ loading: false, error: null, data: { weekTotal: 0 } })
  })

  test('离开欢迎页完成首轮，立即新建空会话仍能看到最新用量', async () => {
    const store = createStore()
    let report = empty(at(0))
    const usage = createWelcomeUsageAtom(async () => report, () => at(0))
    await store.set(usage, 'mount')
    expect(store.get(usage).data?.weekTotal).toBe(0)
    report = buildTokenUsageReport([record(0, { input: 18 })], {}, '7d', at(0))
    await store.set(usage, 'mount')
    expect(store.get(usage).data?.weekTotal).toBe(18)
  })

  test('首次扫描期间多次完结只补读一次，取到最后一次结束的用量', async () => {
    const store = createStore()
    const slow = Promise.withResolvers<WelcomeUsageSource>()
    let scans = 0
    const usage = createWelcomeUsageAtom(async () => {
      if (++scans === 1) return slow.promise
      return buildTokenUsageReport([record(0, { input: 3 }), record(0, { output: 7 })], {}, '7d', at(0))
    }, () => at(0))
    const loading = store.set(usage, 'mount')
    await Promise.all([store.set(usage, 'complete'), store.set(usage, 'complete')])
    expect(scans).toBe(1)
    slow.resolve(empty(at(0)))
    await loading
    expect(scans).toBe(2)
    expect(store.get(usage)).toMatchObject({ loading: false, data: { weekTotal: 10 } })
  })

  test('失败不泄露内部路径，允许立即重试，刷新失败时保留同日摘要', async () => {
    const store = createStore()
    let fail = true
    const usage = createWelcomeUsageAtom(async () => {
      if (fail) throw new Error('内部路径')
      return empty(at(0))
    }, () => at(0))
    await store.set(usage)
    expect(store.get(usage)).toMatchObject({ data: null, error: '暂时无法读取本机用量', loading: false })
    fail = false
    await store.set(usage, 'refresh')
    expect(store.get(usage).error).toBeNull()
    fail = true
    await store.set(usage, 'refresh')
    expect(store.get(usage).data?.today.date).toBe('2027-01-01')
    expect(store.get(usage).error).toBeTruthy()
  })

  test('周一重读只保留带日期的旧统计，两个分屏共享更新，完成便切换到新的自然周', async () => {
    const store = createStore()
    let now = at(2)
    const monday = Promise.withResolvers<WelcomeUsageSource>()
    let calls = 0
    const usage = createWelcomeUsageAtom(async () => {
      if (++calls === 1) return buildTokenUsageReport([record(2, { input: 83 })], {}, '7d', now)
      return monday.promise
    }, () => now)
    await store.set(usage)
    const sunday = store.get(usage).data ?? undefined
    expect(sunday?.weekTotal).toBe(83)
    now = at(3)
    const pending = store.set(usage, 'focus')
    await store.set(usage, 'focus')
    expect(calls).toBe(2)
    expect(store.get(usage)).toMatchObject({ day: '2027-01-04', data: null, loading: true })
    expect(store.get(usage).previousDay).toBe(sunday)
    monday.resolve(empty(now))
    await pending
    expect(store.get(usage).data?.weekTotal).toBe(0)
    expect(store.get(usage).data?.today.date).toBe('2027-01-04')
    expect(store.get(usage).previousDay).toBeUndefined()
  })

  test('跨年重读失败不继续展示上年度数值，手动重试读取新的日期', async () => {
    let now = at(-1)
    const store = createStore()
    const result = Promise.withResolvers<WelcomeUsageSource>()
    let count = 0
    const usage = createWelcomeUsageAtom(() => ++count === 2 ? result.promise : Promise.resolve(empty(now)), () => now)
    await store.set(usage)
    now = at(0)
    const pending = store.set(usage)
    expect(store.get(usage).previousDay?.today.date).toBe('2026-12-31')
    result.reject(new Error('内部读取失败'))
    await pending
    expect(store.get(usage)).toMatchObject({ data: null, loading: false, error: '暂时无法读取本机用量' })
    expect(store.get(usage).previousDay).toBeUndefined()
    await store.set(usage, 'refresh')
    expect(store.get(usage).data?.today.date).toBe('2027-01-01')
    expect(store.get(usage).error).toBeNull()
  })

  test('跨日后新请求立即生效，迟到的旧结果不能覆盖新日期', async () => {
    const store = createStore()
    let now = at(0)
    const previous = Promise.withResolvers<WelcomeUsageSource>()
    const usage = createWelcomeUsageAtom(() => now === at(0) ? previous.promise : Promise.resolve(empty(now)), () => now)
    const first = store.set(usage)
    now = at(1)
    await store.set(usage)
    previous.resolve(empty(at(0)))
    await first
    expect(store.get(usage).data?.today.date).toBe('2027-01-02')
  })
})
