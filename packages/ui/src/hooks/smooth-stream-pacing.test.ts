import { describe, expect, test } from 'bun:test'
import {
  BURST_GAP_MS,
  END_DRAIN_MS,
  MAX_LAG_CHARS,
  MAX_PERIOD_MS,
  MIN_DRAIN_MS,
  MIN_PERIOD_MS,
  classifyContentChange,
  createPacingState,
  planFrame,
  registerAppend,
  type PacingState,
} from './smooth-stream-pacing'

/** 一次模拟：按 60fps 推进时间，在指定时刻追加字符，记录每一帧已展示的字符数 */
interface Append {
  at: number
  chars: number
}

interface SimOptions {
  appends: Append[]
  /** 流结束的时间；省略表示整个模拟期间一直在流式 */
  endAt?: number
  /** 模拟总时长（ms） */
  until: number
}

interface FramePoint {
  t: number
  /** 到这一帧为止已展示 */
  shown: number
  /** 到这一帧为止已收到 */
  received: number
}

interface SimResult {
  frames: FramePoint[]
  /** 每次字符数增长发生的时刻 */
  growthTimes: number[]
  /** 每一帧新展示的字符数 */
  perFrame: number[]
}

const FRAME = 1000 / 60

function simulate({ appends, endAt, until }: SimOptions): SimResult {
  let state: PacingState = createPacingState()
  let queue = 0
  let shown = 0
  let received = 0
  let lastFrameAt: number | null = null
  let streamEndedAt: number | null = null
  const pending = [...appends].sort((a, b) => a.at - b.at)
  const frames: FramePoint[] = []
  const growthTimes: number[] = []
  const perFrame: number[] = []

  for (let t = 0; t <= until; t += FRAME) {
    // 本帧开始前到达的增量
    while (pending.length > 0 && pending[0]!.at <= t) {
      const next = pending.shift()!
      state = registerAppend(state, next.at, next.chars)
      if (streamEndedAt !== null) streamEndedAt = next.at
      queue += next.chars
      received += next.chars
    }
    if (endAt !== undefined && t >= endAt && streamEndedAt === null) streamEndedAt = endAt

    if (queue > 0) {
      const plan = planFrame({ state, now: t, lastFrameAt, queueLength: queue, streamEndedAt })
      state = plan.state
      lastFrameAt = t
      if (plan.count > 0) {
        queue -= plan.count
        shown += plan.count
        growthTimes.push(t)
      }
      perFrame.push(plan.count)
    } else {
      lastFrameAt = null
      perFrame.push(0)
    }
    frames.push({ t, shown, received })
  }
  return { frames, growthTimes, perFrame }
}

/** 区间内相邻两次增长之间的最大间隔（ms）；区间两端也算一次间隔 */
function maxGapBetweenGrowth(growthTimes: number[], from: number, to: number): number {
  const inside = growthTimes.filter((t) => t >= from && t <= to)
  const points = [from, ...inside, to]
  let gap = 0
  for (let i = 1; i < points.length; i++) gap = Math.max(gap, points[i]! - points[i - 1]!)
  return gap
}

function shownAt(result: SimResult, time: number): number {
  let value = 0
  for (const frame of result.frames) {
    if (frame.t > time) break
    value = frame.shown
  }
  return value
}

describe('突发到达的文字（Codex 思考摘要）按到达节奏匀速展示', () => {
  // 每 2.5 秒到达 500 字
  const bursts: Append[] = Array.from({ length: 6 }, (_, i) => ({ at: 1000 + i * 2500, chars: 500 }))

  test('第一次突发之后的每一段都摊开到下一段到达之前，中间没有长空档', () => {
    const result = simulate({ appends: bursts, until: 1000 + 5 * 2500 + 2500 })
    // 从第三段起周期估计已稳定：整个周期里文字持续增长
    for (let i = 2; i < 5; i++) {
      const start = bursts[i]!.at
      const gap = maxGapBetweenGrowth(result.growthTimes, start + 50, start + 2400)
      expect(gap).toBeLessThanOrEqual(100)
    }
  })

  test('旧算法的症状：一段到达后 0.5 秒内就全部展示完。现在同一时刻只展示一小部分', () => {
    const result = simulate({ appends: bursts, until: 1000 + 5 * 2500 + 2500 })
    const start = bursts[3]!.at
    const afterHalfSecond = shownAt(result, start + 500) - shownAt(result, start)
    expect(afterHalfSecond).toBeLessThan(200) // 500 字里最多展示 40%
    expect(afterHalfSecond).toBeGreaterThan(50) // 但一直在动，不是空等
  })

  test('单帧展示的字数很小，不会一帧蹦出一大段', () => {
    const result = simulate({ appends: bursts, until: 1000 + 5 * 2500 + 2500 })
    // 第 2 段起（周期已学到）：每帧不超过 ~12 个字
    const steady = result.frames
      .map((frame, index) => ({ frame, count: result.perFrame[index]! }))
      .filter(({ frame }) => frame.t >= bursts[2]!.at)
      .map(({ count }) => count)
    expect(Math.max(...steady)).toBeLessThanOrEqual(12)
  })

  test('展示进度与收到的进度之间的滞后有上界（不超过一整段的 1.2 倍）', () => {
    const result = simulate({ appends: bursts, until: 1000 + 5 * 2500 + 2500 })
    const lags = result.frames
      .filter((frame) => frame.t >= bursts[1]!.at)
      .map((frame) => frame.received - frame.shown)
    expect(Math.max(...lags)).toBeLessThanOrEqual(600)
  })

  test('第一次突发还不知道周期：时间随字数增长（每字至少 1ms），不会一帧蹦出一大段', () => {
    const result = simulate({ appends: [{ at: 0, chars: 500 }], until: 2000 })
    expect(shownAt(result, 250)).toBeLessThan(350)
    expect(shownAt(result, 700)).toBe(500)
    expect(Math.max(...result.perFrame)).toBeLessThanOrEqual(40)
  })

  test('首次收到短增量，当帧显示首字，此后每帧继续，直至排空', () => {
    const result = simulate({ appends: [{ at: 0, chars: 6 }], until: 600 })
    expect(result.perFrame.slice(0, 6)).toEqual([1, 1, 1, 1, 1, 1])
    expect(shownAt(result, 100)).toBe(6)
  })

  test('间隔数秒后只到一个字，在第一帧显示，不等待估计的到达周期', () => {
    const result = simulate({ appends: [{ at: 0, chars: 1 }, { at: 5000, chars: 1 }], until: 5100 })
    expect(result.frames.find((frame) => frame.received === 2)?.shown).toBe(2)
  })

  test('周期估计会被限制在 150ms ~ 4s', () => {
    let state = createPacingState()
    state = registerAppend(state, 0, 10)
    state = registerAppend(state, 20_000, 10)
    expect(state.periodMs).toBe(MAX_PERIOD_MS)

    let fast = createPacingState()
    fast = registerAppend(fast, 0, 10)
    fast = registerAppend(fast, BURST_GAP_MS + 1, 10)
    expect(fast.periodMs).toBe(MIN_PERIOD_MS)
  })

  test('周期估计用指数平均：间隔变化时逐步靠拢，而不是被一次异常值带跑', () => {
    let state = createPacingState()
    state = registerAppend(state, 0, 10)
    state = registerAppend(state, 2000, 10) // 第一次测到 2000
    expect(state.periodMs).toBe(2000)
    state = registerAppend(state, 2000 + 1000, 10) // 间隔 1000
    expect(state.periodMs).toBeGreaterThan(1000)
    expect(state.periodMs).toBeLessThan(2000)
  })
})

describe('逐 token 的快速流保持低延迟', () => {
  // 每 50ms 到达 50 字
  const stream: Append[] = Array.from({ length: 40 }, (_, i) => ({ at: 100 + i * 50, chars: 50 }))

  test('每一段到达后 2 帧内就有新字符出现', () => {
    const result = simulate({ appends: stream, until: 2300 })
    for (const append of stream.slice(2, 30)) {
      const before = shownAt(result, append.at - 1)
      const soon = shownAt(result, append.at + 2 * FRAME + 1)
      expect(soon).toBeGreaterThan(before)
    }
  })

  test('稳态下积压不超过一次增量的两倍，滞后约 0.1 秒', () => {
    const result = simulate({ appends: stream, until: 2300 })
    const lags = result.frames
      .filter((frame) => frame.t >= 600 && frame.t <= 2000)
      .map((frame) => frame.received - frame.shown)
    expect(Math.max(...lags)).toBeLessThanOrEqual(120)
  })

  test('周期估计不会被快速流拉长：一直属于同一次突发', () => {
    let state = createPacingState()
    for (const append of stream) state = registerAppend(state, append.at, append.chars)
    expect(state.hasPeriod).toBe(false)
  })

  test('新增量至少留 MIN_DRAIN_MS 展示：截止时间不会落在过去', () => {
    let state = createPacingState()
    state = registerAppend(state, 0, 5)
    state = registerAppend(state, 100, 5) // 距上一次不足 BURST_GAP_MS：同一次突发
    expect(state.deadlineAt).toBeGreaterThanOrEqual(100 + MIN_DRAIN_MS)
  })
})

describe('积压追赶', () => {
  test('一次到达远超上限的积压：超出部分被追回到上限附近，且单帧字数有限、不会一帧蹦完', () => {
    const result = simulate({ appends: [{ at: 0, chars: 6000 }], until: 4000 })
    const lag = (time: number): number => 6000 - shownAt(result, time)
    expect(lag(2500)).toBeLessThanOrEqual(MAX_LAG_CHARS + 300)
    expect(Math.max(...result.perFrame)).toBeLessThan(150)
    // 追赶期间也一直在动
    expect(maxGapBetweenGrowth(result.growthTimes, 0, 2500)).toBeLessThanOrEqual(50)
  })

  test('积压未超过上限时不触发追赶：展示速度只由摊开时间决定', () => {
    // 周期学到 2.5 秒后，800 字（低于上限 1200）摊开到约 2.75 秒
    const appends: Append[] = [0, 2500, 5000].map((at) => ({ at, chars: 800 }))
    const result = simulate({ appends, until: 8000 })
    const afterThirdBurst = shownAt(result, 5300) - shownAt(result, 5000)
    expect(afterThirdBurst).toBeGreaterThan(50)
    expect(afterThirdBurst).toBeLessThan(150)
  })
})

describe('流结束排空', () => {
  test('流结束后剩余字符在 END_DRAIN_MS 内排空，且是逐帧递减而不是一帧蹦完', () => {
    // 一段 2000 字的突发（周期 4 秒），在到达 0.3 秒后流结束
    const base: Append[] = [{ at: 0, chars: 100 }, { at: 3000, chars: 2000 }]
    const endAt = 3300
    const result = simulate({ appends: base, endAt, until: endAt + END_DRAIN_MS + 200 })
    const total = 2100
    expect(shownAt(result, endAt + END_DRAIN_MS + FRAME)).toBe(total)

    const afterEnd = result.frames
      .map((frame, index) => ({ t: frame.t, count: result.perFrame[index]! }))
      .filter(({ t }) => t > endAt && t <= endAt + END_DRAIN_MS)
    expect(afterEnd.filter(({ count }) => count > 0).length).toBeGreaterThanOrEqual(8)
  })

  test('剩余很少时流结束，也只是尽快展示完，不会拖延', () => {
    const result = simulate({ appends: [{ at: 0, chars: 20 }], endAt: 10, until: 600 })
    expect(shownAt(result, 10 + END_DRAIN_MS + FRAME)).toBe(20)
  })
})

describe('稀疏增量', () => {
  test('估计速度低于每帧一字时，有字就继续展示，不丢字也不多出字', () => {
    const appends: Append[] = [0, 2500, 5000].map((at) => ({ at, chars: 40 }))
    const result = simulate({ appends, until: 9000 })
    expect(shownAt(result, 9000)).toBe(120)
    const steady = result.perFrame.slice(Math.ceil(2600 / FRAME))
    expect(steady.every((count) => count === 0 || count === 1)).toBe(true)
  })

  test('队列为空时不累计欠账', () => {
    const state: PacingState = { ...createPacingState(), carry: 0.7 }
    const plan = planFrame({ state, now: 100, lastFrameAt: 84, queueLength: 0, streamEndedAt: null })
    expect(plan.count).toBe(0)
    expect(plan.state.carry).toBe(0)
  })
})

describe('内容变化分类', () => {
  test('在末尾追加是正常流式，返回增量', () => {
    expect(classifyContentChange('你好', '你好，世界')).toEqual({ kind: 'append', delta: '，世界' })
  })

  test('完全相同没有变化', () => {
    expect(classifyContentChange('abc', 'abc')).toEqual({ kind: 'same' })
  })

  test('内容被替换（不是前缀关系）要重置，不能当作追加', () => {
    expect(classifyContentChange('旧内容', '新内容')).toEqual({ kind: 'reset' })
  })

  test('内容变短（回滚 / 重新生成）也是重置', () => {
    expect(classifyContentChange('abcdef', 'abc')).toEqual({ kind: 'reset' })
  })

  test('从空内容开始追加', () => {
    expect(classifyContentChange('', 'abc')).toEqual({ kind: 'append', delta: 'abc' })
  })
})
