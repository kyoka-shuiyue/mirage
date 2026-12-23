import { describe, expect, test } from 'bun:test'
import {
  FOLLOW_RESUME_THRESHOLD_PX,
  nextFollowState,
  nextWheelFollowState,
} from './follow-scroll'

/** 视口 320px 高、内容 1000px 高，最大 scrollTop 为 680 */
const SCROLL_HEIGHT = 1000
const CLIENT_HEIGHT = 320
const BOTTOM = SCROLL_HEIGHT - CLIENT_HEIGHT

interface ScrollOptions {
  following: boolean
  prevTop: number
  top: number
  scrollHeight?: number
}

function onScroll({ following, prevTop, top, scrollHeight = SCROLL_HEIGHT }: ScrollOptions): boolean {
  return nextFollowState({ following, prevTop, top, scrollHeight, clientHeight: CLIENT_HEIGHT })
}

function onWheel(following: boolean, deltaY: number, top: number, scrollHeight = SCROLL_HEIGHT): boolean {
  return nextWheelFollowState({ following, deltaY, top, scrollHeight, clientHeight: CLIENT_HEIGHT })
}

describe('scroll 事件后的跟随判断', () => {
  test('用户从底部向上滚时，即使仍在底部 4px 内也不会恢复跟随', () => {
    // 平滑滚轮的第一批事件：已经停止跟随，scrollTop 从 680 一点点减小
    expect(onScroll({ following: false, prevTop: BOTTOM, top: BOTTOM - 1 })).toBe(false)
    expect(onScroll({ following: false, prevTop: BOTTOM - 1, top: BOTTOM - 3 })).toBe(false)
    expect(onScroll({ following: false, prevTop: BOTTOM - 3, top: BOTTOM - 4 })).toBe(false)
  })

  test('用户向上滚离开底部时，正在跟随的状态立刻停止（拖滚动条、触摸、键盘）', () => {
    expect(onScroll({ following: true, prevTop: BOTTOM, top: BOTTOM - 30 })).toBe(false)
    expect(onScroll({ following: true, prevTop: 400, top: 399 })).toBe(false)
  })

  test('用户向下滚到底部（距底 ≤ 阈值）才恢复跟随', () => {
    expect(onScroll({ following: false, prevTop: 500, top: 640 })).toBe(false)
    expect(onScroll({ following: false, prevTop: 640, top: BOTTOM - FOLLOW_RESUME_THRESHOLD_PX })).toBe(true)
    expect(onScroll({ following: false, prevTop: 640, top: BOTTOM })).toBe(true)
  })

  test('向下滚但还没到底部，不恢复跟随', () => {
    expect(onScroll({ following: false, prevTop: 100, top: BOTTOM - FOLLOW_RESUME_THRESHOLD_PX - 1 })).toBe(false)
  })

  test('位置没变（滚不动了）且贴底，视为回到底部并恢复', () => {
    expect(onScroll({ following: false, prevTop: BOTTOM, top: BOTTOM })).toBe(true)
  })

  test('程序化追随只会向下，正在跟随时向下的位置变化保持跟随', () => {
    expect(onScroll({ following: true, prevTop: 100, top: 180 })).toBe(true)
    expect(onScroll({ following: true, prevTop: 180, top: 180 })).toBe(true)
  })

  test('内容变短把位置钳回底部不算用户上滚，继续跟随', () => {
    // scrollHeight 缩到 900，浏览器把 scrollTop 钳到 580（新的最大值）
    expect(onScroll({ following: true, prevTop: 680, top: 580, scrollHeight: 900 })).toBe(true)
  })

  test('内容增长而用户没动：scrollTop 不变，不应被判成恢复', () => {
    // 用户停在 300，内容长高到 1400，随后某次 scroll 事件位置没变
    expect(onScroll({ following: false, prevTop: 300, top: 300, scrollHeight: 1400 })).toBe(false)
  })
})

describe('wheel 事件的跟随意图', () => {
  test('向上滚立即停止跟随', () => {
    expect(onWheel(true, -40, BOTTOM)).toBe(false)
    expect(onWheel(true, -1, BOTTOM)).toBe(false)
    expect(onWheel(false, -40, 200)).toBe(false)
  })

  test('向下滚不会停止跟随', () => {
    expect(onWheel(true, 40, BOTTOM)).toBe(true)
    expect(onWheel(true, 120, 300)).toBe(true)
  })

  test('向下滚时不在底部：保持原状，不抢着恢复', () => {
    expect(onWheel(false, 40, 300)).toBe(false)
  })

  test('已在底部再向下滚（滚不动、没有 scroll 事件）：直接恢复跟随', () => {
    expect(onWheel(false, 40, BOTTOM)).toBe(true)
    expect(onWheel(false, 40, BOTTOM - FOLLOW_RESUME_THRESHOLD_PX)).toBe(true)
  })

  test('纯横向滚动（deltaY 为 0）保持原状', () => {
    expect(onWheel(true, 0, BOTTOM)).toBe(true)
    expect(onWheel(false, 0, 200)).toBe(false)
  })

  test('没有可上滚的距离（在最顶端或内容不足以滚动）时，上滚不丢掉跟随', () => {
    // 内容比视口矮：scrollTop 恒为 0，滚轮不会带来任何位移
    expect(onWheel(true, -40, 0, 200)).toBe(true)
    // 内容刚好长到可滚动但还停在最顶端
    expect(onWheel(true, -40, 0)).toBe(true)
  })
})
