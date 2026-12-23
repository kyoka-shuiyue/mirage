/**
 * 「自动跟随最新内容」的纯判断（执行过程视口与思考小窗共用，便于单测）。
 *
 * 核心原则：跟随只能由用户「向下回到底部」来恢复，绝不在用户向上滚动的途中恢复。
 * 浏览器的平滑滚轮会连续派发好几个 scroll 事件，第一批事件离底部可能只有几个像素；
 * 如果只看「距底部多远」就恢复跟随，程序化的贴底会立刻把用户拉回去，表现为卡顿、滚不动。
 * 因此恢复条件除了贴底，还要求本次 scrollTop 没有比上一次更小（即不是向上移动）。
 */

/** 距离底部不超过该像素才视为「回到底部」，吸收缩放与小数像素带来的误差 */
export const FOLLOW_RESUME_THRESHOLD_PX = 4

/** 内容变短导致浏览器把 scrollTop 钳到底部时，位置变化不是用户操作；小于该距离视为钳位 */
const FOLLOW_CLAMP_EPSILON_PX = 0.5

export interface FollowScrollMetrics {
  scrollHeight: number
  clientHeight: number
}

export interface FollowScrollInput extends FollowScrollMetrics {
  /** 当前是否在跟随 */
  following: boolean
  /** 上一次 scroll 事件里的 scrollTop */
  prevTop: number
  /** 本次 scroll 事件里的 scrollTop */
  top: number
}

export interface FollowWheelInput extends FollowScrollMetrics {
  following: boolean
  /** 当前 scrollTop */
  top: number
  /** wheel 事件的 deltaY：负数向上，正数向下 */
  deltaY: number
}

function distanceToBottom(top: number, { scrollHeight, clientHeight }: FollowScrollMetrics): number {
  return scrollHeight - top - clientHeight
}

/**
 * scroll 事件之后是否继续（或恢复）跟随。
 *
 * - 正在跟随：程序化贴底只会让 scrollTop 变大，所以一旦向上移动就是用户在拖滚动条、
 *   触摸或用键盘上翻，立即停止跟随；内容缩短被钳到底部的情况除外。
 * - 已停止跟随：只有用户向下（或原地）到达底部才恢复，向上移动一律不恢复。
 */
export function nextFollowState({ following, prevTop, top, scrollHeight, clientHeight }: FollowScrollInput): boolean {
  const distance = distanceToBottom(top, { scrollHeight, clientHeight })
  if (following) return !(top < prevTop && distance > FOLLOW_CLAMP_EPSILON_PX)
  return top >= prevTop && distance <= FOLLOW_RESUME_THRESHOLD_PX
}

/**
 * wheel 事件的跟随意图（发生在浏览器真正滚动之前，所以能抢在第一个 scroll 事件前生效）。
 *
 * - 向上滚：立即停止跟随；但已经在最顶端、没有可上滚的距离时（例如内容还没填满视口）
 *   滚轮不会让它移动，不应因此丢掉跟随，否则内容长高后就再也不贴底了。
 * - 向下滚：不会停止跟随；若已经贴底，浏览器没有位移也就没有 scroll 事件，这里直接恢复。
 * - deltaY 为 0（纯横向滚动）：保持原状。
 */
export function nextWheelFollowState({ following, deltaY, top, scrollHeight, clientHeight }: FollowWheelInput): boolean {
  if (deltaY < 0) return top > 0 ? false : following
  if (deltaY > 0 && distanceToBottom(top, { scrollHeight, clientHeight }) <= FOLLOW_RESUME_THRESHOLD_PX) return true
  return following
}
