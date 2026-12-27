/** 一个会话只保存一个目标，沿用当前会话的元数据与原子写入。 */
import { getAgentSessionMeta, updateAgentSessionMeta } from './agent-session-manager'
import { createGoalState } from './session-goal-state'

export { DEFAULT_MAX_GOAL_ROUNDS, NO_PROGRESS_REPORT_HINT_ROUNDS } from './session-goal-state'

export const {
  getSessionGoal,
  createSessionGoal,
  updateSessionGoalStatus,
  clearSessionGoal,
  advanceSessionGoalRound,
} = createGoalState({
  read: id => getAgentSessionMeta(id)?.goal,
  write: (id, goal) => { updateAgentSessionMeta(id, { goal }) },
})
