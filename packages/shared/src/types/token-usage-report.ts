/**
 * 设置 → Token 用量 的报告数据（主进程扫描 ~/.mirage 会话记录后汇总）。
 * 成本为美元估算，只含基础单价；未收录单价的模型不计成本并单独计数。
 */

export type TokenUsageRange = 'today' | '7d' | '30d' | 'all'

export interface TokenUsageBreakdown {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** 四类之和 */
  total: number
}

/** 美元 / 百万 Token；零是有效的已知价格。 */
export interface TokenModelPrice {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export interface TokenUsageTotals extends TokenUsageBreakdown {
  /** 用量记录条数（每次模型请求一条） */
  records: number
  sessions: number
  /** 已计价部分的估算成本（美元） */
  cost: number
  /** 没有单价的模型数 */
  unpricedModels: number
}

export interface TokenUsageDailyPoint extends TokenUsageBreakdown {
  /** 本地日期 YYYY-MM-DD */
  date: string
  cost: number
}

/** 旧报告仅有日期和总量。新报告附四类用量和按总量降序排列的完整模型 ID。 */
export interface TokenUsageCalendarDay extends Partial<TokenUsageBreakdown> {
  date: string
  total: number
  models?: Array<{ model: string; total: number }>
}

export interface TokenUsageModelRow extends TokenUsageBreakdown {
  modelId: string
  /** 对这个完整模型 ID 当前实际生效的单价。 */
  unitPrice?: TokenModelPrice
  /** 记录里的供应商类型（如 openai-codex），可能缺失 */
  provider?: string
  records: number
  sessions: number
  /** 估算成本；未收录单价时为 undefined */
  cost?: number
  /** 占本时间范围总量的比例 0–1 */
  share: number
}

export interface TokenUsageSessionRow extends TokenUsageBreakdown {
  sessionId: string
  title: string
  kind: 'agent' | 'chat'
  /** 协作子会话的父会话 */
  parentSessionId?: string
  records: number
  cost?: number
  /** 最近一条记录时间（毫秒） */
  lastAt: number
  /** 该会话里各模型的用量排行 */
  models: TokenUsageModelRow[]
}

export interface TokenUsageFamily extends TokenUsageSessionRow {
  /** 主对话自己的用量。所有后代在 children 中各出现一次，按各自直接发生的用量计算。 */
  ownTotal: number
  children: TokenUsageSessionRow[]
}

export interface TokenUsageRanking {
  totals: TokenUsageTotals
  byModel: TokenUsageModelRow[]
  sessions: TokenUsageFamily[]
}

export interface TokenUsageBaseline {
  activeDays: number
  durationDays: number
  dailyTokens?: number
  dailyCost?: number
  minutes?: number
  hitRate?: number
}

export interface TokenUsageReport extends TokenUsageRanking {
  range: TokenUsageRange
  generatedAt: number
  totals: TokenUsageTotals
  /** 上一个同长度周期（今日对比昨日同一时刻）的总量与成本；没有记录时缺省 */
  previous?: { total: number; cost: number }
  /** 趋势：今日/近 7 天显示近 7 天，近 30 天显示 30 天，全部显示最近 90 天 */
  daily: TokenUsageDailyPoint[]
  /** 今日每小时总量（24 项），仅 range=today */
  hourly?: number[]
  activeDays: number
  /** 周期中至少有一条已计价用量的日期数。 */
  pricedActiveDays: number
  baseline: TokenUsageBaseline
  /** 全历史稀疏本地日历；没有记录的日期为零。 */
  calendar: TokenUsageCalendarDay[]
  selectedDay?: TokenUsageRanking & { date: string }
  firstRecordAt?: number
  lastRecordAt?: number
  pricingVersion: string
}
