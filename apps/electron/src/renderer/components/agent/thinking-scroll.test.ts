import { describe, expect, test } from 'bun:test'
import {
  THINKING_FADE_RAMP_PX,
  getThinkingFadeRatio,
  isThinkingBlockLive,
  isThinkingViewOpen,
  resolveThinkingView,
  type ThinkingView,
} from './thinking-scroll'

describe('思考块视图', () => {
  test('思考中默认是实时小窗', () => {
    expect(resolveThinkingView({ isStreaming: true, isLiveCollapsed: false, isExpanded: false })).toBe('live')
  })

  test('思考中收起后只剩一行预览', () => {
    expect(resolveThinkingView({ isStreaming: true, isLiveCollapsed: true, isExpanded: false })).toBe('collapsed')
  })

  test('思考中不存在「全文」：小窗本身可滚动，展开意图不影响思考中的视图', () => {
    expect(resolveThinkingView({ isStreaming: true, isLiveCollapsed: false, isExpanded: true })).toBe('live')
    expect(resolveThinkingView({ isStreaming: true, isLiveCollapsed: true, isExpanded: true })).toBe('collapsed')
  })

  test('思考结束后：无论思考中收起与否，都是一行预览', () => {
    expect(resolveThinkingView({ isStreaming: false, isLiveCollapsed: false, isExpanded: false })).toBe('collapsed')
    expect(resolveThinkingView({ isStreaming: false, isLiveCollapsed: true, isExpanded: false })).toBe('collapsed')
  })

  test('思考结束后用户主动点开才进入全文', () => {
    expect(resolveThinkingView({ isStreaming: false, isLiveCollapsed: false, isExpanded: true })).toBe('full')
  })

  test('思考中点标题：小窗 ↔ 收起来回切换；结束后保持收起', () => {
    let isLiveCollapsed = false
    const view = (isStreaming: boolean): ThinkingView => resolveThinkingView({ isStreaming, isLiveCollapsed, isExpanded: false })
    expect(view(true)).toBe('live')
    isLiveCollapsed = !isLiveCollapsed
    expect(view(true)).toBe('collapsed')
    isLiveCollapsed = !isLiveCollapsed
    expect(view(true)).toBe('live')
    isLiveCollapsed = true
    expect(view(false)).toBe('collapsed')
  })
})

describe('标题行展开状态', () => {
  test('小窗与全文都算展开，一行预览算收起', () => {
    expect(isThinkingViewOpen('live')).toBe(true)
    expect(isThinkingViewOpen('full')).toBe(true)
    expect(isThinkingViewOpen('collapsed')).toBe(false)
  })
})

describe('思考小窗顶部淡出', () => {
  test('没有被卷走的内容时完全不淡出', () => {
    expect(getThinkingFadeRatio(0)).toBe(0)
    expect(getThinkingFadeRatio(-3)).toBe(0)
    expect(getThinkingFadeRatio(Number.NaN)).toBe(0)
  })

  test('卷走的内容越多淡出越强，达到上限后不再增加', () => {
    expect(getThinkingFadeRatio(THINKING_FADE_RAMP_PX / 2)).toBeCloseTo(0.5)
    expect(getThinkingFadeRatio(THINKING_FADE_RAMP_PX)).toBe(1)
    expect(getThinkingFadeRatio(THINKING_FADE_RAMP_PX * 20)).toBe(1)
  })

  test('只要有一点内容被卷走就开始淡出', () => {
    expect(getThinkingFadeRatio(1)).toBeGreaterThan(0)
  })
})

describe('思考块是否正在思考', () => {
  test('回合在流式、且这是最后一个块：正在思考', () => {
    expect(isThinkingBlockLive({ turnStreaming: true, isLastBlock: true })).toBe(true)
  })

  test('它之后已经出现新块（例如工具调用）：思考已结束，即使回合仍在流式', () => {
    expect(isThinkingBlockLive({ turnStreaming: true, isLastBlock: false })).toBe(false)
  })

  test('回合已结束：无论位置都不再是正在思考', () => {
    expect(isThinkingBlockLive({ turnStreaming: false, isLastBlock: true })).toBe(false)
    expect(isThinkingBlockLive({ turnStreaming: false, isLastBlock: false })).toBe(false)
  })

  test('随新块到来：正在思考的块结束后收成一行预览，新块排在它之后', () => {
    const blocks = ['thinking']
    const liveAt = (index: number): boolean => isThinkingBlockLive({ turnStreaming: true, isLastBlock: index === blocks.length - 1 })
    expect(liveAt(0)).toBe(true)
    blocks.push('tool_use')
    expect(liveAt(0)).toBe(false)
    expect(resolveThinkingView({ isStreaming: liveAt(0), isLiveCollapsed: false, isExpanded: false })).toBe('collapsed')
    blocks.push('thinking')
    expect(liveAt(2)).toBe(true)
  })
})
