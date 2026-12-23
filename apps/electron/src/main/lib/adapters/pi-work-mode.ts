import type { AgentTurnContext } from '@earendil-works/pi-agent-core'
import type { AgentSession } from '@earendil-works/pi-coding-agent'
import type { PermissionResult } from '../agent-permission-service'
import type { RuntimeGuardResultOverride } from '../agent-runtime-guards'
import { DelegationCheck } from './pi-delegation-check'
import { asRecord, DeliveryCheck, type WorkGap, type WorkResult } from './pi-delivery-check'
import { restorePiInput } from './pi-message-adapter'

export interface PiWorkMode {
  persistent: boolean
  fusion: boolean
  collaboration: boolean
  enhanced: boolean
}

const collaborationPrefix = 'mcp__collaboration__'
const maxChecks = 4

/** 只在当前请求内记录事实，工具文本、文件名、委派目标均不拼入系统指令。 */
export class WorkModeCheck {
  private readonly openTasks = new Map<string, string>()
  private readonly delegations: DelegationCheck
  private readonly blocked = new Set<string>()
  private readonly checked = new Set<string>()
  private readonly reviewed = new Set<string>()
  private readonly delivery?: DeliveryCheck
  private readonly nudged = new Set<string>()
  private readonly approved = new Map<string, Record<string, unknown>>()
  private completedTask = false
  private awaitingUser = false
  private checks = 0
  instruction?: string
  incomplete?: RuntimeGuardResultOverride

  constructor(private readonly mode: PiWorkMode, cwd = process.cwd()) {
    if (mode.enhanced) this.delivery = new DeliveryCheck(cwd)
    this.delegations = new DelegationCheck(this.delivery)
  }

  get verifier() { return this.delivery?.verifier }

  /** 用户插话可以改变目标、暂停或取消。旧检查不能与新输入竞争。 */
  reset(): void {
    this.openTasks.clear()
    this.delegations.reset()
    this.blocked.clear()
    this.checked.clear()
    this.reviewed.clear()
    this.nudged.clear()
    this.approved.clear()
    this.delivery?.reset()
    this.checks = 0
    this.completedTask = this.awaitingUser = false
    this.instruction = undefined
    this.incomplete = undefined
  }

  recordPermission(result: PermissionResult, callId?: string, requested?: Record<string, unknown>): void {
    if (result.behavior === 'deny') {
      if (result.decisionClassification === 'user_reject' || result.interrupt) this.awaitingUser = true
    } else if (callId && result.updatedInput && result.updatedInput !== requested) {
      this.approved.set(callId, result.updatedInput)
    }
  }

  recordExecuted(result: WorkResult, id: string, input: unknown): void {
    const updated = this.approved.get(id)
    this.approved.delete(id)
    this.record(result, restorePiInput(result.toolName, asRecord(input) ?? {}, updated))
  }

  record(result: WorkResult, args: Record<string, unknown> = {}): void {
    const { toolName } = result
    const inspection = this.delivery?.record(result, args)
    if (inspection) {
      this.delegations.inspect(inspection)
      // 确有新证据消除了缺口后，同一通路再发生回归仍值得指出。原样失败不会刷新提醒。
      if (this.reviewed.size) {
        const remaining = new Set(this.gaps().map(gap => gap.key))
        for (const key of this.reviewed) if (!remaining.has(key)) this.reviewed.delete(key)
      }
    }
    if (result.isError) {
      if (toolName === 'AskUserQuestion' || toolName === 'ExitPlanMode') this.awaitingUser = true
      return
    }
    const details = asRecord(result.details)
    if (this.mode.enhanced && (toolName === 'TaskCreate' || toolName === 'TaskUpdate')) {
      const task = asRecord(details?.task)
      if (typeof task?.id !== 'string' || typeof task.status !== 'string') return
      const key = 'task-' + task.id
      if (task.status === 'pending' || task.status === 'in_progress') this.openTasks.set(task.id, task.status)
      else this.openTasks.delete(task.id)
      if (task.status === 'completed') this.completedTask = true
      if (task.status === 'blocked' || task.status === 'error') this.blocked.add(key)
      else this.blocked.delete(key)
    }
    if (toolName === 'proma_goal_update') {
      const goal = asRecord(details?.goal)
      if (goal?.status === 'blocked' || goal?.status === 'complete') this.awaitingUser = true
    }
    if (!this.mode.collaboration || !toolName.startsWith(collaborationPrefix) || !details) return
    this.delegations.record(toolName.slice(collaborationPrefix.length), details, args, asRecord(result.mirageReadbacks))
  }

  private get paused(): boolean {
    return this.awaitingUser || this.delegations.paused || this.blocked.size > 0
  }

  /** 在本来就要进行的下一次推理中提醒一次，尽量在模型写出最终答复前解决问题。 */
  guide(): string | undefined {
    if (this.paused || !this.mode.enhanced) return
    const hint = this.delegations.needsMerge ? 'merge' : this.openTasks.size >= 2 ? 'plan' : undefined
    if (!hint || this.nudged.has(hint)) return
    this.nudged.add(hint)
    return hint === 'merge'
      ? '多项委派都写过文件。用一份真实输入从头走到最终交付，重点核对模块接口和合并结果。不要让每个执行者重复自测。'
      : '把最容易漏掉的验收点先落到一个具体样例。让它能区分看似正确的初稿和真正符合原始要求的成品。无需为此新增计划或播报。'
  }

  private gaps(): WorkGap[] {
    const gaps = [...this.delegations.gaps(), ...(this.delivery?.gaps() ?? [])]
    if (this.delegations.needsMerge && !gaps.some(gap => gap.key === 'integration')) gaps.push({
      key: 'merge',
      message: '多项委派写入后还没看到合并检查。用一个跨模块样例核对实际交付，已有证据可复用。',
    })
    return gaps
  }

  check(): string | undefined {
    if (this.paused) return
    const tasks = this.mode.persistent || this.completedTask ? this.openTasks.size : 0
    const pending = this.delegations.pending.size || tasks
    const fresh = this.gaps().filter(gap => !this.reviewed.has(gap.key))
    const key = JSON.stringify([tasks && [...this.openTasks].sort(), [...this.delegations.pending].sort()])
    if (this.checks >= maxChecks || (!fresh.length && (!pending || this.checked.has(key)))) {
      if (this.delegations.pending.size || (this.mode.persistent && tasks)) {
        const remaining = [
          tasks && tasks + ' 项进度未确认',
          this.delegations.pending.size && this.delegations.pending.size + ' 个委派未收齐',
        ].filter(Boolean).join('、')
        this.incomplete = {
          subtype: 'error_during_execution',
          terminalReason: 'unfinished_work',
          errors: ['仍有 ' + remaining + '。已停止自动续做，请核对进度后继续。'],
        }
      }
      return
    }
    this.checks++
    this.checked.add(key)
    for (const gap of fresh) this.reviewed.add(gap.key)
    const messages = [...new Set(fresh.map(gap => gap.message))]
    return [
      this.mode.persistent ? '持久模式检查' : this.mode.fusion ? 'Fusion 协作检查' : 'Ultra 验收检查',
      this.delegations.pending.size && '本轮还有 ' + this.delegations.pending.size + ' 个委派未收齐。用 mcp__collaboration__wait_for_delegations 收取并核验结果，不要重复派发。',
      tasks && 'TaskList 仍有 ' + tasks + ' 项未收尾。核对最新要求，继续可执行部分，按事实用 TaskUpdate 标记完成、取消或受阻。',
      ...messages,
      this.mode.fusion && fresh.length && 'Fusion 的实现及返工仍由所选执行者负责。',
      '以用户最新指令为准。已有充分证据就直接说明，禁止执行或没有条件时交代未测范围。遇停止、权限或外部阻塞立即停下，不重复已有副作用。',
    ].filter(Boolean).join('\n')
  }
}

/** 将检查作为一次请求的临时系统上下文，绝不伪造用户消息、重投原始输入或另开后台任务。 */
export function installWorkModeCheck(session: AgentSession, check: WorkModeCheck, stopped: () => boolean): void {
  const { agent } = session
  const previousFinish = agent.finishTurn
  const previousTransform = agent.transformContext
  const previousAfter = agent.afterToolCall
  // Pi 顺序执行内置工具。写成功立刻登记，使同批紧随其后的 read 能检查实际副本。
  agent.afterToolCall = async (context, signal) => {
    const override = await previousAfter?.(context, signal)
    if (!signal?.aborted && !stopped()) {
      check.recordExecuted({
        toolName: context.toolCall.name,
        isError: override?.isError ?? context.isError,
        details: override?.details ?? context.result.details,
        content: override?.content ?? context.result.content,
        mirageReadbacks: asRecord(context.result)?.mirageReadbacks,
      }, context.toolCall.id, context.args)
    }
    return override
  }
  agent.transformContext = async (messages, signal) => {
    const source = await previousTransform?.(messages, signal) ?? messages
    return check.instruction && !signal?.aborted && !stopped()
      ? [...source, { role: 'system', content: check.instruction, timestamp: Date.now() }]
      : source
  }
  agent.finishTurn = async (turn: AgentTurnContext, signal) => {
    const decision = await previousFinish?.(turn, signal)
    if (decision?.action === 'end' || signal?.aborted || stopped()) return decision || undefined
    if (turn.message.stopReason === 'error' || turn.message.stopReason === 'aborted') return decision || undefined
    check.instruction = undefined
    if (decision || agent.hasQueuedMessages()) return decision || undefined
    if (turn.toolResults.length) {
      check.instruction = check.guide()
      return
    }
    if (turn.message.stopReason !== 'stop') return
    check.instruction = check.check()
    return check.instruction ? { action: 'continue' } : undefined
  }
}
