import { relative } from 'node:path'
import type { AgentMessage, AgentTurnContext } from '@earendil-works/pi-agent-core'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { AgentSession } from '@earendil-works/pi-coding-agent'
import type { PermissionResult } from '../agent-permission-service'
import type { AgentRuntimeGuard, RuntimeGuardResultOverride } from '../agent-runtime-guards'
import { DelegationCheck } from './pi-delegation-check'
import { asRecord, DeliveryCheck, type WorkGap, type WorkResult } from './pi-delivery-check'
import { restorePiInput } from './pi-message-adapter'
import { CreativeReview, reviewedText } from './pi-creative-review'

// Pi 允许应用自定义队列消息。这个空标记只唤醒原会话，既不转成用户输入，也不写入 Pi 历史。
declare module '@earendil-works/pi-agent-core' {
  interface CustomAgentMessages {
    mirageOutputRecovery: { role: 'mirageOutputRecovery'; timestamp: number; usage?: never }
  }
}

/** 只有明确的整次推理耗尽、完全无正文和工具调用才可分步恢复。普通空回包、额度或网络错误走原路径。 */
export function emptyReasoningLimit(message: AgentMessage): boolean {
  if (message.role !== 'assistant' || !message.content.every(block =>
    block.type === 'thinking' || (block.type === 'text' && !block.text.trim()))) return false
  if (message.stopReason === 'length') {
    // 有些渠道用正常的 length 表示推理截断。必须有真实输出用量和推理块，
    // 不能把输入窗口溢出、无内容回包或残缺的工具调用当成同一种错误。
    return message.usage.output > 0 && message.content.some(block => block.type === 'thinking' && !!block.thinking.trim())
  }
  return message.stopReason === 'error'
    && /\bempty reply\b[^\n]*\bwhole output spent on reasoning\b/i.test(message.errorMessage ?? '')
}

export function userDeclinedTool(result: PermissionResult): boolean {
  return result.behavior === 'deny' && (result.decisionClassification === 'user_reject' || !!result.interrupt)
}

export interface PiWorkMode {
  persistent: boolean
  fusion: boolean
  collaboration: boolean
  enhanced: boolean
  /** 计划模式、执行者不可用时关闭可选创作续做，保留原有进度和验收。 */
  allowCreative?: boolean
}

const collaborationPrefix = 'mcp__collaboration__'
const standardChecks = 4
export const minReviewRounds = 5
export const maxReviewRounds = 20

/** 仅接受工具参数或选定复核模型的结构化整数。原始对话和文件内容都不能提高轮数。 */
export function validReviewRounds(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= minReviewRounds && value <= maxReviewRounds
}

/** 只在当前请求内记录事实，工具文本、文件名、委派目标均不拼入系统指令。 */
export class WorkModeCheck {
  private readonly openTasks = new Map<string, string>()
  private readonly delegations: DelegationCheck
  private readonly blocked = new Set<string>()
  private readonly checked = new Set<string>()
  private readonly reviewed = new Set<string>()
  private readonly resolved = new Set<string>()
  private extendedAt = 0
  private readonly delivery?: DeliveryCheck
  private creative?: CreativeReview
  private startedAt: number
  private lastClockMinute?: number
  private creativeDisabled = false
  private creativePaused = false
  private lastCreativeHint?: string
  private readonly nudged = new Set<string>()
  private readonly approved = new Map<string, Record<string, unknown>>()
  private completedTask = false
  private awaitingUser = false
  private goalCompleted = false
  private checks = 0
  private creativeOnlyChecks = 0
  private chosenRounds?: number
  private recoveredOutput = false
  private withdrawRecovery?: () => void
  private tabInstruction?: string
  instruction?: string
  incomplete?: RuntimeGuardResultOverride

  constructor(
    private readonly mode: PiWorkMode,
    private readonly cwd = process.cwd(),
    private readonly imageInput = true,
    private readonly closing: AgentRuntimeGuard['closingNotice'] = () => undefined,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.startedAt = this.now()
    if (mode.enhanced) this.delivery = new DeliveryCheck(cwd, imageInput)
    this.delegations = new DelegationCheck(this.delivery, () => this.creative?.noteDelegatedWork())
    this.creative = this.newReview()
  }

  get verifier() { return this.delivery?.verifier }
  get deliveryEvidence() { return this.delivery }

  reviewedGap(key: string): boolean { return this.reviewed.has(key) }

  /** 仅本轮生效。主模型可在规划任务时选择，没指定时由复核模型在首次核实时选择。 */
  get reviewRounds(): number | undefined { return this.chosenRounds }
  get remainingReviews(): number { return Math.max(0, this.checkLimit - this.checks) }
  get reachedChosenLimit(): boolean { return this.chosenRounds !== undefined && this.checks >= this.chosenRounds }

  chooseReviewRounds(value: unknown): void {
    if (!this.acceptsCreativeStage || this.chosenRounds !== undefined || this.paused || !validReviewRounds(value)) return
    this.chosenRounds = value
  }

  get permitsTabContinuation(): boolean {
    return this.mode.persistent && this.mode.enhanced && this.mode.allowCreative !== false
      && !(this.mode.fusion && !this.mode.collaboration)
      && !this.creativeDisabled && !this.creativePaused && !this.paused && !this.closing()
      && !this.atCheckLimit && !this.incomplete && !this.hasUnfinishedAssignments && !this.instruction
  }

  continueFromTab(check: string, gapKeys: string[]): void {
    this.checks++
    for (const key of gapKeys) this.reviewed.add(key)
    this.tabInstruction = this.instruction = [
      'Persistent 自动接续。依据本轮操作回执，只复核原任务里这一项。',
      this.roundNote(),
      check,
      this.mode.fusion && '沿用 Fusion 分工，主模型负责判断和验收，返工交给已选执行者。',
      '以用户最新要求为准。先确认问题确实存在，已满足就结束。不得扩大范围、绕过确认、外发、额外付费或重复产生副作用。遇到授权、选择或阻塞就停下说明。',
    ].filter(Boolean).join('\n')
  }

  /** 取消还没有交给模型的自动复核，不影响其它任务与验收提示。 */
  withdrawTab(): void {
    if (this.tabInstruction && this.instruction === this.tabInstruction) this.instruction = undefined
    this.tabInstruction = undefined
  }

  pauseForUser(): void {
    if (!this.mode.persistent) return
    this.awaitingUser = true
    this.cancelQueuedRecovery()
    this.withdrawTab()
  }

  get reviewingDraft(): boolean { return !!this.creative?.reviewingDraft && !this.mode.fusion }
  get acceptsCreativeStage(): boolean { return this.mode.persistent && !!this.creative }

  private newReview(): CreativeReview | undefined {
    if (this.creativeDisabled || !this.mode.enhanced || this.mode.allowCreative === false || (this.mode.fusion && !this.mode.collaboration)) return
    return new CreativeReview(this.mode.persistent, this.imageInput, this.cwd, this.mode.collaboration && !this.mode.fusion)
  }

  /** 运行中切计划也要撤掉待发送的创作提示。新一次 query 再按当时的权限开启。 */
  disableCreative(): void {
    this.cancelQueuedRecovery()
    this.withdrawTab()
    this.creativeDisabled = true
    this.creative = undefined
    if (this.instruction && this.lastCreativeHint && this.instruction.includes(this.lastCreativeHint)) {
      this.instruction = this.instruction === this.lastCreativeHint ? undefined
        : this.instruction.replace(this.lastCreativeHint, '已切换到计划模式。只读核对，列出未完成项。')
    }
    this.lastCreativeHint = undefined
  }

  account(usage: AgentTurnContext['message']['usage']): void {
    this.creative?.account(usage, this.now() - this.startedAt)
  }

  /** 用户插话可以改变目标、暂停或取消。旧检查不能与新输入竞争。 */
  reset(): void {
    this.lastClockMinute = undefined
    this.startedAt = this.now()
    this.cancelQueuedRecovery()
    this.openTasks.clear()
    this.delegations.reset()
    this.blocked.clear()
    this.checked.clear()
    this.reviewed.clear()
    this.resolved.clear()
    this.extendedAt = 0
    this.nudged.clear()
    this.approved.clear()
    this.delivery?.reset()
    this.creative = this.newReview()
    this.lastCreativeHint = undefined
    this.creativePaused = false
    this.checks = 0
    this.creativeOnlyChecks = 0
    this.chosenRounds = undefined
    this.recoveredOutput = false
    this.completedTask = this.awaitingUser = this.goalCompleted = false
    this.withdrawTab()
    this.instruction = undefined
    this.incomplete = undefined
  }

  /** 由适配器确认 Pi 不会自行恢复、用户未插话、轮次和预算均允许后才排队。 */
  recoverEmptyOutput(session: AgentSession, message: AssistantMessage): boolean {
    if (!this.mode.persistent || !this.creative || this.recoveredOutput || this.paused || this.creativePaused
      || this.atCheckLimit || session.agent.hasQueuedMessages() || !emptyReasoningLimit(message)) return false
    const entry = session.sessionManager.getLeafEntry()
    if (entry?.type !== 'message' || entry.message !== message) return false
    try {
      // 同 Pi 的原生重试，给当前分支追加上下文编辑。原始失败及其用量留在历史中，
      // 重开和压缩时只跳过本条空输出，不裁去此前成功的操作或工具回执。
      session.sessionManager.appendContextEdit(entry.id, null)
    } catch {
      return false
    }
    this.recoveredOutput = true
    this.account(message.usage)
    this.instruction = [
      '上一轮的输出额度全耗在推理中，没有产生可执行内容。保留已完成的工作，核对回执，不重放已有操作。',
      !this.closing()?.lastReply && '这次先完成一个很小的步骤。接下来这一次只处理一个局部，尽量用数百字或一小段能运行的代码，立即交给工具检验。看到结果再想下一步。若无需工具则直接给出答案。',
      this.mode.fusion && '只按 Fusion 原分工推进，主模型不接管执行。',
      '遵守原有权限、时间和费用限制。遇到阻塞即说明，禁止重复收费或对外操作。',
    ].filter(Boolean).join('\n')
    const { agent } = session
    const recoveryHint = this.instruction
    const marker = { role: 'mirageOutputRecovery' as const, timestamp: Date.now() }
    agent.steer(marker)
    this.withdrawRecovery = () => {
      // Pi 可能已消费标记但尚未转换下一次请求。仅清掉这次恢复指令，保留后续新提示。
      if (this.instruction === recoveryHint) this.instruction = undefined
      // 此前队列为空，标记必在首位或已消费。只撤掉我们自己排入的标记。
      if (agent.peekQueuedMessages()[0] !== marker) return
      const mode = agent.steeringMode
      try {
        agent.steeringMode = 'all'
        const [, ...users] = agent.peekQueuedMessages()
        agent.clearSteeringQueue()
        for (const user of users) agent.steer(user)
      } finally {
        agent.steeringMode = mode
      }
    }
    return true
  }

  cancelQueuedRecovery(): void {
    this.withdrawRecovery?.()
    this.withdrawRecovery = undefined
  }

  recordPermission(result: PermissionResult, callId?: string, requested?: Record<string, unknown>): void {
    if (result.behavior === 'deny') {
      this.creativePaused = true
      if (userDeclinedTool(result)) {
        this.creative?.stop()
        this.awaitingUser = true
      }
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
    // 即使只选了 5 轮，也需要跟踪每批剩余的交付物，不能提前丢掉第 2～5 轮。
    const mayExtend = this.mode.persistent && this.checks > this.extendedAt && this.resolved.size < maxReviewRounds
    const before = mayExtend && this.reviewed.size
      ? this.gaps().filter(gap => this.reviewed.has(gap.key)) : []
    const inspection = this.delivery?.record(result, args)
    // 受限工具仍保持拒绝。只有模型自行在允许范围内取得新的制作或页面检查结果，才恢复可选反馈。
    if (!result.isError && (toolName === 'write' || toolName === 'edit' || inspection === 'view')) this.creativePaused = false
    const page = inspection === 'view' ? this.delivery?.lastViewedPage : undefined
    const creativeInspection = inspection === 'view' && this.delivery?.hasPendingPages ? undefined : inspection
    this.creative?.record(result, args, creativeInspection, page)
    if (inspection) {
      this.delegations.inspect(inspection, page ? { file: page, local: relative(this.cwd, page) } : undefined)
      // 确有新证据消除了缺口后，同一通路再发生回归仍值得指出。原样失败不会刷新提醒。
      if (this.reviewed.size) {
        const remaining = new Set(this.gaps().map(gap => gap.key))
        for (const key of this.reviewed) if (!remaining.has(key)) this.reviewed.delete(key)
        // 同一轮解决多项也只续一次。必须是本次检查真正消除了旧缺口，改任务状态、
        // 另开任务、反复改读同一文件或读无关材料都不能持续延长循环。
        const verified = before.find(gap => !remaining.has(gap.key))
        // 页面写入序号用于判定截图是否过期，同一页面的多次保存仍只算一份交付。
        const item = inspection === 'view' ? 'page:' + page
          : typeof inspection === 'object' ? 'file:' + inspection.file : verified?.key
        if (verified && item && !this.resolved.has(item)) {
          this.resolved.add(item)
          this.extendedAt = this.checks
          this.checked.clear()
          // 批量交付已核对一部分，剩余登记项仍值得跟进。不刷新其他失败的提示。
          if (typeof inspection === 'object') {
            for (const key of this.reviewed) if (key.startsWith('file:')) this.reviewed.delete(key)
          }
        }
      }
    }
    if (result.isError) {
      if (toolName === 'AskUserQuestion' || toolName === 'ExitPlanMode') this.awaitingUser = true
      return
    }
    if (toolName === 'EnterPlanMode') this.disableCreative()
    const details = asRecord(result.details)
    if (this.mode.enhanced && (toolName === 'TaskCreate' || toolName === 'TaskUpdate')) {
      const task = asRecord(details?.task)
      if (typeof task?.id !== 'string' || typeof task.status !== 'string') return
      if ((toolName === 'TaskCreate' || task.id === args.taskId)
        && (task.status === 'pending' || task.status === 'in_progress' || task.status === 'completed')) {
        this.chooseReviewRounds(args.reviewRounds)
      }
      const key = 'task-' + task.id
      if (toolName === 'TaskUpdate' && task.id === args.taskId && (
        args.creativeStage === 'selected' || task.status === 'cancelled' || task.status === 'deleted'
      )) this.lastClockMinute = undefined
      if (task.status === 'pending' || task.status === 'in_progress') this.openTasks.set(task.id, task.status)
      else this.openTasks.delete(task.id)
      if (task.status === 'completed') this.completedTask = true
      if (task.status === 'blocked' || task.status === 'error') this.blocked.add(key)
      else this.blocked.delete(key)
    }
    if (toolName === 'proma_goal_update') {
      const goal = asRecord(details?.goal)
      if (goal?.status === 'blocked') this.awaitingUser = true
      if (goal?.status === 'complete') this.goalCompleted = true
    }
    if (!this.mode.collaboration || !toolName.startsWith(collaborationPrefix) || !details) return
    this.delegations.record(toolName.slice(collaborationPrefix.length), details, args, asRecord(result.mirageReadbacks))
  }

  get paused(): boolean {
    return this.goalCompleted || this.blockedOrWaiting
  }
  get waitingForInput(): boolean { return this.awaitingUser }

  private get blockedOrWaiting(): boolean {
    return this.awaitingUser || this.delegations.paused || this.blocked.size > 0
  }

  /** 缺少通用回读或运行记录只供提醒。专用验收可能已覆盖它们，不能据此判定失败。 */
  get hasUnfinishedAssignments(): boolean {
    return this.blockedOrWaiting || this.openTasks.size > 0 || this.delegations.pending.size > 0 || this.delegations.hasFailures
  }

  get hasOutstandingWork(): boolean {
    return this.hasUnfinishedAssignments || !!this.delivery?.hasFailures
  }

  private get atCheckLimit(): boolean { return this.checks >= this.checkLimit }

  private get checkLimit(): number {
    if (!this.mode.persistent) return standardChecks
    // 纯创作比较有实际预览作为依据。保留原有四次交付验收机会，且仍服从模型所选总上限。
    // 再往后只有实测解决了不同的缺口，才能继续使用剩余的轮数。
    const initial = Math.max(minReviewRounds, standardChecks + this.creativeOnlyChecks)
    return Math.min(this.chosenRounds ?? maxReviewRounds, initial + this.resolved.size)
  }

  private roundNote(): string | undefined {
    if (!this.mode.persistent) return
    const limit = this.chosenRounds ? '，本次上限 ' + this.chosenRounds + ' 轮' : ''
    return '这是第 ' + this.checks + ' 轮复核' + limit + '。已满足目标就结束，不为凑轮次重复工作。'
  }

  /** 时限由用户或运行环境给出。只提供当前执行的耗时，不推断截止时间。 */
  private elapsedNote(refreshOnly = false): string | undefined {
    if (!this.mode.persistent) return
    if (refreshOnly && this.lastClockMinute === undefined && !this.creative?.awaitingEditedPreview) return
    const seconds = Math.floor((this.now() - this.startedAt) / 1000)
    if (!Number.isFinite(seconds) || seconds < 0) return
    const minutes = Math.floor(seconds / 60)
    if (refreshOnly && minutes <= (this.lastClockMinute ?? 0)) return
    this.lastClockMinute = minutes
    if (minutes === 0) return
    return '本轮已运行 ' + minutes + ' 分 ' + seconds % 60 + ' 秒。'
  }

  private creativeHint(atStop: boolean): string | undefined {
    if (this.closing() || this.creativePaused || this.delegations.pending.size || this.atCheckLimit || this.delivery?.hasFailures || this.delegations.hasFailures) return
    const hint = this.creative?.next(atStop, this.openTasks.size > 0, this.delivery?.stalePreview)
    if (!hint) return
    const elapsed = this.elapsedNote()
    this.lastCreativeHint = [
      elapsed && elapsed + '若有时限，留出验收和交付时间，略过来不及复验的可选改动。',
      hint,
      this.mode.fusion && 'Fusion 主模型只判断与验收，制作和返工仍交给所选执行者。',
      '只在原任务和授权内行动，服从用户最新要求、时间和费用限制。不得为此重复付费或对外操作。',
    ].filter(Boolean).join('\n')
    return this.lastCreativeHint
  }

  /** 在本来就要进行的下一次推理中提醒一次，尽量在模型写出最终答复前解决问题。 */
  guide(): string | undefined {
    if (this.paused || !this.mode.enhanced || this.closing()) return
    const creative = this.creativeHint(false)
    if (creative) return creative
    const hint = this.delegations.needsMerge ? 'merge' : this.openTasks.size >= 2 ? 'plan' : undefined
    if (!hint || this.nudged.has(hint)) {
      // 只在工具已触发下一次请求时更新时间，不能让时钟成为续做原因。
      if (!this.creative || this.creativePaused || this.delegations.pending.size) return
      const elapsed = this.elapsedNote(true)
      if (elapsed) this.lastCreativeHint = elapsed
      return elapsed
    }
    this.nudged.add(hint)
    return hint === 'merge'
      ? '多项委派都写过文件。用一份真实输入从头走到最终交付，重点核对模块接口和合并结果。不要让每个执行者重复自测。'
      : '开放创作尽早看成品，让效果决定下一步。对错明确的部分用一个具体样例核实关键要求。无需为此新增计划或播报。'
  }

  private gaps(deferDelivery = false): WorkGap[] {
    const gaps = [...this.delegations.gaps(), ...(deferDelivery ? [] : this.delivery?.gaps() ?? [])]
    if (this.delegations.needsMerge && !gaps.some(gap => gap.key === 'integration')) gaps.push({
      key: 'merge',
      message: '多项委派写入后还没看到合并检查。用一个跨模块样例核对实际交付，已有证据可复用。',
    })
    return gaps
  }

  check(deferDelivery = false, deferCreative = false): string | undefined {
    if (this.paused) {
      // 首项已交付、余项正在等确认时暂停续做，但不能把部分交付标成全部完成。
      if (this.delegations.requiredCount) this.incomplete = {
        subtype: 'error_during_execution', terminalReason: 'unfinished_work',
        errors: ['仍有 ' + this.delegations.requiredCount + ' 个委派未收齐。请先处理暂停或待确认事项。'],
      }
      return
    }
    const tasks = this.mode.persistent || this.completedTask ? this.openTasks.size : 0
    const pending = this.delegations.pending.size || tasks
    // 任务和委派始终优先。Persistent 有 Tab 时，成品复核由同一组证据统一决定，避免两套机制重复续做。
    const fresh = this.gaps(deferDelivery && this.mode.persistent && !pending).filter(gap => !this.reviewed.has(gap.key))
    // 深度复核会按同一份可核实的成品择优。避免在它审阅之前再强制发一次“重做一版”。
    const creative = !pending && !deferCreative ? this.creativeHint(true) : undefined
    const key = JSON.stringify([tasks && [...this.openTasks].sort(), [...this.delegations.pending].sort()])
    // 已到留给最终答复的轮次时，不再把这份答复送回模型。未收齐的任务仍按未完成处理。
    if (this.closing()?.lastReply || this.atCheckLimit || (!creative && !fresh.length && (!pending || this.checked.has(key)))) {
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
    // 同一次自动返回模型只计一轮。原有工具回合中的顺带提示不消耗接续轮数。
    if (pending || fresh.length || this.mode.persistent) this.checks++
    if (creative && this.mode.persistent && !pending && !fresh.length) this.creativeOnlyChecks++
    this.checked.add(key)
    for (const gap of fresh) this.reviewed.add(gap.key)
    const messages = [...new Set(fresh.map(gap => gap.message))]
    return [
      this.mode.persistent ? '持久模式检查' : this.mode.fusion ? 'Fusion 协作检查' : 'Ultra 验收检查',
      this.roundNote(),
      this.delegations.pending.size && '本轮还有 ' + this.delegations.pending.size + ' 个委派未收齐。用 mcp__collaboration__wait_for_delegations 收取并核验结果，不要重复派发。',
      tasks && 'TaskList 仍有 ' + tasks + ' 项未收尾。核对最新要求，继续可执行部分，按事实用 TaskUpdate 标记完成、取消或受阻。',
      ...messages,
      creative,
      !creative && this.mode.fusion && fresh.length && 'Fusion 的实现及返工仍由所选执行者负责。',
      creative ? '先处理实际缺口。若原目标已充分达成或有阻塞，可直接说明结果和未测范围。'
        : '以用户最新指令为准。已有充分证据就直接说明，禁止执行或没有条件时交代未测范围。遇停止、权限或外部阻塞立即停下，不重复已有副作用。',
    ].filter(Boolean).join('\n')
  }
}

/** 原稿刚刚完整读回时，这一次校阅只看实物，避免重复带入长篇起草过程。
 * 仅省略本次用户输入后紧邻、无公开文字的单次写入。真实 read 调用及回执逐字保留。
 * 多目标、不同内容、部分读取、其他操作或有状态的协议均使用原上下文。绝不改写会话。
 */
export function freshDraftView(messages: AgentMessage[]): AgentMessage[] {
  const [user, draft, written, request, read] = messages.slice(-5)
  if (user?.role !== 'user' || draft?.role !== 'assistant' || request?.role !== 'assistant'
    || written?.role !== 'toolResult' || read?.role !== 'toolResult'
    || written.isError || read.isError || written.toolName !== 'write' || read.toolName !== 'read'
    || draft.api !== 'openai-completions' || draft.api !== request.api
    || draft.model !== request.model || draft.provider !== request.provider
    || draft.stopReason !== 'toolUse' || request.stopReason !== 'toolUse'
    || draft.usage.output < 2048) return messages
  const [writeCall, ...other] = draft.content.filter(part => part.type !== 'thinking')
  const calls = request.content.filter(part => part.type === 'toolCall')
  const readCall = calls[0]
  if (other.length || writeCall?.type !== 'toolCall' || writeCall.name !== 'write' || writeCall.id !== written.toolCallId
    || calls.length !== 1 || readCall?.name !== 'read' || readCall.id !== read.toolCallId
    || typeof writeCall.arguments.path !== 'string' || writeCall.arguments.path !== readCall.arguments.path
    || readCall.arguments.offset !== undefined || readCall.arguments.limit !== undefined) return messages
  const text = writeCall.arguments.content
  const receipt = written.content[0]
  if (written.details || written.content.length !== 1 || receipt?.type !== 'text'
    || receipt.text !== 'Successfully wrote to ' + writeCall.arguments.path) return messages
  if (typeof text !== 'string' || reviewedText(read.content, read.details) !== text) return messages
  return [...messages.slice(0, -4), request, read]
}

/** 将检查作为一次请求的临时系统上下文，绝不伪造用户消息、重投原始输入或另开后台任务。 */
export function installWorkModeCheck(
  session: AgentSession, check: WorkModeCheck, stopped: () => boolean,
  deferDelivery = false, sharedReview?: () => boolean,
): void {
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
    if (!check.instruction || signal?.aborted || stopped()) return source
    const context = check.reviewingDraft ? freshDraftView(source) : source
    return [...context, { role: 'system', content: check.instruction, timestamp: Date.now() }]
  }
  agent.finishTurn = async (turn: AgentTurnContext, signal) => {
    const decision = await previousFinish?.(turn, signal)
    if (decision?.action === 'end' || signal?.aborted || stopped()) return decision || undefined
    if (turn.message.stopReason === 'error' || turn.message.stopReason === 'aborted') return decision || undefined
    check.instruction = undefined
    // Pi 对 length 会先消费队列再发请求。仅推理耗尽须先在 agent_end 结算一次，
    // 尚有额度时让会话按原顺序消费用户输入，避免提前用到下一轮或混用 UUID。
    if (check.acceptsCreativeStage && emptyReasoningLimit(turn.message)) return { action: 'end' }
    if (decision || agent.hasQueuedMessages()) return decision || undefined
    check.account(turn.message.usage)
    if (turn.toolResults.length) {
      check.instruction = check.guide()
      return
    }
    if (turn.message.stopReason !== 'stop') return
    check.instruction = check.check(deferDelivery, sharedReview?.())
    return check.instruction ? { action: 'continue' } : undefined
  }
}
