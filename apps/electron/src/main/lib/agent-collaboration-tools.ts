/**
 * Agent 内置协作会话工具
 *
 * 通过 Pi custom tools 暴露 Mirage Agent 子会话委派能力。
 * Skill 负责判断何时协作；这里负责受控创建真实 Agent 会话、运行、等待和停止。
 */

import type { PiToolFactory } from './adapters/pi-tool-definition'
import { randomUUID } from 'node:crypto'
import type {
  AgentDelegationRole,
  AgentDelegationRun,
  AgentDelegationStatus,
  AgentSessionMeta,
  AgentStreamPayload,
  AgentThinkingLevel,
  PromaPermissionMode,
  PromaChatMode,
} from '@proma/shared'
import {
  createDelegatedAgentSession,
  getAgentSessionMeta,
  getAgentSessionSDKMessages,
  listAgentSessions,
  updateAgentSessionMeta,
} from './agent-session-manager'
import {
  runRegisteredHeadlessAgent,
  stopRegisteredAgent,
} from './agent-headless-runner-registry'
import {
  DEFAULT_DELEGATION_WAIT_SECONDS,
  MAX_DELEGATION_WAIT_SECONDS,
  resolveDelegationWaitSeconds,
  MAX_RUNNING_DELEGATIONS_PER_PARENT,
  buildRecoveredDelegationState,
  buildDelegationTaskWithSharedContext,
  buildDelegationPrompt,
  createToolCallIdempotencyCache,
  resolveDelegationPermissionMode,
} from './agent-collaboration-utils'
import { childSessionOptions } from './agent-session-modes'
import { assertEnabledModelForChannel, listEnabledAgentModelsAcrossChannels } from './agent-model-selection'
import { canOfferCollaboration, resolveDelegationTarget, resolveDelegationThinkingLevel, type DelegationPolicy } from './fusion-delegation'
import { resolveDelegationOutcome, resolvePersistedDelegationOutcome, type DelegationOutcome } from './agent-collaboration-result'
import { delegationReadbacks, type DelegationWorkEvidence } from './agent-collaboration-evidence'

/** 仅保留在主进程。运行结束或被替换后读取权限会返回 undefined。 */
export interface CollaborationRun {
  generation: number
  permissionMode: () => PromaPermissionMode | undefined
}

interface CollaborationToolContext {
  parentRun?: CollaborationRun
  sessionId: string
  channelId: string
  modelId?: string
  workspaceId?: string
  permissionMode?: PromaPermissionMode
  chatMode?: PromaChatMode
  delegationPolicy?: DelegationPolicy
  triggeredBy?: 'user' | 'automation' | 'delegation' | 'external'
  allowFirstResult?: boolean
}

interface DelegationRecord {
  parentRunGeneration?: number
  delegationId: string
  parentSessionId: string
  childSessionId: string
  channelId: string
  modelId?: string
  title: string
  thinkingLevel?: AgentThinkingLevel
  role: AgentDelegationRole
  goal: string
  permissionMode: PromaPermissionMode
  status: AgentDelegationStatus
  runs: AgentDelegationRun[]
  startedAt: number
  completedAt?: number
  error?: string
  resultSummary?: string
  workEvidence?: DelegationWorkEvidence
  /** 每次续跑使用独立记录，旧轮的回调和等待不会落到新轮。 */
  listeners: Set<() => void>
}

const RESULT_SUMMARY_CHAR_LIMIT = 50_000
const DELEGATION_GOAL_CHAR_LIMIT = 1_000
/** live Map 中保留的已结束委派上限，超出时按完成时间清理最老的（持久化仍可回查） */
const MAX_RETAINED_FINISHED_DELEGATIONS = 200

const delegations = new Map<string, DelegationRecord>()
// Pi 的 provider/retry 流可能重放同一个 tool call；委派会创建真实会话，必须幂等。
const piDelegateAgentCalls = createToolCallIdempotencyCache<PiDelegationToolResult>()
const piDelegateAgentsCalls = createToolCallIdempotencyCache<PiBatchDelegationResult>()
const piContinueCalls = createToolCallIdempotencyCache<DelegationRecord>()
const piStopCalls = createToolCallIdempotencyCache<Record<string, unknown>>()

// ===== 阻塞事件追踪（Level 1: Blocked Event Bubbling） =====

interface BlockedEvent {
  id: string
  delegationId: string
  childSessionId: string
  type: 'ask_user' | 'permission' | 'exit_plan'
  planRequestId?: string
  askUserRequestId?: string
  askUserQuestions?: Array<{ question: string; header?: string; options: Array<{ label: string; description?: string }> }>
  permissionRequestId?: string
  permissionToolName?: string
  resolved: boolean
  createdAt: number
}

const blockedEvents = new Map<string, BlockedEvent>()

let _eventBusRegistered = false
let _eventBusRef: import('./agent-event-bus').AgentEventBus | null = null

export function registerCollaborationEventBus(eventBus: import('./agent-event-bus').AgentEventBus): void {
  if (_eventBusRegistered) return
  _eventBusRegistered = true
  _eventBusRef = eventBus

  eventBus.on((sessionId: string, payload: AgentStreamPayload) => {
    if (payload.kind !== 'proma_event') return
    const event = payload.event
    if (event.type === 'ask_user_resolved' || event.type === 'permission_resolved' || event.type === 'exit_plan_mode_resolved') {
      for (const blocked of blockedEvents.values()) {
        if (blocked.childSessionId !== sessionId) continue
        if ([blocked.askUserRequestId, blocked.permissionRequestId, blocked.planRequestId].includes(event.requestId)) {
          blocked.resolved = true
          blockedEvents.delete(blocked.id)
        }
      }
      return
    }
    if (event.type !== 'ask_user_request' && event.type !== 'permission_request' && event.type !== 'exit_plan_mode_request') return
    const record = Array.from(delegations.values()).find((d) => d.childSessionId === sessionId)
    if (!record || record.status !== 'running') return
    const blocked: BlockedEvent = {
      id: randomUUID(),
      delegationId: record.delegationId,
      childSessionId: sessionId,
      type: event.type === 'ask_user_request' ? 'ask_user' : event.type === 'permission_request' ? 'permission' : 'exit_plan',
      resolved: false,
      createdAt: Date.now(),
    }
    if (event.type === 'ask_user_request') {
      blocked.askUserRequestId = event.request.requestId
      blocked.askUserQuestions = event.request.questions.map((q) => ({
        question: q.question,
        header: q.header,
        options: q.options.map((o) => ({ label: o.label, description: o.description })),
      }))
    } else if (event.type === 'permission_request') {
      blocked.permissionRequestId = event.request.requestId
      blocked.permissionToolName = event.request.toolName
    } else {
      blocked.planRequestId = event.request.requestId
    }
    blockedEvents.set(blocked.id, blocked)
    for (const notify of record.listeners) notify()
    eventBus.emit(record.parentSessionId, {
      kind: 'proma_event',
      event: { type: 'delegation_blocked', delegationId: record.delegationId, blockedEvent: blocked },
    })
  })

  console.log('[协作工具] EventBus 阻塞事件监听已注册')
}

function getPendingBlockedEvents(delegationId: string): BlockedEvent[] {
  return Array.from(blockedEvents.values()).filter((be) => be.delegationId === delegationId && !be.resolved)
}

function getBlockedEventById(blockedEventId: string): BlockedEvent | undefined {
  return blockedEvents.get(blockedEventId)
}

/**
 * 清理内存中过多的已结束委派，避免 live Map 无界增长。
 * 仅清理 status !== 'running' 的记录；被清理项仍可通过持久化会话回查。
 */
function pruneFinishedDelegations(): void {
  const finished = Array.from(delegations.values()).filter((item) => item.status !== 'running')
  const excess = finished.length - MAX_RETAINED_FINISHED_DELEGATIONS
  if (excess <= 0) return
  finished
    .sort((a, b) => (a.completedAt ?? 0) - (b.completedAt ?? 0))
    .slice(0, excess)
    .forEach((item) => delegations.delete(item.delegationId))
}


function normalizeTitle(input: string | undefined, fallback: string): string {
  const trimmed = input?.trim()
  if (trimmed) return trimmed.slice(0, 80)
  return fallback.slice(0, 80)
}

function truncateText(text: string, limit: number): string {
  return text.length <= limit
    ? text
    : `${text.slice(0, limit)}\n\n[内容过长，已截断 ${text.length - limit} 字符]`
}

function assertNonBlank(value: string | undefined, field: string): string {
  const trimmed = value?.trim()
  if (!trimmed) {
    throw new Error(`${field} 不能为空`)
  }
  return trimmed
}

interface DelegateAgentArgs {
  title?: string
  role?: AgentDelegationRole
  task: string
  expectedOutput?: string
  permissionMode?: PromaPermissionMode
  /** 目标渠道；可与父会话不同（跨供应商）。不传则按 Fusion 默认或父会话渠道。 */
  channelId?: string
  modelId?: string
  /** 子会话的目标思考强度；未传入时保持新会话默认值。 */
  thinkingLevel?: AgentThinkingLevel
}

interface DelegateAgentsArgs {
  sharedContext?: string
  items: DelegateAgentArgs[]
  waitForCompletion?: boolean
  waitForFirst?: boolean
  timeoutSeconds?: number
}

interface StartDelegationResult {
  record: DelegationRecord
  effectivePermissionMode: PromaPermissionMode
  effectiveModelId?: string
  configuredThinkingLevel: AgentThinkingLevel
}

interface PiDelegationToolResult {
  delegationId: string
  effectivePermissionMode: PromaPermissionMode
  effectiveModelId?: string
  configuredThinkingLevel: AgentThinkingLevel
}

interface PiBatchDelegationResult {
  created: PiDelegationToolResult[]
  failures: Array<{ index: number; title?: string; error: string }>
  /** 同次等待只绑定首派轮次，后续返工会沿用 ID、替换运行记录。 */
  initialRuns?: Map<string, DelegationRecord>
}

const VALID_THINKING_LEVELS: readonly AgentThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

function assertThinkingLevel(value: AgentThinkingLevel | undefined): AgentThinkingLevel | undefined {
  if (value === undefined) return undefined
  if (!VALID_THINKING_LEVELS.includes(value)) {
    throw new Error(`无效的子会话思考强度: ${String(value)}`)
  }
  return value
}

const THINKING_LEVEL_SEMANTICS = 'configured/requested'

function getThinkingLevelSummary(level: AgentThinkingLevel | undefined): Record<string, unknown> {
  return {
    thinkingLevel: level,
    thinkingLevelSemantics: THINKING_LEVEL_SEMANTICS,
  }
}

function getRunningDelegationCount(parentSessionId: string): number {
  return Array.from(delegations.values())
    .filter((item) => item.parentSessionId === parentSessionId && item.status === 'running')
    .length
}

function assertCanCreateDelegation(
  ctx: CollaborationToolContext,
  requestedCount = 1,
): AgentSessionMeta {
  if (ctx.parentRun && !ctx.parentRun.permissionMode()) throw new Error('本轮已结束，无法继续委派')
  const parent = getAgentSessionMeta(ctx.sessionId)
  if (!parent || (parent.workspaceId && parent.workspaceId !== ctx.workspaceId)) {
    throw new Error('父会话或项目已变更，请重新发起委派')
  }
  if (!canOfferCollaboration(ctx.triggeredBy, parent.parentSessionId, parent.delegationDepth, parent.sourceDelegationId)) {
    throw new Error('协作子会话不能继续创建新的子会话')
  }

  const runningCount = getRunningDelegationCount(ctx.sessionId)
  if (runningCount + requestedCount > MAX_RUNNING_DELEGATIONS_PER_PARENT) {
    throw new Error(`当前父会话已有 ${runningCount} 个运行中的协作子会话，最多允许 ${MAX_RUNNING_DELEGATIONS_PER_PARENT} 个`)
  }

  if (!ctx.channelId) {
    throw new Error('创建协作子会话需要可用的 channelId')
  }
  if (!ctx.workspaceId) {
    throw new Error('创建协作子会话需要绑定项目')
  }

  return parent
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function markDelegationFinished(record: DelegationRecord, outcome: DelegationOutcome): void {
  if (record.status !== 'running') return
  record.status = outcome.status
  record.completedAt = Date.now()
  if (outcome.status === 'failed') record.error = outcome.error
  if (outcome.status === 'completed') {
    record.resultSummary = truncateText(outcome.resultSummary, RESULT_SUMMARY_CHAR_LIMIT)
    record.workEvidence = outcome.workEvidence
  }
  const latest = record.runs.at(-1)!
  const run: AgentDelegationRun = { ...latest, status: record.status, completedAt: record.completedAt }
  record.runs = [...record.runs.slice(0, -1), run]
  let updatedAt = record.completedAt
  try {
    const saved = updateAgentSessionMeta(record.childSessionId, { delegationStatus: record.status, delegationRuns: record.runs })
    updatedAt = saved.updatedAt
  } catch (error) {
    const warning = `保存子会话状态失败：${describeError(error)}`
    if (record.status === 'completed') record.status = 'failed'
    run.status = record.status
    record.error = [record.error, warning].filter(Boolean).join('\n')
    console.warn('[协作工具]', warning)
  }
  // 落盘失败仍要停下父窗口的计时，并如实告知失败。错误详情不写入事件。
  try {
    _eventBusRef?.emit(record.parentSessionId, {
      kind: 'proma_event',
      event: {
        type: 'delegation_settled', delegationId: record.delegationId, childSessionId: record.childSessionId,
        run, updatedAt,
      },
    })
  } finally {
    for (const event of getPendingBlockedEvents(record.delegationId)) blockedEvents.delete(event.id)
    for (const notify of record.listeners) notify()
    record.listeners.clear()
    pruneFinishedDelegations()
  }
}

/** 首派、续跑共用回调和本轮标记，防止读取完整会话时把旧答复当成本轮交付。 */
function runDelegation(ctx: CollaborationToolContext, record: DelegationRecord, userMessage: string, userMessageUuid: string): void {
  record.parentRunGeneration = ctx.parentRun?.generation
  delegations.set(record.delegationId, record)
  let runError: string | undefined
  void runRegisteredHeadlessAgent({
    sessionId: record.childSessionId,
    userMessage,
    userMessageUuid,
    channelId: record.channelId,
    modelId: record.modelId,
    workspaceId: ctx.workspaceId,
    permissionModeOverride: record.permissionMode,
    triggeredBy: 'delegation',
    startedAt: record.startedAt,
  }, {
    source: 'delegation',
    originSessionId: ctx.sessionId,
    onError: (error) => { runError = error || '子会话运行失败' },
    onComplete: (messages, options) => {
      if (record.status !== 'running') return
      try {
        // 早停和失败优先，不以历史记录兜底；回调未携带消息时只查本轮 UUID。
        const outcome = runError && !options?.stoppedByUser
          ? { status: 'failed' as const, error: runError }
          : resolveDelegationOutcome(messages ?? [], options, userMessageUuid, () => getAgentSessionSDKMessages(record.childSessionId))
        markDelegationFinished(record, outcome)
      } catch (error) {
        markDelegationFinished(record, { status: 'failed', error: describeError(error) })
      }
    },
    onTitleUpdated: (title) => { if (record.status === 'running') record.title = title },
  }).then(() => {
    // runner 若在完成回调前退出，也必须释放所有等待者。
    if (record.status === 'running') {
      markDelegationFinished(record, { status: 'failed', error: runError ?? '子会话未返回运行结果' })
    }
  }).catch((error: unknown) => {
    markDelegationFinished(record, { status: 'failed', error: describeError(error) })
  })
}

function getDelegationSummary(record: DelegationRecord, includeEvidence = false): Record<string, unknown> {
  return {
    delegationId: record.delegationId,
    parentSessionId: record.parentSessionId,
    childSessionId: record.childSessionId,
    channelId: record.channelId,
    modelId: record.modelId,
    ...getThinkingLevelSummary(record.thinkingLevel),
    title: record.title,
    role: record.role,
    goal: record.goal,
    permissionMode: record.permissionMode,
    status: record.status,
    startedAt: record.startedAt,
    completedAt: record.completedAt,
    error: record.error,
    resultSummary: record.resultSummary,
    ...(includeEvidence && record.workEvidence && { workEvidence: record.workEvidence }),
    pendingBlockedEvents: record.status === 'running' ? getPendingBlockedEvents(record.delegationId) : [],
  }
}

function listKnownDelegations(parentSessionId: string, includeEvidence: boolean, onlyRunning: boolean): Array<Record<string, unknown>> {
  const live = Array.from(delegations.values())
    .filter(item => item.parentSessionId === parentSessionId && (!onlyRunning || item.status === 'running'))
    .map(item => getDelegationSummary(item, includeEvidence))
  // 只有内存中的委派仍能运行。重启后磁盘上的 running 会被解释为 interrupted。
  if (onlyRunning) return live

  const liveIds = new Set(live.map((item) => item.delegationId))
  const persisted = listAgentSessions()
    .filter((session) => session.parentSessionId === parentSessionId && session.sourceDelegationId && !liveIds.has(session.sourceDelegationId))
    .map((session) => ({
      delegationId: session.sourceDelegationId,
      parentSessionId,
      childSessionId: session.id,
      channelId: session.channelId,
      modelId: session.modelId,
      ...getThinkingLevelSummary(session.reasoningLevel),
      title: session.title,
      role: session.delegationRole,
      goal: session.delegationGoal,
      permissionMode: session.permissionMode,
      status: session.delegationStatus === 'running' ? 'interrupted' : session.delegationStatus ?? 'interrupted',
      startedAt: session.delegationRuns?.at(-1)?.startedAt ?? session.createdAt,
      completedAt: session.delegationRuns?.length ? session.delegationRuns.at(-1)?.completedAt
        : session.delegationStatus && session.delegationStatus !== 'running' ? session.updatedAt : undefined,
    }))

  return [...live, ...persisted]
}

/** 一次批量收取最多读一次会话索引。按最近更新优先，与单项查找一致，绝不跨调用缓存归属或结果。 */
function getDelegationResults(parentSessionId: string, ids: string[], includeEvidence: boolean): Array<Record<string, unknown>> {
  const missing = new Set(ids.filter(id => !delegations.has(id)))
  if (!missing.size) return ids.map(id => getDelegationResult(parentSessionId, id, includeEvidence))
  const saved = new Map<string, AgentSessionMeta>()
  for (const session of listAgentSessions()) {
    const id = session.sourceDelegationId
    if (session.parentSessionId !== parentSessionId || !id || !missing.delete(id)) continue
    saved.set(id, session)
    if (!missing.size) break
  }
  const results = new Map<string, Record<string, unknown>>()
  return ids.map(id => {
    const prior = results.get(id)
    if (prior) return prior
    const result = getDelegationResult(parentSessionId, id, includeEvidence, saved)
    results.set(id, result)
    return result
  })
}

function getDelegationResult(
  parentSessionId: string, delegationId: string, includeEvidence = false,
  saved?: ReadonlyMap<string, AgentSessionMeta>,
): Record<string, unknown> {
  const live = delegations.get(delegationId)
  if (live) {
    if (live.parentSessionId !== parentSessionId) {
      throw new Error(`委派不属于当前父会话: ${delegationId}`)
    }
    return getDelegationSummary(live, includeEvidence)
  }

  const session = saved ? saved.get(delegationId) : getPersistedDelegationSession(parentSessionId, delegationId)
  if (!session) {
    throw new Error(`未找到当前会话下的委派: ${delegationId}`)
  }

  const state = buildRecoveredDelegationState({ parentSessionId, delegationId, session })
  const outcome = state.status === 'completed'
    ? resolvePersistedDelegationOutcome(getAgentSessionSDKMessages(session.id), session)
    : undefined
  const workEvidence = includeEvidence && outcome?.status === 'completed' && outcome.workEvidence
  return {
    ...state,
    channelId: session.channelId,
    modelId: session.modelId,
    ...getThinkingLevelSummary(session.reasoningLevel),
    status: outcome?.status ?? state.status,
    ...(outcome?.status === 'failed' && { error: outcome.error }),
    ...(workEvidence && { workEvidence }),
    resultSummary: outcome?.status === 'completed' ? truncateText(outcome.resultSummary, RESULT_SUMMARY_CHAR_LIMIT) : undefined,
    pendingBlockedEvents: [],
  }
}

function setDelegationThinkingLevel(
  ctx: CollaborationToolContext,
  delegationId: string,
  requestedLevel: AgentThinkingLevel,
): Record<string, unknown> {
  assertCanCreateDelegation(ctx, 0)
  const session = getOwnedDelegationSession(ctx, delegationId)
  const thinkingLevel = resolveDelegationThinkingLevel(ctx.delegationPolicy?.ultraMode, assertThinkingLevel(requestedLevel), undefined)!
  const updated = updateAgentSessionMeta(session.id, { reasoningLevel: thinkingLevel })
  const live = delegations.get(delegationId)
  if (live) live.thinkingLevel = thinkingLevel

  return {
    delegationId,
    childSessionId: session.id,
    modelId: session.modelId,
    status: live?.status ?? session.delegationStatus,
    ...getThinkingLevelSummary(updated.reasoningLevel),
    effectiveTiming: 'next_turn',
    note: live?.status === 'running'
      ? '子会话当前 turn 已按启动时的思考强度运行；新强度从下一轮或续跑开始生效。'
      : '新强度将在该子会话下一次续跑时生效。',
  }
}

function getPersistedDelegationSession(
  parentSessionId: string,
  delegationId: string,
): AgentSessionMeta | undefined {
  return listAgentSessions().find((session) =>
    session.parentSessionId === parentSessionId && session.sourceDelegationId === delegationId,
  )
}

interface OwnedDelegationSession extends AgentSessionMeta {
  channelId: string
  modelId: string
}

/** 续跑和调档必须重新核对持久化归属与原模型，不能用父会话补全残缺记录。 */
function getOwnedDelegationSession(ctx: CollaborationToolContext, delegationId: string): OwnedDelegationSession {
  const live = delegations.get(delegationId)
  if (live && live.parentSessionId !== ctx.sessionId) throw new Error(`委派不属于当前父会话: ${delegationId}`)
  const session = live
    ? getAgentSessionMeta(live.childSessionId)
    : getPersistedDelegationSession(ctx.sessionId, delegationId)
  if (!session || session.sourceDelegationId !== delegationId || session.parentSessionId !== ctx.sessionId
    || session.workspaceId !== ctx.workspaceId) {
    throw new Error(`委派不属于当前父会话或项目: ${delegationId}`)
  }
  const { channelId, modelId } = session
  if (!channelId || !modelId || (live && (channelId !== live.channelId || modelId !== live.modelId))) {
    throw new Error('子会话的原模型缺失或已变更，保留原会话，请另派新任务')
  }
  if (ctx.chatMode === 'fusion' && ctx.delegationPolicy?.fusionWorker) {
    const target = getDelegationTarget(ctx)
    if (channelId !== target.channelId || modelId !== target.modelId) {
      throw new Error('该子会话与本轮 Fusion 执行模型不同，保留原会话，请另派新任务')
    }
  }
  assertEnabledModelForChannel({ channelId, modelId, purpose: '使用原协作子会话' })
  return { ...session, channelId, modelId }
}

function continueDelegation(ctx: CollaborationToolContext, delegationId: string, message: string, toolUseId: string): DelegationRecord {
  const prompt = assertNonBlank(message, 'message')
  const parent = assertCanCreateDelegation(ctx)
  const live = delegations.get(delegationId)
  if (live?.parentSessionId === ctx.sessionId && live.status === 'running') {
    throw new Error(`委派正在运行中，无法追加指令: ${delegationId}`)
  }
  const session = getOwnedDelegationSession(ctx, delegationId)
  const state = buildRecoveredDelegationState({
    parentSessionId: ctx.sessionId,
    delegationId,
    session,
    fallbackPermissionMode: getCurrentParentPermissionMode(ctx, parent),
  })
  const thinkingLevel = resolveDelegationThinkingLevel(
    ctx.delegationPolicy?.ultraMode, session.reasoningLevel, ctx.chatMode === 'fusion' ? 'max' : undefined,
  )
  const userMessageUuid = randomUUID()
  const startedAt = Math.max(Date.now(), (live?.startedAt ?? state.startedAt) + 1)
  // 保留首派与最近 31 次续跑。历史没有精确时间的派发不根据会话活跃时间猜测用时。
  const previous = session.delegationRuns ?? []
  const runs: AgentDelegationRun[] = [
    ...(previous.length >= 32 ? [previous[0]!, ...previous.slice(-30)] : previous),
    { toolUseId, userMessageUuid, startedAt, status: 'running', followUp: true },
  ]
  const record: DelegationRecord = {
    ...state,
    channelId: session.channelId,
    modelId: session.modelId,
    thinkingLevel,
    status: 'running',
    startedAt,
    runs,
    completedAt: undefined,
    listeners: new Set(),
  }
  // 验证和落盘全部成功后才替换 live 记录。旧回调仍只持有旧轮记录。
  updateAgentSessionMeta(session.id, {
    ...childSessionOptions(record.permissionMode, thinkingLevel),
    delegationStatus: 'running',
    delegationRuns: runs,
    delegationUserMessageUuid: userMessageUuid,
    delegationDepth: 1,
  })
  runDelegation(ctx, record, prompt, userMessageUuid)
  return record
}

interface WaitResolution {
  /** 仍在内存中、需要实际等待的委派 */
  liveRecords: DelegationRecord[]
  /** 不在内存、但持久化记录已是终态的委派（如应用重启后的遗留委派） */
  settled: Array<Record<string, unknown>>
}

/**
 * 解析等待目标：内存中的进行中委派照常等待；
 * 不在内存的委派回退到持久化记录（重启后遗留），已终态则直接计入完成。
 * 两处都查不到才抛错。
 */
function resolveWaitTargets(
  ids: string[], parentSessionId: string, includeEvidence: boolean,
  initialRuns?: ReadonlyMap<string, DelegationRecord>,
): WaitResolution {
  const liveRecords: DelegationRecord[] = []
  const persistedIds: string[] = []
  for (const id of new Set(ids)) {
    const record = initialRuns?.get(id) ?? delegations.get(id)
    if (record) {
      if (record.parentSessionId !== parentSessionId) {
        throw new Error(`委派不属于当前父会话: ${id}`)
      }
      liveRecords.push(record)
      continue
    }
    persistedIds.push(id)
  }
  return { liveRecords, settled: getDelegationResults(parentSessionId, persistedIds, includeEvidence) }
}

// completedCount 沿用原有的“终态数”语义。失败、取消和中断不能算作拿到有效答复。
function summarizeDelegations(items: Array<Record<string, unknown>>) {
  const runningCount = items.filter((item) => item.status === 'running').length
  const succeededCount = items.filter((item) => item.status === 'completed'
    && typeof item.resultSummary === 'string' && item.resultSummary.trim()).length
  return {
    allSucceeded: items.length > 0 && succeededCount === items.length,
    succeededCount,
    failedCount: items.filter((item) => item.status === 'failed').length,
    cancelledCount: items.filter((item) => item.status === 'cancelled').length,
    interruptedCount: items.filter((item) => item.status === 'interrupted').length,
    completedCount: items.length - runningCount,
    runningCount,
  }
}

type WaitStatus = 'completed' | 'blocked' | 'timeout'

async function waitForLiveRecords(
  records: DelegationRecord[],
  timeoutSeconds: number,
  liveTarget: number,
  signal?: AbortSignal,
): Promise<WaitStatus> {
  signal?.throwIfAborted()
  function current(): WaitStatus | undefined {
    if (records.filter((record) => record.status !== 'running').length >= liveTarget) return 'completed'
    if (records.some((record) => record.status === 'running' && getPendingBlockedEvents(record.delegationId).length)) return 'blocked'
    return undefined
  }
  const initial = current()
  if (initial) return initial
  if (timeoutSeconds === 0) return 'timeout'

  return new Promise<WaitStatus>((resolve, reject) => {
    function cleanup(): void {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      for (const record of records) record.listeners.delete(check)
    }
    function finish(status: WaitStatus): void {
      cleanup()
      resolve(status)
    }
    function abort(): void {
      cleanup()
      reject(signal?.reason ?? new Error('等待已取消'))
    }
    function check(): void {
      const status = current()
      if (status) finish(status)
    }
    const timer = setTimeout(() => finish('timeout'), timeoutSeconds * 1000)
    for (const record of records) if (record.status === 'running') record.listeners.add(check)
    signal?.addEventListener('abort', abort, { once: true })
  })
}

function getCurrentParentPermissionMode(ctx: CollaborationToolContext, parent: AgentSessionMeta): PromaPermissionMode {
  return resolveDelegationPermissionMode(
    ctx.parentRun ? ctx.parentRun.permissionMode() ?? 'plan' : ctx.chatMode === 'plan' ? 'plan' : ctx.permissionMode,
    parent.chatMode === 'plan' ? 'plan' : parent.permissionMode,
  )
}

function getDelegationTarget(ctx: CollaborationToolContext, args?: DelegateAgentArgs) {
  return resolveDelegationTarget({
    parentChannelId: ctx.channelId,
    parentModelId: ctx.modelId?.trim() || undefined,
    chatMode: ctx.chatMode,
    ...ctx.delegationPolicy,
    requestedChannelId: args?.channelId?.trim() || undefined,
    requestedModelId: args?.modelId?.trim() || undefined,
  })
}

function getAvailableAgentModels(ctx: CollaborationToolContext): Record<string, unknown> {
  const currentModelId = ctx.modelId?.trim() || undefined
  const channels = listEnabledAgentModelsAcrossChannels()
  const target = getDelegationTarget(ctx)
  const pinned = ctx.chatMode === 'fusion' && !!ctx.delegationPolicy?.fusionWorker
  if (pinned) assertEnabledModelForChannel({ ...target, purpose: 'Fusion 执行' })
  return {
    current: { channelId: ctx.channelId, modelId: currentModelId },
    defaultForDelegation: { channelId: target.channelId, modelId: target.modelId, thinkingLevel: target.thinkingLevel },
    channels: channels.map((channel) => ({
      ...channel,
      current: channel.channelId === ctx.channelId,
      models: channel.models.map((model) => ({
        ...model,
        current: channel.channelId === ctx.channelId && model.id === currentModelId,
      })),
    })),
    modelCount: channels.reduce((sum, channel) => sum + channel.models.length, 0),
    note: pinned
      ? '本轮 Fusion 只能使用用户选定的 defaultForDelegation，请省略 channelId 和 modelId。'
      : channels.length > 0
        ? '委派时可同时传 channelId 与 modelId 选择任意渠道的模型；都不传则使用 defaultForDelegation。只传 modelId 时按当前渠道查找。'
        : '没有启用的 Agent 模型，请先在渠道设置中启用模型。',
  }
}

/**
 * 只在父会话被主动停止时联动本轮派发。取消等待、工具超时及自然结束均不取消子任务。
 * 已结束的子会话被用户独立打开时没有运行中的委派记录，不能被此处中断。
 */
export function stopDelegationsForRun(parentSessionId: string, generation: number): void {
  for (const record of [...delegations.values()]) {
    if (record.parentSessionId !== parentSessionId || record.parentRunGeneration !== generation || record.status !== 'running') continue
    try {
      stopDelegation(parentSessionId, record.delegationId)
    } catch (error) {
      console.warn('[协作工具] 停止子会话失败', record.childSessionId, error)
    }
  }
}

function stopDelegationOnce(parentSessionId: string, delegationId: string, toolCallId: string): Record<string, unknown> {
  // 迟到的停止调用重放不能误停相同委派 ID 的下一轮。
  return piStopCalls.getOrCreate(parentSessionId, toolCallId?.trim() ? `${toolCallId}:${delegationId}` : undefined, () =>
    stopDelegation(parentSessionId, delegationId),
  )
}

function stopDelegation(parentSessionId: string, delegationId: string): Record<string, unknown> {
  const record = delegations.get(delegationId)
  if (!record) {
    // 不在内存：可能是应用重启后的遗留委派。回退到持久化记录（完全找不到才抛错），无法主动停止
    return {
      delegation: getDelegationResult(parentSessionId, delegationId),
      stopped: false,
      note: '该委派不在当前运行内存中（可能因应用重启已中断），无法主动停止。',
    }
  }
  if (record.parentSessionId !== parentSessionId) {
    throw new Error(`未找到当前会话下的委派: ${delegationId}`)
  }
  if (record.status !== 'running') {
    return {
      delegation: getDelegationSummary(record),
      stopped: false,
    }
  }

  stopRegisteredAgent(record.childSessionId)
  markDelegationFinished(record, { status: 'cancelled' })
  return {
    delegation: getDelegationSummary(record),
    stopped: true,
  }
}

function startDelegation(
  ctx: CollaborationToolContext,
  parent: AgentSessionMeta,
  args: DelegateAgentArgs,
  toolUseId: string,
  sharedContext?: string,
): StartDelegationResult {
  const task = assertNonBlank(args.task, 'task')
  // 共享背景只发给子会话，不能挤掉标题和持久化目标里的实际分工。
  const promptTask = buildDelegationTaskWithSharedContext({ sharedContext, task })
  const delegationId = randomUUID()
  const role = args.role ?? 'custom'
  const title = normalizeTitle(args.title, `协作：${task}`)
  const goal = truncateText(task, DELEGATION_GOAL_CHAR_LIMIT)
  const permissionMode = resolveDelegationPermissionMode(getCurrentParentPermissionMode(ctx, parent), args.permissionMode)
  const target = getDelegationTarget(ctx, args)
  const thinkingLevel = resolveDelegationThinkingLevel(ctx.delegationPolicy?.ultraMode, assertThinkingLevel(args.thinkingLevel), target.thinkingLevel)
  const childChannelId = target.channelId
  const effectiveModelId = assertEnabledModelForChannel({
    channelId: childChannelId,
    modelId: target.modelId,
    purpose: '创建协作子会话',
  })
  if (!effectiveModelId) throw new Error('未指定可用的协作子会话模型')
  if (!ctx.workspaceId) throw new Error('创建协作子会话需要绑定项目')
  const userMessageUuid = randomUUID()
  const startedAt = Date.now()
  const runs: AgentDelegationRun[] = [{ toolUseId, userMessageUuid, startedAt, status: 'running' }]
  const child = createDelegatedAgentSession({
    title, channelId: childChannelId, workspaceId: ctx.workspaceId, modelId: effectiveModelId,
  }, {
    permissionMode,
    reasoningLevel: thinkingLevel,
    parentSessionId: ctx.sessionId,
    rootSessionId: parent.rootSessionId ?? parent.id,
    sourceDelegationId: delegationId,
    sourceAutomationId: parent.sourceAutomationId,
    delegationRole: role,
    delegationRuns: runs,
    delegationUserMessageUuid: userMessageUuid,
    delegationGoal: goal,
  })
  const childThinkingLevel: AgentThinkingLevel = child.reasoningLevel ?? 'high'

  const record: DelegationRecord = {
    delegationId,
    parentSessionId: ctx.sessionId,
    childSessionId: child.id,
    channelId: childChannelId,
    modelId: effectiveModelId,
    thinkingLevel: childThinkingLevel,
    title,
    role,
    goal,
    permissionMode,
    status: 'running',
    runs,
    startedAt,
    listeners: new Set(),
  }

  const prompt = buildDelegationPrompt({
    parentSessionId: ctx.sessionId,
    delegationId,
    role,
    task: promptTask,
    expectedOutput: args.expectedOutput,
    independentCheck: ctx.delegationPolicy?.ultraMode === true,
  })

  runDelegation(ctx, record, prompt, userMessageUuid)

  return {
    record,
    effectivePermissionMode: permissionMode,
    effectiveModelId,
    configuredThinkingLevel: childThinkingLevel,
  }
}

// ===== Pi Runtime 桥接 =====

/**
 * 为 Pi runtime 构建协作会话工具定义。
 * 复用同一份内部状态（delegations Map、blocked events 等），
 * 只是用 Pi SDK 的 defineTool() + TypeBox schema 包装。
 */
export function buildPiCollaborationTools(
  sdk: PiToolFactory,
  input: CollaborationToolContext,
): unknown[] {
  if (!input.workspaceId) return []
  try {
    const parent = getAgentSessionMeta(input.sessionId)
    if (!parent || !canOfferCollaboration(input.triggeredBy, parent.parentSessionId, parent.delegationDepth, parent.sourceDelegationId)) return []
    return definePiCollaborationTools(sdk, input, parent)
  } catch (error) {
    console.error('[Pi 桥接] 注入 collaboration 工具失败:', error)
    return []
  }
}

function definePiCollaborationTools(
  sdk: PiToolFactory,
  input: CollaborationToolContext,
  parent: AgentSessionMeta,
): unknown[] {
  const { Type } = require('typebox') as typeof import('typebox')
  const policy = input.delegationPolicy ?? {
    ultraMode: parent.ultraMode === true || parent.persistentMode === true,
    fusionWorker: parent.fusionWorker,
  }
  const ctx: CollaborationToolContext = {
    ...input,
    chatMode: input.chatMode ?? parent.chatMode,
    delegationPolicy: {
      ultraMode: policy.ultraMode,
      fusionWorker: policy.fusionWorker && { ...policy.fusionWorker },
    },
  }
  // 以收取方本轮的策略为准，防止切回普通模式时从缓存的委派带出增强字段。
  const allowBatchWait = policy.ultraMode === true
  const allowFirst = allowBatchWait && ctx.allowFirstResult === true && (!ctx.triggeredBy || ctx.triggeredBy === 'user')
    && (!ctx.chatMode || ctx.chatMode === 'build') && ctx.permissionMode !== 'plan'
  const includeEvidence = allowBatchWait || ctx.chatMode === 'fusion'
  // 本轮开始时仍在跑的委派及本轮发起的委派都可省略 ID 等待，避免错过快速完成的子任务。
  const currentIds = new Set(Array.from(delegations.values())
    .filter((item) => item.parentSessionId === ctx.sessionId && item.status === 'running')
    .map((item) => item.delegationId))

  function briefAnswer(item: Record<string, unknown>) {
    return {
      delegationId: item.delegationId, channelId: item.channelId, modelId: item.modelId,
      permissionMode: item.permissionMode, goal: item.goal, status: item.status, resultSummary: item.resultSummary,
    }
  }

  const permissionModeType = Type.Optional(Type.Union([Type.Literal('plan'), Type.Literal('bypassPermissions')], {
    description: '可指定 plan 限制子会话仅做计划，子会话权限不能高于父会话。',
  }))
  const roleType = Type.Optional(Type.Union([
    Type.Literal('explore'),
    Type.Literal('research'),
    Type.Literal('implement'),
    Type.Literal('review'),
    Type.Literal('custom'),
  ], { description: '子任务角色' }))

  const waitType = Type.Optional(Type.Number({
    description: `等待秒数，默认 ${DEFAULT_DELEGATION_WAIT_SECONDS}，最大 ${MAX_DELEGATION_WAIT_SECONDS}，0 只查状态。完成或受阻会提前返回。`,
  }))
  const pinnedWorker = ctx.chatMode === 'fusion' && !!policy.fusionWorker
  const channelId = Type.Optional(Type.String({ description: pinnedWorker ? '沿用 Fusion 所选渠道，请省略' : '跨渠道时指定目标渠道 ID' }))
  const modelId = Type.Optional(Type.String({ description: pinnedWorker ? '沿用 Fusion 所选模型，请省略' : '可选目标模型 ID' }))
  const strength = policy.ultraMode ? '本轮固定请求 max，省略此项'
    : ctx.chatMode === 'fusion' ? '子任务思考强度，默认请求 max' : '子任务思考强度，未传则沿用默认值'
  const thinkingLevelType = Type.Optional(Type.Union([
    Type.Literal('off'),
    Type.Literal('minimal'),
    Type.Literal('low'),
    Type.Literal('medium'),
    Type.Literal('high'),
    Type.Literal('xhigh'),
    Type.Literal('max'),
  ], { description: strength }))

  const delegateItemType = Type.Object({
    title: Type.Optional(Type.String({ description: '子会话标题' })),
    role: roleType,
    task: Type.String({ description: '发送给子 Agent 的完整任务说明' }),
    expectedOutput: Type.Optional(Type.String({ description: '希望子 Agent 最终返回的格式或要点' })),
    channelId,
    modelId,
    thinkingLevel: thinkingLevelType,
    permissionMode: permissionModeType,
  })

  // 普通模式、Persistent、Fusion 的分步调用保留原有格式。完整回执始终交给运行时和界面。
  const briefBatch = allowBatchWait && ctx.chatMode !== 'fusion' && !parent.persistentMode

  function piJsonResult(payload: unknown, compact = false, visible: unknown = payload) {
    const keys = includeEvidence ? delegationReadbacks(payload) : undefined
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(visible, null, compact ? 0 : 2) }],
      details: payload,
      ...(keys && { mirageReadbacks: keys }),
    }
  }

  return [
    sdk.defineTool({
      name: 'mcp__collaboration__list_available_agent_models',
      label: '列出可用模型',
      description: allowBatchWait && ctx.chatMode !== 'fusion'
        ? '目标不明确时查询可用模型。沿用默认或已有用户指定的完整 channelId 和 modelId 时直接派发，工具核验有效性。'
        : '列出所有已启用渠道（可跨供应商）里可用于协作子 Agent 的模型，以及不指定时的默认模型与思考强度。需要给 delegate_agent/delegate_agents 指定 channelId/modelId 前应先调用此工具。',
      parameters: Type.Object({}),
      async execute() {
        return piJsonResult(getAvailableAgentModels(ctx))
      },
    }),
    sdk.defineTool({
      name: 'mcp__collaboration__delegate_agent',
      label: '委派子 Agent',
      description: '派发一个独立子任务，启动后用 wait_for_delegations 等待并验收。返回的思考档是请求值，实际档位按模型能力调整。',
      parameters: Type.Object({
        title: Type.Optional(Type.String({ description: '子会话标题' })),
        role: roleType,
        task: Type.String({ description: '发送给子 Agent 的完整任务说明，必须自包含必要上下文' }),
        expectedOutput: Type.Optional(Type.String({ description: '希望子 Agent 最终返回的格式或要点' })),
        channelId,
        modelId,
        thinkingLevel: thinkingLevelType,
        permissionMode: permissionModeType,
      }),
      async execute(toolCallId: string, params: unknown) {
        const args = params as DelegateAgentArgs
        const result = piDelegateAgentCalls.getOrCreate(ctx.sessionId, toolCallId, () => {
          const parent = assertCanCreateDelegation(ctx)
          const created = startDelegation(ctx, parent, args, toolCallId)
          return {
            delegationId: created.record.delegationId,
            effectivePermissionMode: created.effectivePermissionMode,
            effectiveModelId: created.effectiveModelId,
            configuredThinkingLevel: created.configuredThinkingLevel,
          }
        })
        currentIds.add(result.delegationId)
        return piJsonResult({
          delegation: getDelegationResult(ctx.sessionId, result.delegationId, includeEvidence),
          effectivePermissionMode: result.effectivePermissionMode,
          effectiveModelId: result.effectiveModelId,
          configuredThinkingLevel: result.configuredThinkingLevel,
          note: '记录 delegationId，依赖这项工作时先用 wait_for_delegations 核对状态与结果。',
        })
      },
    }),
    sdk.defineTool({
      name: 'mcp__collaboration__delegate_agents',
      label: '批量委派子 Agent',
      description: allowBatchWait
        ? '仅将值得分工的独立任务并行派发。每项只填 task 和必要的模型标识。只等本批时用 waitForCompletion=true 直接收齐。查 allSucceeded、failures 和各项结果。blocked 看 pendingBlockedEvents，timeout 续等，不重复派发。'
        : '并行派发独立子任务，检查 failures 并用 wait_for_delegations 收取成功项。思考档为请求值，实际档位按模型能力调整。',
      parameters: Type.Object({
        sharedContext: Type.Optional(Type.String({ description: '批量子任务共用背景' })),
        items: Type.Array(delegateItemType, { minItems: 1, maxItems: MAX_RUNNING_DELEGATIONS_PER_PARENT, description: '要创建的子会话列表，最多 50 个' }),
        ...(allowBatchWait && {
          waitForCompletion: Type.Optional(Type.Boolean({ description: '默认派发后立即返回。true 同次等齐本批已启动项，派发失败也计入 allSucceeded。' })),
          ...(allowFirst && {
            waitForFirst: Type.Optional(Type.Boolean({ description: '可先验收任一分区时填 true。首项终止就返回，partial 表示其他项还在执行。按 remainingIds 收齐。不能与 waitForCompletion 同时为 true。' })),
          }),
          timeoutSeconds: waitType,
        }),
      }),
      async execute(toolCallId: string, params: unknown, signal?: AbortSignal) {
        const args = params as DelegateAgentsArgs
        if (args.waitForFirst === true && !allowFirst) throw new Error('本轮不支持提前收取首项，请等待整批结果。')
        const first = allowFirst && args.waitForFirst === true
        if (first && args.waitForCompletion === true) throw new Error('批量委派请选择等待首项或等待全部，不能同时选择。')
        const wait = first || (allowBatchWait && args.waitForCompletion === true)
        if (wait) signal?.throwIfAborted()
        const batch = piDelegateAgentsCalls.getOrCreate(ctx.sessionId, toolCallId, () => {
          if (!args.items.length) throw new Error('批量委派至少需要一个任务')
          const parent = assertCanCreateDelegation(ctx, args.items.length)
          // thinkingLevel 是整批的结构性输入；必须先完整校验，避免后续非法项导致前置子会话已创建。
          args.items.forEach((item) => assertThinkingLevel(item.thinkingLevel))
          const created: PiDelegationToolResult[] = []
          const failures: Array<{ index: number; title?: string; error: string }> = []
          const initialRuns = wait ? new Map<string, DelegationRecord>() : undefined
          args.items.forEach((item, index) => {
            try {
              const started = startDelegation(ctx, parent, item, toolCallId, args.sharedContext)
              initialRuns?.set(started.record.delegationId, started.record)
              created.push({
                delegationId: started.record.delegationId,
                effectivePermissionMode: started.effectivePermissionMode,
                effectiveModelId: started.effectiveModelId,
                configuredThinkingLevel: started.configuredThinkingLevel,
              })
            } catch (error) {
              failures.push({
                index,
                title: item.title,
                error: error instanceof Error ? error.message : '未知错误',
              })
            }
          })
          return { created, failures, initialRuns }
        })
        const ids = batch.created.map(item => item.delegationId)
        for (const id of ids) currentIds.add(id)
        const dispatch = {
          effectivePermissionModes: batch.created.map((item) => ({
            delegationId: item.delegationId,
            permissionMode: item.effectivePermissionMode,
          })),
          effectiveModels: batch.created.map((item) => ({
            delegationId: item.delegationId,
            modelId: item.effectiveModelId,
          })),
          configuredThinkingLevels: batch.created.map((item) => ({
            delegationId: item.delegationId,
            thinkingLevel: item.configuredThinkingLevel,
          })),
          failures: batch.failures,
          createdCount: batch.created.length,
          failedCount: batch.failures.length,
          maxRunningDelegations: MAX_RUNNING_DELEGATIONS_PER_PARENT,
        }
        if (!wait) {
          const rows = getDelegationResults(ctx.sessionId, ids, includeEvidence)
          const payload = { delegations: rows, ...dispatch }
          // 首次派发时，模型、权限与请求强度已在每行列明。重放遇到改档、受阻或终态时保留全量信息。
          if (!briefBatch || dispatch.failedCount || !rows.length || !rows.every((row, index) => {
            const start = batch.created[index]!
            return row.status === 'running' && Array.isArray(row.pendingBlockedEvents) && !row.pendingBlockedEvents.length
              && row.permissionMode === start.effectivePermissionMode && row.modelId === start.effectiveModelId
              && row.thinkingLevel === start.configuredThinkingLevel
          })) return piJsonResult(payload)
          return piJsonResult(payload, true, {
            delegations: rows, createdCount: dispatch.createdCount, maxRunningDelegations: dispatch.maxRunningDelegations,
            failedCount: 0, failures: [],
          })
        }
        // 只缓存派发结果。重放各自等待或取消，空批次不能回退到本轮的其他委派。
        const { liveRecords, settled } = resolveWaitTargets(ids, ctx.sessionId, includeEvidence, batch.initialRuns)
        const status = ids.length
          ? await waitForLiveRecords(liveRecords, resolveDelegationWaitSeconds(args.timeoutSeconds),
            first ? Math.max(0, 1 - settled.length) : liveRecords.length, signal)
          : 'not_started'
        signal?.throwIfAborted()
        const results = [...liveRecords.map(item => getDelegationSummary(item, includeEvidence)), ...settled]
        // failedCount 沿用派发失败数，另列已启动后执行失败的数量。
        const { failedCount: executionFailedCount, allSucceeded, ...counts } = summarizeDelegations(results)
        // 首项就绪即可先验收或启动依赖项。其余仍是交付义务，不沿用 mode=any 的可选候选语义。
        if (first && counts.runningCount > 0) {
          return piJsonResult({
            status: status === 'completed' ? 'partial' : status, mode: 'first', allSucceeded: false,
            ...counts, executionFailedCount, ...dispatch, delegations: results,
            remainingIds: results.filter(item => item.status === 'running').map(item => item.delegationId),
            note: '先检查已返回项，未完成项仍在运行。用 wait_for_delegations 的 delegationIds 收取 remainingIds，核对派发和执行失败，不要重派。',
          }, true)
        }
        const success = status === 'completed' && !batch.failures.length && allSucceeded
        const receipt = {
          status, mode: 'all', allSucceeded: success,
          ...counts, executionFailedCount, ...dispatch, delegations: results,
        }
        // 已完成的纯答复只给模型一份有对应关系的结果。全量回执仍留给恢复、界面和运行时。
        // 协作改过文件、有验收证据、需继续等待或部分失败时，完整转交原信息。
        if (!success || ctx.chatMode === 'fusion' || results.some(item => item.workEvidence)) return piJsonResult(receipt, true)
        const brief = {
          status, mode: 'all', allSucceeded: true, createdCount: ids.length,
          succeededCount: results.length, failedCount: 0, executionFailedCount: 0, failures: [],
          delegations: results.map(briefAnswer),
        }
        return piJsonResult(receipt, true, brief)
      },
    }),
    sdk.defineTool({
      name: 'mcp__collaboration__wait_for_delegations',
      label: '等待子会话完成',
      description: 'mode=all 等齐，mode=any 等部分。completed 仅表示等到终态。allSucceeded、succeededCount 仅统计所等待的 ID，派发失败另查 failures。blocked 查看 pendingBlockedEvents，timeout 可继续等待。',
      parameters: Type.Object({
        delegationIds: Type.Optional(Type.Array(Type.String(), { description: '委派 ID，省略或空数组表示本轮涉及的全部委派，包含已结束项' })),
        mode: Type.Optional(Type.Union([Type.Literal('all'), Type.Literal('any')])),
        minCompleted: Type.Optional(Type.Number({ description: 'mode=any 时至少等待完成的数量，默认 1' })),
        timeoutSeconds: waitType,
      }),
      async execute(_toolCallId: string, params: unknown, signal?: AbortSignal) {
        signal?.throwIfAborted()
        const args = params as { delegationIds?: string[]; mode?: 'all' | 'any'; minCompleted?: number; timeoutSeconds?: number }
        const ids = args.delegationIds?.length ? args.delegationIds : [...currentIds]
        const { liveRecords, settled } = resolveWaitTargets(ids, ctx.sessionId, includeEvidence)
        const totalTargets = liveRecords.length + settled.length
        if (totalTargets === 0) {
          return piJsonResult({ ...summarizeDelegations([]), delegations: [], note: '没有找到可等待的协作委派' })
        }
        const mode = args.mode ?? 'all'
        const minCompleted = Math.trunc(args.minCompleted ?? 1)
        const timeoutSeconds = resolveDelegationWaitSeconds(args.timeoutSeconds)
        const targetCompleted = mode === 'all' ? totalTargets : Math.max(1, Math.min(minCompleted, totalTargets))
        const liveTarget = Math.max(0, targetCompleted - settled.length)
        const waitResult = liveRecords.length > 0
          ? await waitForLiveRecords(liveRecords, timeoutSeconds, liveTarget, signal)
          : 'completed'
        const allDelegations = [...liveRecords.map(item => getDelegationSummary(item, includeEvidence)), ...settled]
        const receipt = {
          status: waitResult,
          mode,
          ...(mode === 'any' ? { minCompleted: targetCompleted } : {}),
          ...summarizeDelegations(allDelegations),
          delegations: allDelegations,
        }
        // 只精简本轮已全部成功的纯答复。历史恢复、部分收取及带验收凭据的结果保持完整。
        if (briefBatch && mode === 'all' && waitResult === 'completed' && receipt.allSucceeded && !settled.length
          && liveRecords.every(item => currentIds.has(item.delegationId) && !item.workEvidence)) {
          return piJsonResult(receipt, true, { ...receipt, delegations: allDelegations.map(briefAnswer) })
        }
        return piJsonResult(receipt)
      },
    }),
    sdk.defineTool({
      name: 'mcp__collaboration__list_delegations',
      label: '列出协作子会话',
      description: '列出当前父会话创建的 Mirage 协作子会话及状态。返回中的 thinkingLevel 表示配置/请求值，不代表模型 capability normalization 后的实际运行档位。',
      parameters: Type.Object({
        includeCompleted: Type.Optional(Type.Boolean({ description: '是否包含已完成委派，默认 true' })),
      }),
      async execute(_toolCallId: string, params: unknown) {
        const args = params as { includeCompleted?: boolean }
        const delegationsResult = listKnownDelegations(ctx.sessionId, includeEvidence, args.includeCompleted === false)
        return piJsonResult({
          maxRunningDelegations: MAX_RUNNING_DELEGATIONS_PER_PARENT,
          runningCount: delegationsResult.filter((item) => item.status === 'running').length,
          delegations: delegationsResult,
        })
      },
    }),
    sdk.defineTool({
      name: 'mcp__collaboration__get_delegation_results',
      label: '读取子会话结果',
      description: '按委派 ID 读取一个或多个 Mirage 协作子会话的结果摘要。返回中的 thinkingLevel 表示配置/请求值，不代表模型 capability normalization 后的实际运行档位。',
      parameters: Type.Object({
        delegationIds: Type.Array(Type.String(), { description: '要读取结果的委派 ID 列表' }),
      }),
      async execute(_toolCallId: string, params: unknown) {
        const args = params as { delegationIds: string[] }
        return piJsonResult({
          delegations: getDelegationResults(ctx.sessionId, args.delegationIds, includeEvidence),
        })
      },
    }),
    sdk.defineTool({
      name: 'mcp__collaboration__set_delegation_thinking_level',
      label: '设置子会话思考强度',
      description: '父 Agent 修改自己创建的协作子会话思考强度。当前已运行的 turn 不会中途切换，新强度从下一轮或续跑开始生效。',
      parameters: Type.Object({
        delegationId: Type.String({ description: '要修改的委派 ID' }),
        thinkingLevel: Type.Union([
          Type.Literal('off'),
          Type.Literal('minimal'),
          Type.Literal('low'),
          Type.Literal('medium'),
          Type.Literal('high'),
          Type.Literal('xhigh'),
          Type.Literal('max'),
        ], { description: '新的子会话思考强度' }),
      }),
      async execute(_toolCallId: string, params: unknown) {
        const args = params as { delegationId: string; thinkingLevel: AgentThinkingLevel }
        return piJsonResult(setDelegationThinkingLevel(ctx, args.delegationId, args.thinkingLevel))
      },
    }),
    sdk.defineTool({
      name: 'mcp__collaboration__stop_delegation',
      label: '停止子会话',
      description: '停止一个正在运行的 Mirage 协作子会话。',
      parameters: Type.Object({
        delegationId: Type.String({ description: '要停止的委派 ID' }),
      }),
      async execute(toolCallId: string, params: unknown) {
        const args = params as { delegationId: string }
        return piJsonResult(stopDelegationOnce(ctx.sessionId, args.delegationId, toolCallId))
      },
    }),
    sdk.defineTool({
      name: 'mcp__collaboration__stop_delegations',
      label: '批量停止子会话',
      description: '批量停止多个正在运行的 Mirage 协作子会话。',
      parameters: Type.Object({
        delegationIds: Type.Array(Type.String(), { description: '要停止的委派 ID 列表' }),
      }),
      async execute(toolCallId: string, params: unknown) {
        const args = params as { delegationIds: string[] }
        return piJsonResult({
          results: args.delegationIds.map((delegationId) => stopDelegationOnce(ctx.sessionId, delegationId, toolCallId)),
        })
      },
    }),
    sdk.defineTool({
      name: 'mcp__collaboration__answer_delegation_question',
      label: '代答子会话问题',
      description: '根据已有明确要求回答子会话的普通问题。权限和计划审批只能由用户在子会话中处理。',
      parameters: Type.Object({
        delegationId: Type.String({ description: '子会话所属的委派 ID' }),
        blockedEventId: Type.String({ description: '要回答的阻塞事件 ID' }),
        answers: Type.Record(Type.String(), Type.String(), { description: 'AskUserQuestion 的回答' }),
      }),
      async execute(_toolCallId: string, params: unknown) {
        const args = params as { delegationId: string; blockedEventId: string; answers?: Record<string, string> }
        const record = delegations.get(args.delegationId)
        const blocked = getBlockedEventById(args.blockedEventId)
        if (!record || record.parentSessionId !== ctx.sessionId || record.status !== 'running'
          || !blocked || blocked.delegationId !== record.delegationId || blocked.childSessionId !== record.childSessionId) {
          throw new Error('该阻塞事件不属于当前父会话的运行中委派，或已经处理')
        }
        if (blocked.type !== 'ask_user' || !blocked.askUserRequestId) {
          throw new Error('权限和计划审批需要用户在子会话中处理，父 Agent 不得代为授权')
        }
        if (!args.answers || !Object.values(args.answers).some((value) => value.trim())) throw new Error('请提供明确的回答')
        const { askUserService } = await import('./agent-ask-user-service')
        if (blocked.resolved || !blockedEvents.has(blocked.id)) return piJsonResult({ answered: false, delegation: getDelegationSummary(record), note: '该阻塞事件已处理' })
        const sessionId = askUserService.respondToAskUser(blocked.askUserRequestId, args.answers)
        if (sessionId === blocked.childSessionId) {
          blocked.resolved = true
          blockedEvents.delete(blocked.id)
          _eventBusRef?.emit(blocked.childSessionId, {
            kind: 'proma_event',
            event: { type: 'ask_user_resolved', requestId: blocked.askUserRequestId },
          })
        }
        return piJsonResult({ answered: blocked.resolved, type: 'ask_user', delegation: getDelegationSummary(record) })
      },
    }),
    sdk.defineTool({
      name: 'mcp__collaboration__continue_delegation',
      label: '追加后续指令',
      description: '在原模型和上下文中继续已结束的协作子会话并等待结果。模型已变更时另派任务。blocked 需处理阻塞，timeout 可继续调用 wait_for_delegations。',
      parameters: Type.Object({
        delegationId: Type.String({ description: '要继续操作的委派 ID' }),
        message: Type.String({ description: '追加给子 Agent 的后续指令' }),
        timeoutSeconds: waitType,
      }),
      async execute(toolCallId: string, params: unknown, signal?: AbortSignal) {
        signal?.throwIfAborted()
        const args = params as { delegationId: string; message: string; timeoutSeconds?: number }
        // 重放复用同一轮执行，每个调用独立等待和取消。
        const record = piContinueCalls.getOrCreate(ctx.sessionId, toolCallId, () =>
          continueDelegation(ctx, args.delegationId, args.message, toolCallId),
        )
        currentIds.add(record.delegationId)
        const status = await waitForLiveRecords([record], resolveDelegationWaitSeconds(args.timeoutSeconds), 1, signal)
        return piJsonResult({
          status,
          succeeded: record.status === 'completed',
          delegation: getDelegationSummary(record, includeEvidence),
          note: status === 'blocked' ? '子会话遇到阻塞，请检查 pendingBlockedEvents。'
            : status === 'timeout' ? '子会话仍在运行，可稍后用 wait_for_delegations 等待结果。' : undefined,
        })
      },
    }),
  ]
}
