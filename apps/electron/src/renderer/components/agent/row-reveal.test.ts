import { describe, expect, test } from 'bun:test'
import {
  ROW_REVEAL_DURATION_MS,
  ROW_REVEAL_MAX_TOTAL_MS,
  ROW_REVEAL_STAGGER_MS,
  findArrivedKeys,
  planRowReveals,
} from './row-reveal'

/** 一批行里最后一行入场完成的时间 */
function finishTime(delays: number[]): number {
  return Math.max(...delays) + ROW_REVEAL_DURATION_MS
}

describe('同批到达的行依次出现', () => {
  test('单独到达的一行立即入场', () => {
    expect(planRowReveals({ now: 1000, nextFreeAt: 0, count: 1 }).delays).toEqual([0])
  })

  test('同一帧到达的几行按到达顺序错开 35ms', () => {
    const { delays } = planRowReveals({ now: 1000, nextFreeAt: 0, count: 4 })
    expect(delays).toEqual([0, 35, 70, 105])
  })

  test('大批量到达时压缩间隔，整批在 300ms 内入场完成', () => {
    for (const count of [6, 10, 30, 150]) {
      const { delays } = planRowReveals({ now: 1000, nextFreeAt: 0, count })
      expect(finishTime(delays)).toBeLessThanOrEqual(ROW_REVEAL_MAX_TOTAL_MS)
      // 顺序保持：延迟不减
      for (let i = 1; i < delays.length; i++) expect(delays[i]!).toBeGreaterThanOrEqual(delays[i - 1]!)
    }
  })

  test('批量不大时仍然保持完整的 35ms 间隔，不被压缩', () => {
    const { delays } = planRowReveals({ now: 0, nextFreeAt: 0, count: 5 })
    expect(delays[1]! - delays[0]!).toBe(ROW_REVEAL_STAGGER_MS)
  })

  test('没有新行时不改变排队状态', () => {
    expect(planRowReveals({ now: 1000, nextFreeAt: 1200, count: 0 })).toEqual({ delays: [], nextFreeAt: 1200 })
  })
})

describe('前一批没排完时新行排在后面', () => {
  test('前一批还有 70ms 才排完：新行等它们先出现', () => {
    const first = planRowReveals({ now: 1000, nextFreeAt: 0, count: 3 })
    // 3 行占用 105ms，50ms 之后又来一行
    const second = planRowReveals({ now: 1050, nextFreeAt: first.nextFreeAt, count: 1 })
    expect(second.delays[0]).toBe(first.nextFreeAt - 1050)
    expect(second.delays[0]!).toBeGreaterThan(0)
  })

  test('前一批早已排完：新行不额外等待', () => {
    const first = planRowReveals({ now: 1000, nextFreeAt: 0, count: 3 })
    const second = planRowReveals({ now: 2000, nextFreeAt: first.nextFreeAt, count: 2 })
    expect(second.delays).toEqual([0, ROW_REVEAL_STAGGER_MS])
  })

  test('持续高频到达时排队时间有上限，不会越积越晚', () => {
    let nextFreeAt = 0
    let worstDelay = 0
    // 每 10ms 来 3 行，持续 2 秒
    for (let now = 0; now < 2000; now += 10) {
      const plan = planRowReveals({ now, nextFreeAt, count: 3 })
      nextFreeAt = plan.nextFreeAt
      worstDelay = Math.max(worstDelay, ...plan.delays)
    }
    expect(finishTime([worstDelay])).toBeLessThanOrEqual(ROW_REVEAL_MAX_TOTAL_MS)
  })
})

describe('哪些行算「新到达」', () => {
  test('首次渲染（含打开历史、展开折叠的过程组）没有任何新行', () => {
    expect(findArrivedKeys({ known: null, keys: ['0', '1', '2'] })).toEqual([])
  })

  test('之后多出来的 key 才是新行，已有的不重播', () => {
    expect(findArrivedKeys({ known: new Set(['0', '1']), keys: ['0', '1', '2', '3'] })).toEqual(['2', '3'])
  })

  test('没有变化时没有新行', () => {
    expect(findArrivedKeys({ known: new Set(['0', '1']), keys: ['0', '1'] })).toEqual([])
  })

  test('行被移除不会产生新行', () => {
    expect(findArrivedKeys({ known: new Set(['0', '1', '2']), keys: ['0', '2'] })).toEqual([])
  })
})
