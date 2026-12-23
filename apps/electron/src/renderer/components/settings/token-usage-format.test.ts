import { describe, expect, test } from 'bun:test'
import type { TokenUsageModelRow } from '@proma/shared'
import {
  allModelsUnpriced,
  average,
  barRatios,
  bucketShares,
  cacheHitRate,
  formatClock,
  formatCost,
  formatDateTime,
  formatDayLabel,
  formatDayLong,
  formatExactTokens,
  formatHitRate,
  formatHourRange,
  formatPercentChange,
  formatRelativeTime,
  formatShare,
  formatTokens,
  localDateKey,
  peakIndex,
  percentChange,
  rangeCopy,
  sessionModelRows,
  sumBuckets,
  summarizeModelIds,
  trendValue,
  unpricedModelIds,
} from './token-usage-format'

describe('Token 数字格式', () => {
  test('K/M/B 统一保留 1 位小数，小于 1000 原样输出', () => {
    expect(formatTokens(0)).toBe('0')
    expect(formatTokens(999)).toBe('999')
    expect(formatTokens(1_000)).toBe('1.0K')
    expect(formatTokens(1_234)).toBe('1.2K')
    expect(formatTokens(34_560)).toBe('34.6K')
    expect(formatTokens(2_989_056)).toBe('3.0M')
    expect(formatTokens(705_300_000)).toBe('705.3M')
    expect(formatTokens(1_234_567_890)).toBe('1.2B')
    expect(formatTokens(-5)).toBe('0')
    expect(formatTokens(Number.NaN)).toBe('0')
  })

  test('四舍五入凑满 1000 时进位到下一个单位', () => {
    expect(formatTokens(999_999)).toBe('1.0M')
    expect(formatTokens(999_950_000)).toBe('1.0B')
    expect(formatTokens(999.6)).toBe('1.0K')
  })

  test('精确值带千分位，供悬浮提示使用', () => {
    expect(formatExactTokens(1_234_567)).toBe('1,234,567')
    expect(formatExactTokens(0)).toBe('0')
    expect(formatExactTokens(-3)).toBe('0')
  })
})

describe('成本与占比文本', () => {
  test('成本保留两位小数，极小值与缺省单独表示', () => {
    expect(formatCost(1.234)).toBe('$1.23')
    expect(formatCost(1_234.5)).toBe('$1,234.50')
    expect(formatCost(0)).toBe('$0.00')
    expect(formatCost(0.004)).toBe('<$0.01')
    expect(formatCost(undefined)).toBe('未计价')
  })

  test('占比保留 1 位小数，极小与满格有特殊写法', () => {
    expect(formatShare(0.3123)).toBe('31.2%')
    expect(formatShare(0)).toBe('0%')
    expect(formatShare(0.0004)).toBe('<0.1%')
    expect(formatShare(1)).toBe('100%')
  })
})

describe('同期对比', () => {
  test('上升、下降、持平都给出方向与幅度', () => {
    expect(percentChange(150, 100)).toEqual({ direction: 'up', percent: 50 })
    expect(percentChange(75, 100)).toEqual({ direction: 'down', percent: 25 })
    expect(percentChange(100, 100)).toEqual({ direction: 'flat', percent: 0 })
  })

  test('没有上一周期或上一周期为 0 时无法对比，返回 undefined', () => {
    expect(percentChange(100, undefined)).toBeUndefined()
    expect(percentChange(100, 0)).toBeUndefined()
    expect(percentChange(Number.NaN, 100)).toBeUndefined()
  })

  test('百分比文本：小数一位，上千后取整并带千分位', () => {
    expect(formatPercentChange({ direction: 'up', percent: 12.34 })).toBe('12.3%')
    expect(formatPercentChange({ direction: 'up', percent: 1264.1 })).toBe('1,264%')
    expect(formatPercentChange({ direction: 'flat', percent: 0 })).toBe('持平')
  })
})

describe('时间范围文案', () => {
  test('今日、近 7 天、近 30 天有对比后缀，全部没有', () => {
    expect(rangeCopy('today').compareLabel).toBe('较昨日同期')
    expect(rangeCopy('7d').compareLabel).toBe('较前 7 天')
    expect(rangeCopy('30d').compareLabel).toBe('较前 30 天')
    expect(rangeCopy('all').compareLabel).toBeUndefined()
  })

  test('周期标题不沿用旧协议的七天和九十天补充数据', () => {
    expect(rangeCopy('today').trendTitle).toBe('今天')
    expect(rangeCopy('30d').trendTitle).toBe('近 30 天')
    expect(rangeCopy('all').trendTitle).toBe('全部')
  })
})

describe('日期与时间', () => {
  const noon = new Date(2026, 10, 7, 14, 5, 0).getTime()

  test('本地日期键、时钟与日期时间', () => {
    expect(localDateKey(noon)).toBe('2026-11-07')
    expect(formatClock(noon)).toBe('14:05')
    expect(formatDateTime(noon)).toBe('2026-11-07 14:05')
    expect(formatHourRange(9)).toBe('09:00–10:00')
  })

  test('柱子标签：今天、昨天、其余用 月/日', () => {
    expect(formatDayLabel('2026-11-07', '2026-11-07')).toBe('今天')
    expect(formatDayLabel('2026-11-06', '2026-11-07')).toBe('昨天')
    expect(formatDayLabel('2026-11-01', '2026-11-07')).toBe('11/01')
    // 跨月、跨年的昨天
    expect(formatDayLabel('2026-12-31', '2027-01-01')).toBe('昨天')
  })

  test('完整日期带星期，今天会注明', () => {
    expect(formatDayLong('2026-11-06', '2026-11-07')).toBe('11 月 6 日 周五')
    expect(formatDayLong('2026-11-07', '2026-11-07')).toBe('11 月 7 日 周六（今天）')
    expect(formatDayLong('坏数据', '2026-11-07')).toBe('坏数据')
  })

  test('相对时间：分钟、小时、昨天、天、日期', () => {
    const now = Date.UTC(2026, 9, 31, 12, 0, 0)
    expect(formatRelativeTime(now - 20_000, now)).toBe('刚刚')
    expect(formatRelativeTime(now - 12 * 60_000, now)).toBe('12 分钟前')
    expect(formatRelativeTime(now - 3 * 3_600_000, now)).toBe('3 小时前')
    expect(formatRelativeTime(now - 30 * 3_600_000, now)).toBe('昨天')
    expect(formatRelativeTime(now - 5 * 86_400_000, now)).toBe('5 天前')
    expect(formatRelativeTime(now - 45 * 86_400_000, now)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('占比与缓存命中率', () => {
  const sample = { input: 133_280, output: 39_106, cacheRead: 2_989_056, cacheWrite: 0 }

  test('四类占比之和为 1，总量为 0 时全部为 0', () => {
    const shares = bucketShares(sample)
    expect(Object.values(shares).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10)
    expect(shares.cacheRead).toBeGreaterThan(0.9)
    expect(bucketShares({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
    expect(sumBuckets(sample)).toBe(3_161_442)
  })

  test('命中率只看输入侧，不含输出；无输入时为空', () => {
    expect(cacheHitRate(sample)).toBeCloseTo(2_989_056 / (133_280 + 2_989_056), 10)
    expect(cacheHitRate({ input: 0, output: 500, cacheRead: 0, cacheWrite: 0 })).toBeUndefined()
  })

  test('命中率文本：接近满格不带小数，缺省显示破折号', () => {
    expect(formatHitRate(0.9712)).toBe('97.1%')
    expect(formatHitRate(0.999)).toBe('100%')
    expect(formatHitRate(undefined)).toBe('—')
  })
})

describe('趋势柱高', () => {
  test('按最大值换算比例，很小的非零值保留最小可见高度', () => {
    expect(barRatios([100, 50, 0])).toEqual([1, 0.5, 0])
    const ratios = barRatios([1_000_000, 1])
    expect(ratios[0]).toBe(1)
    expect(ratios[1]).toBe(0.04)
  })

  test('全 0、负数与非法值一律为 0，不产生 NaN', () => {
    expect(barRatios([0, 0, 0])).toEqual([0, 0, 0])
    expect(barRatios([])).toEqual([])
    expect(barRatios([-5, Number.NaN, 10])).toEqual([0, 0, 1])
  })

  test('最大值下标：并列取最近，全 0 为 -1', () => {
    expect(peakIndex([1, 9, 3])).toBe(1)
    expect(peakIndex([9, 1, 9])).toBe(2)
    expect(peakIndex([0, 0])).toBe(-1)
  })

  test('平均值把没有用量的天也算进分母，全 0 或空时为 0', () => {
    expect(average([10, 20, 0, 30])).toBe(15)
    expect(average([0, 0])).toBe(0)
    expect(average([])).toBe(0)
    expect(average([Number.NaN, 10])).toBe(5)
  })

  test('成本维度取 cost，Token 维度取 total', () => {
    const point = { total: 1_200, cost: 3.5 }
    expect(trendValue(point, 'tokens')).toBe(1_200)
    expect(trendValue(point, 'cost')).toBe(3.5)
  })
})

describe('模型与会话', () => {
  function model(modelId: string, total: number, cost?: number): TokenUsageModelRow {
    return { modelId, input: total, output: 0, cacheRead: 0, cacheWrite: 0, total, records: 1, sessions: 1, share: 0, ...(cost === undefined ? {} : { cost }) }
  }

  test('未计价模型按 cost 缺省识别；全部未计价时总成本不当作 $0.00', () => {
    const rows = [model('a', 100, 1), model('b', 50), model('c', 10)]
    expect(unpricedModelIds(rows)).toEqual(['b', 'c'])
    expect(allModelsUnpriced(rows)).toBe(false)
    expect(allModelsUnpriced([model('b', 50)])).toBe(true)
    expect(allModelsUnpriced([])).toBe(false)
  })

  test('会话内模型占比按该会话总量重算并降序，不沿用全局占比', () => {
    const rows = sessionModelRows({ total: 400, models: [model('small', 100), model('big', 300)] })
    expect(rows.map((row) => row.modelId)).toEqual(['big', 'small'])
    expect(rows[0]!.share).toBeCloseTo(0.75, 10)
    expect(rows[1]!.share).toBeCloseTo(0.25, 10)
  })

  test('会话总量缺失时退回按模型合计计算，避免除以 0', () => {
    const rows = sessionModelRows({ total: 0, models: [model('a', 30), model('b', 10)] })
    expect(rows[0]!.share).toBeCloseTo(0.75, 10)
    expect(sessionModelRows({ total: 0, models: [] })).toEqual([])
  })

  test('模型摘要最多两个，其余折叠成 +N', () => {
    expect(summarizeModelIds([])).toBe('')
    expect(summarizeModelIds([{ modelId: 'a' }])).toBe('a')
    expect(summarizeModelIds([{ modelId: 'a' }, { modelId: 'b' }, { modelId: 'c' }, { modelId: 'd' }])).toBe('a、b +2')
  })
})
