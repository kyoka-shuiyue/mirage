/**
 * Agent 协作会话纯工具函数
 *
 * 不依赖 Electron 和磁盘服务，便于单元测试。
 */

import {
  PROMA_DEFAULT_PERMISSION_MODE,
  type AgentDelegationRole,
  type AgentDelegationStatus,
  type AgentSessionMeta,
  type PromaPermissionMode,
} from '@proma/shared'

export const MAX_RUNNING_DELEGATIONS_PER_PARENT = 50
/** 未显式指定时，父会话等待子会话完成的时长。 */
export const DEFAULT_DELEGATION_WAIT_SECONDS = 60 * 60
/** 单次等待上限。到期仍可按进度再次收取，等待本身不改变任务的执行时长。 */
export const MAX_DELEGATION_WAIT_SECONDS = 2 * 60 * 60

/** 主进程等待与 utility 的请求截止时间共用这条边界，0 秒表示立即查询。 */
export function resolveDelegationWaitSeconds(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(MAX_DELEGATION_WAIT_SECONDS, Math.max(0, value))
    : DEFAULT_DELEGATION_WAIT_SECONDS
}

/**
 * 为具有副作用的工具调用提供进程内幂等保护。
 *
 * Pi runtime 在流恢复或上游重放时可能再次执行同一个 toolCallId；以父会话和
 * toolCallId 作为键可复用第一次的结果，避免重复创建子会话。缓存有界，防止长
 * 会话中的工具调用 ID 无限累积。
 */
export function createToolCallIdempotencyCache<T>(maxEntries = 512): {
  getOrCreate: (parentSessionId: string, toolCallId: string | undefined, create: () => T) => T
} {
  const entries = new Map<string, T>()

  return {
    getOrCreate(parentSessionId, toolCallId, create) {
      const normalizedCallId = toolCallId?.trim()
      // 缺少稳定调用 ID 时无法安全去重，保持原有执行语义。
      if (!normalizedCallId) return create()

      const key = `${parentSessionId}:${normalizedCallId}`
      if (entries.has(key)) return entries.get(key)!

      const result = create()
      entries.set(key, result)
      while (entries.size > maxEntries) {
        const oldestKey = entries.keys().next().value
        if (!oldestKey) break
        entries.delete(oldestKey)
      }
      return result
    },
  }
}

export interface RecoveredDelegationState {
  delegationId: string
  parentSessionId: string
  childSessionId: string
  title: string
  role: AgentDelegationRole
  goal: string
  permissionMode: PromaPermissionMode
  status: AgentDelegationStatus
  startedAt: number
  completedAt?: number
}

export function resolveDelegationPermissionMode(
  parentMode: PromaPermissionMode | undefined,
  requestedMode: PromaPermissionMode | undefined,
): PromaPermissionMode {
  return parentMode === 'plan' || requestedMode === 'plan' ? 'plan' : PROMA_DEFAULT_PERMISSION_MODE
}

export function buildRecoveredDelegationState(input: {
  parentSessionId: string
  delegationId: string
  session: AgentSessionMeta
  fallbackPermissionMode?: PromaPermissionMode
}): RecoveredDelegationState {
  const persistedStatus = input.session.delegationStatus
  // 从持久化记录恢复但不在 live Map 中，说明当前进程并没有这个委派在跑。
  // 若磁盘里还残留 running（例如应用重启/崩溃后），应视为 interrupted，
  // 否则 continue_delegation 会把它误判为“仍在运行”而拒绝恢复。
  const status = persistedStatus === 'running'
    ? 'interrupted'
    : (persistedStatus ?? 'interrupted')
  return {
    delegationId: input.delegationId,
    parentSessionId: input.parentSessionId,
    childSessionId: input.session.id,
    title: input.session.title,
    role: input.session.delegationRole ?? 'custom',
    goal: input.session.delegationGoal ?? '',
    permissionMode: resolveDelegationPermissionMode(
      input.fallbackPermissionMode,
      input.session.chatMode === 'plan' ? 'plan' : input.session.permissionMode,
    ),
    status,
    startedAt: input.session.delegationRuns?.at(-1)?.startedAt ?? input.session.createdAt,
    completedAt: input.session.delegationRuns?.length ? input.session.delegationRuns.at(-1)?.completedAt
      : persistedStatus ? input.session.updatedAt : undefined,
  }
}

export function buildDelegationPrompt(input: {
  parentSessionId: string
  delegationId: string
  role: AgentDelegationRole
  task: string
  expectedOutput?: string
  independentCheck?: boolean
}): string {
  const expectedOutput = input.expectedOutput?.trim()
  const method = input.independentCheck && input.role === 'review'
    ? '\n先从原始要求独立定出可核实的预期，再看待查成果。试一个能让错误实现也通过现有检查的例子。只报告证据支持的差异，检查通过时不要硬找问题。'
    : input.independentCheck && input.role === 'implement'
      ? '\n从用户入口核对实际输出。与其他模块有交接时，给出能复用的最小输入和实际结果，不把局部成功当作整体通过。'
      : ''
  const roleGuide = input.role === 'review'
    ? '独立核验关键结论。给出能触发问题的条件、实际后果和依据，未复现的疑点单独标明。'
    : input.role === 'implement'
      ? '只改分配范围，保留其他人的修改。说明交付位置、实际执行的验收、结果与未验证项。'
      : input.role === 'explore' || input.role === 'research'
        ? '优先查原始材料，区分可核实事实、推断和未知，给出关键依据的位置。'
        : '说明关键发现、交付物和仍需核实的事项。'
  return `你是 Mirage 协作子 Agent。你由父 Agent 会话 ${input.parentSessionId} 委派创建，委派 ID 为 ${input.delegationId}。

## 工作边界

- 只处理下面的子任务，不要扩展到父任务的其他部分。
- 不要创建新的协作子会话。
- 沿用任务中的权限和限制，其他人可能在同时工作，不覆盖其修改。
- 计划、调查和审查默认只读。信息不足时具体说明缺口。

## 子任务角色

${input.role}${method}

## 子任务

${input.task.trim()}

## 输出要求

${expectedOutput || roleGuide}`
}

export function buildDelegationTaskWithSharedContext(input: {
  sharedContext?: string
  task: string
}): string {
  const sharedContext = input.sharedContext?.trim()
  const task = input.task.trim()
  if (!sharedContext) return task

  return `共享背景：
${sharedContext}

子任务：
${task}`
}
