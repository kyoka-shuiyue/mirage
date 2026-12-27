/** 会话目标状态与轮次预算。续跑由外部驱动。 */
import type { SessionGoal, SessionGoalStatus } from '@proma/shared'

/** 默认轮次上限：桌面交互是人工盯着看，参照服务端 256 会大到没有意义 */
export const DEFAULT_MAX_GOAL_ROUNDS = 24

/** 连续多少轮没有实质推进就该由 Agent 主动上报受阻 */
export const NO_PROGRESS_REPORT_HINT_ROUNDS = 3

/** 轮次上限允许的用户区间 */
const MIN_MAX_ROUNDS = 1
const MAX_MAX_ROUNDS = 200

function clampMaxRounds(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MAX_GOAL_ROUNDS
  return Math.min(MAX_MAX_ROUNDS, Math.max(MIN_MAX_ROUNDS, Math.round(value)))
}

interface GoalStore {
  read(sessionId: string): SessionGoal | undefined
  write(sessionId: string, goal: SessionGoal | undefined): void
}

/** 按会话读写目标，允许独立使用内存存储，无须替换整个会话管理器。 */
export function createGoalState(store: GoalStore) {
  function getSessionGoal(sessionId: string): SessionGoal | undefined {
    return store.read(sessionId)
  }

  /**
   * 钉住一个新目标
   *
   * 已有未完成目标时拒绝覆盖——必须先完成、受阻或清除，避免同一会话里目标被
   * 静默换掉后 Agent 还在朝旧目标跑。
   */
  function createSessionGoal(
    sessionId: string,
    objective: string,
    maxRounds?: number,
  ): SessionGoal {
    const trimmed = objective.trim()
    if (!trimmed) throw new Error('目标内容不能为空')
    const existing = getSessionGoal(sessionId)
    if (existing && existing.status !== 'complete') {
      throw new Error(`当前已有${existing.status === 'blocked' ? '受阻的' : ''}目标，先完成或清除它：${existing.objective}`)
    }

    const now = Date.now()
    const goal: SessionGoal = {
      objective: trimmed,
      status: 'active',
      roundsStarted: 0,
      maxRounds: clampMaxRounds(maxRounds),
      createdAt: now,
      updatedAt: now,
    }
    store.write(sessionId, goal)
    return goal
  }

  /**
   * 变更目标状态
   *
   * blocked 必须带原因：一个没有原因的"受阻"和悄悄停下没有区别。
   */
  function updateSessionGoalStatus(
    sessionId: string,
    status: SessionGoalStatus,
    blockerReason?: string,
  ): SessionGoal {
    const current = getSessionGoal(sessionId)
    if (!current) throw new Error('当前会话没有目标，先用创建目标工具钉住一个')
    if (status === 'blocked' && !blockerReason?.trim()) {
      throw new Error('标记为受阻时必须说明受阻原因')
    }

    const next: SessionGoal = {
      ...current,
      status,
      blockerReason: status === 'blocked' ? blockerReason?.trim() : undefined,
      updatedAt: Date.now(),
    }
    store.write(sessionId, next)
    return next
  }

  /** 清除目标 */
  function clearSessionGoal(sessionId: string): void {
    if (!getSessionGoal(sessionId)) return
    store.write(sessionId, undefined)
  }

  /**
   * 记一轮目标驱动的推进
   *
   * 只在目标模式下、且目标是 active 时才计数；到达上限自动转 blocked，
   * 这样跑飞的目标会自己停下来问人，而不是继续烧额度。
   *
   * @returns 更新后的目标；当前会话没有可计数的目标时返回 undefined
   */
  function advanceSessionGoalRound(sessionId: string): SessionGoal | undefined {
    const current = getSessionGoal(sessionId)
    if (!current || current.status !== 'active') return undefined

    const roundsStarted = current.roundsStarted + 1
    const exhausted = roundsStarted >= current.maxRounds
    const next: SessionGoal = {
      ...current,
      roundsStarted,
      status: exhausted ? 'blocked' : 'active',
      blockerReason: exhausted
        ? `已达到配置的 ${current.maxRounds} 轮上限，目标尚未完成，需要你确认是继续、改目标还是停下。`
        : current.blockerReason,
      updatedAt: Date.now(),
    }
    store.write(sessionId, next)
    return next
  }

  return { getSessionGoal, createSessionGoal, updateSessionGoalStatus, clearSessionGoal, advanceSessionGoalRound }
}
