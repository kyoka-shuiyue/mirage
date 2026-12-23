/**
 * 思考块的视图状态与淡出判断（纯函数，便于单测）。
 *
 * - 视图：思考中默认是可滚动的「实时小窗」，点标题可收成一行（标题 + 最新一行预览），再点恢复小窗；
 *   思考结束后一律收成一行预览，之后点标题才展开全文。
 * - 跟随：小窗默认贴底跟随新文字；用户向上滚就停止跟随，向下回到底部再恢复
 *   （跟随判断见 follow-scroll.ts，与执行过程视口共用）。
 */

/** 思考块当前的呈现方式 */
export type ThinkingView =
  /** 思考中、未收起：固定高度的可滚动小窗，默认贴底 */
  | 'live'
  /** 完成后展开：完整思考文字，无高度限制 */
  | 'full'
  /** 只剩标题行里的一行预览（思考中被收起，或思考结束后未展开） */
  | 'collapsed'

export interface ThinkingLiveState {
  /** 整个回合是否仍在流式输出 */
  turnStreaming: boolean
  /** 该块是否是回合里最后一个内容块（它之后没有任何新块） */
  isLastBlock: boolean
}

/**
 * 这个思考块是否「正在思考」。
 *
 * 回合在流式时，模型一次只会生成最后那个块：只要它之后出现了新块（工具调用、正文或下一段思考），
 * 这段思考就已经结束，不该再显示「正在思考」和实时小窗。
 * 因此「正在思考」的块天然总是执行过程里最后一行，贴底跟随时它始终在视野里；
 * 它结束的同一刻，新的行排在它后面，它留在原位收成一行预览。
 */
export function isThinkingBlockLive({ turnStreaming, isLastBlock }: ThinkingLiveState): boolean {
  return turnStreaming && isLastBlock
}

/** 滚离顶部这么多像素后，顶部淡出达到满强度 */
export const THINKING_FADE_RAMP_PX = 16

export interface ThinkingViewState {
  /** 是否仍在思考 */
  isStreaming: boolean
  /** 思考中用户是否把小窗收成了一行 */
  isLiveCollapsed: boolean
  /** 思考结束后用户是否展开了全文 */
  isExpanded: boolean
}

/**
 * 由当前状态得出视图。
 * 思考中的「收起」只在思考期间有效：结束后无论小窗是开着还是被收起，都是一行预览，
 * 只有思考结束之后用户主动点开才会进入全文。
 */
export function resolveThinkingView({ isStreaming, isLiveCollapsed, isExpanded }: ThinkingViewState): ThinkingView {
  if (isStreaming) return isLiveCollapsed ? 'collapsed' : 'live'
  return isExpanded ? 'full' : 'collapsed'
}

/** 标题行的展开状态（aria-expanded 与箭头方向）：小窗和全文都算展开，只有一行预览算收起 */
export function isThinkingViewOpen(view: ThinkingView): boolean {
  return view !== 'collapsed'
}

/** 顶部淡出强度（0~1）：没有被卷走的内容时为 0，即完全不淡出 */
export function getThinkingFadeRatio(scrollTop: number): number {
  if (!(scrollTop > 0)) return 0
  return Math.min(1, scrollTop / THINKING_FADE_RAMP_PX)
}
