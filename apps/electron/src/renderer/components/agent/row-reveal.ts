/**
 * 执行过程里新行「依次出现」的节奏（纯计算，便于单测）。
 *
 * 同一帧里到达的多行（比如一次并行发起的几个工具调用）如果同时出现，看起来就是「一下子全蹦出来」。
 * 这里给它们排一个轻微的错峰：每行延迟 STAGGER_MS 后入场，每行入场本身 DURATION_MS。
 *
 * - 大批量到达时压缩间隔，保证整批在 MAX_TOTAL_MS 内入场完毕。
 * - 前一批还没排完时新来的行排在它们后面（保持先来先出现的顺序），但排队时间同样有上限，
 *   持续高频到达时最多比实际晚 MAX_START_SPREAD_MS。
 */

/** 单行入场动画的时长（ms） */
export const ROW_REVEAL_DURATION_MS = 160
/** 同批相邻两行之间的间隔（ms） */
export const ROW_REVEAL_STAGGER_MS = 35
/** 一批行从开始到全部入场完成的总时长上限（ms） */
export const ROW_REVEAL_MAX_TOTAL_MS = 300
/** 最后一行开始入场的时间上限（ms） */
export const ROW_REVEAL_MAX_START_SPREAD_MS = ROW_REVEAL_MAX_TOTAL_MS - ROW_REVEAL_DURATION_MS

export interface RowRevealInput {
  /** 当前时间（ms） */
  now: number
  /** 前面各批占用到的时间点：此前一批的最后一行入场开始后再过一个间隔 */
  nextFreeAt: number
  /** 这一批新行的数量 */
  count: number
}

export interface RowRevealPlan {
  /** 每一行的入场延迟（ms），按到达顺序 */
  delays: number[]
  /** 这一批占用到的时间点，作为下一批的 nextFreeAt */
  nextFreeAt: number
}

export function planRowReveals({ now, nextFreeAt, count }: RowRevealInput): RowRevealPlan {
  if (count <= 0) return { delays: [], nextFreeAt }

  const backlog = Math.min(Math.max(0, nextFreeAt - now), ROW_REVEAL_MAX_START_SPREAD_MS)
  const room = ROW_REVEAL_MAX_START_SPREAD_MS - backlog
  const slot = count > 1 ? Math.min(ROW_REVEAL_STAGGER_MS, room / (count - 1)) : ROW_REVEAL_STAGGER_MS

  const delays = Array.from({ length: count }, (_, index) => Math.round(backlog + index * slot))
  return { delays, nextFreeAt: now + backlog + count * slot }
}

export interface RevealKeySetInput {
  /** 之前已经出现过的行的 key；null 表示内容区还没有挂载过（首次渲染） */
  known: ReadonlySet<string> | null
  /** 当前所有行的 key，按顺序 */
  keys: readonly string[]
}

/**
 * 找出「这次新到达」的行。
 * 首次渲染（known 为 null）里所有行都是已有内容，没有任何一行算新到达——
 * 打开历史记录、展开折叠的过程组都不应播放入场动画。
 */
export function findArrivedKeys({ known, keys }: RevealKeySetInput): string[] {
  if (known === null) return []
  return keys.filter((key) => !known.has(key))
}
