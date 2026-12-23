/**
 * 流式文本的「按到达节奏匀速展示」纯计算（不依赖 DOM / React，便于单测）。
 *
 * 背景：Codex / GPT 的思考摘要不是逐 token 到达，而是每隔几秒一整段（几百字）地「突发」到达。
 * 旧做法每帧展示 queue/8，一段 600 字约 0.3 秒就全部显示完，然后空等到下一段——
 * 观感就是「卡住什么都没有 → 突然蹦出一大段」。
 *
 * 新做法：估计「突发」的到达周期 P（相邻两次突发起点的间隔，指数平均），
 * 把本次突发已入队的字符匀速摊开到约 P 的时间里展示，下一段到达时刚好接上，文字持续流动。
 *
 * - 突发：距上一次增量 ≥ BURST_GAP_MS 才算新的一次突发；之内的增量属于同一次突发（沿用截止时间）。
 * - 逐 token 的快速流（间隔远小于 BURST_GAP_MS）始终是同一次突发，截止时间只保证「至少 MIN_DRAIN_MS」，
 *   所以普通回复的延迟和之前一样低（约 0.1 秒），不会被拉长。
 * - 流结束：剩余字符在 END_DRAIN_MS 内排空，逐步而不是一次性蹦出。
 * - 积压上限：积压超过 MAX_LAG_CHARS 的部分会在 CATCHUP_MS 内追上，避免无限落后。
 *   正常的「摊开一个周期」本身就有最多约一个周期的滞后，这是为了连续而有意为之。
 */

/** 到达周期估计的下限 / 上限（ms） */
export const MIN_PERIOD_MS = 150
export const MAX_PERIOD_MS = 4000
/** 还没有测到任何周期时的初始估计（ms） */
export const DEFAULT_PERIOD_MS = 200
/** 距上一次增量至少这么久才算「新的一次突发」（ms） */
export const BURST_GAP_MS = 120
/** 周期估计的指数平均权重：越大越跟随最近一次间隔 */
export const PERIOD_EMA_ALPHA = 0.5
/** 摊开时间 = 周期 × 该系数；略大于 1，让下一段稍晚到时也不会出现空档 */
export const SPREAD_FACTOR = 1.1
/** 新增量至少留这么长时间展示完（ms）：保证快速流的低延迟 */
export const MIN_DRAIN_MS = 100
/**
 * 一次突发刚到达时，展示速度的上限（字符 / ms，即每个字至少 1ms）。
 * 第一次突发还不知道周期，只能用很短的默认时间；一大段文字若按默认值展示会在一帧内蹦出，
 * 所以突发越大，摊开的时间越长（600 字至少 0.6 秒）。逐 token 的小增量远低于这个速度，不受影响。
 */
export const MAX_BURST_RATE_PER_MS = 1
/** 流结束后排空剩余字符的最长时间（ms） */
export const END_DRAIN_MS = 250
/** 积压字符数上限；超出部分在 CATCHUP_MS 内追上 */
export const MAX_LAG_CHARS = 1200
export const CATCHUP_MS = 600
/** 单帧时间步的上限（ms）：标签页被后台挂起后回来，不会一次算出巨大步长 */
export const MAX_FRAME_DT_MS = 100
/** 计算「剩余时间」的下限（ms）：约一帧，截止时间一到就把尾巴一次排完 */
export const FRAME_MS = 16

export interface PacingState {
  /** 突发到达周期的估计（ms） */
  periodMs: number
  /** 是否已经测到过至少一个周期 */
  hasPeriod: boolean
  /** 最近一次增量到达的时间 */
  lastAppendAt: number | null
  /** 当前这次突发的起点 */
  burstStartAt: number | null
  /** 当前积压应当展示完的时间 */
  deadlineAt: number
  /** 展示多个字符时，保留速度估计的小数余量 */
  carry: number
}

export function createPacingState(): PacingState {
  return {
    periodMs: DEFAULT_PERIOD_MS,
    hasPeriod: false,
    lastAppendAt: null,
    burstStartAt: null,
    deadlineAt: 0,
    carry: 0,
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** 一段增量文本（chars 个字符）到达时更新节奏估计与截止时间 */
export function registerAppend(state: PacingState, now: number, chars: number): PacingState {
  const gap = state.lastAppendAt === null ? Infinity : now - state.lastAppendAt
  const startsBurst = state.burstStartAt === null || gap >= BURST_GAP_MS

  if (!startsBurst) {
    // 同一次突发里的后续增量：沿用截止时间，但至少留 MIN_DRAIN_MS 把新字符展示出来
    return {
      ...state,
      lastAppendAt: now,
      deadlineAt: Math.max(state.deadlineAt, now + MIN_DRAIN_MS),
    }
  }

  let periodMs = state.periodMs
  let hasPeriod = state.hasPeriod
  if (state.burstStartAt !== null) {
    const interval = clamp(now - state.burstStartAt, MIN_PERIOD_MS, MAX_PERIOD_MS)
    periodMs = hasPeriod
      ? PERIOD_EMA_ALPHA * interval + (1 - PERIOD_EMA_ALPHA) * state.periodMs
      : interval
    hasPeriod = true
  }

  return {
    ...state,
    periodMs,
    hasPeriod,
    lastAppendAt: now,
    burstStartAt: now,
    deadlineAt: now + clamp(
      Math.max(MIN_DRAIN_MS, periodMs * SPREAD_FACTOR, chars / MAX_BURST_RATE_PER_MS),
      MIN_DRAIN_MS,
      MAX_PERIOD_MS * SPREAD_FACTOR,
    ),
  }
}

export interface PlanFrameInput {
  state: PacingState
  /** 当前时间（ms） */
  now: number
  /** 上一次展示字符的帧时间；null 表示这是第一帧 */
  lastFrameAt: number | null
  /** 队列里还没展示的字符数 */
  queueLength: number
  /** 流结束的时间；null 表示流仍在进行 */
  streamEndedAt: number | null
}

export interface PlanFrameResult {
  /** 本帧要展示的字符数。有积压时至少展示一个。 */
  count: number
  state: PacingState
}

/** 计算本帧应展示多少个字符 */
export function planFrame({ state, now, lastFrameAt, queueLength, streamEndedAt }: PlanFrameInput): PlanFrameResult {
  if (queueLength <= 0) return { count: 0, state: state.carry === 0 ? state : { ...state, carry: 0 } }

  let endAt = state.deadlineAt
  if (streamEndedAt !== null) endAt = Math.min(endAt, streamEndedAt + END_DRAIN_MS)

  const remainingMs = Math.max(endAt - now, FRAME_MS)
  let ratePerMs = queueLength / remainingMs
  if (queueLength > MAX_LAG_CHARS) {
    ratePerMs = Math.max(ratePerMs, (queueLength - MAX_LAG_CHARS) / CATCHUP_MS)
  }

  const dt = lastFrameAt === null ? FRAME_MS : clamp(now - lastFrameAt, 0, MAX_FRAME_DT_MS)
  const owed = state.carry + ratePerMs * dt
  const count = Math.min(queueLength, Math.max(1, Math.floor(owed)))
  const carry = count >= queueLength ? 0 : Math.max(0, owed - count)
  return { count, state: { ...state, carry } }
}

export type ContentChange =
  | { kind: 'same' }
  | { kind: 'append'; delta: string }
  | { kind: 'reset' }

/** 判断内容变化：追加（正常流式）、不变、重置（重新生成 / 内容被替换，需要立刻同步） */
export function classifyContentChange(previous: string, next: string): ContentChange {
  if (next === previous) return { kind: 'same' }
  if (next.startsWith(previous)) return { kind: 'append', delta: next.slice(previous.length) }
  return { kind: 'reset' }
}
