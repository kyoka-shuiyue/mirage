import type { AgentDelegationRun, AgentSessionMeta, PromaEvent, SDKContentBlock } from '@proma/shared'

type Settled = Extract<PromaEvent, { type: 'delegation_settled' }>

/** 判定终态时同时匹配委派、父会话、这次子消息和这次工具调用。迟到的旧回执不能结束续跑。 */
export function settleDelegatedSession(sessions: AgentSessionMeta[], parentId: string, event: Settled): AgentSessionMeta[] {
  const index = sessions.findIndex(session => session.id === event.childSessionId)
  const child = sessions[index]
  const history = child?.delegationRuns
  const last = history?.at(-1)
  const run = event.run
  if (!child || !history || !last || last.status !== 'running' || run.status === 'running'
    || child.parentSessionId !== parentId || child.sourceDelegationId !== event.delegationId
    || last.userMessageUuid !== run.userMessageUuid || last.toolUseId !== run.toolUseId
    || last.startedAt !== run.startedAt || child.delegationUserMessageUuid !== run.userMessageUuid) return sessions
  const updated = [...sessions]
  updated[index] = {
    ...child, delegationStatus: run.status, delegationRuns: [...history.slice(0, -1), run],
    updatedAt: Math.max(event.updatedAt, child.updatedAt),
  }
  return updated
}

const tools = new Set(['delegate_agents', 'delegate_agent', 'continue_delegation'].map(key => 'mcp__collaboration__' + key))

export function delegationCallIds(blocks: SDKContentBlock[]): string[] {
  const ids: string[] = []
  for (const block of blocks) {
    if (block.type === 'tool_use' && typeof block.id === 'string' && block.id && typeof block.name === 'string' && tools.has(block.name)) {
      ids.push(block.id)
    }
  }
  return ids
}

export interface DelegatedStep {
  childId: string
  title: string
  followUp: boolean
  run: AgentDelegationRun
}

/** 完成数只计成功返回。即使异常项在折叠区，也要解释没有收齐的原因。 */
export function delegationSummary(steps: readonly DelegatedStep[]): string {
  return delegationCounts(steps.map(row => row.run.status)).summary
}

type Outcome = AgentDelegationRun['status'] | 'unknown' | 'blocked'

export function delegationCounts(statuses: readonly Outcome[]) {
  const counts = { running: 0, completed: 0, failed: 0, cancelled: 0, interrupted: 0, unknown: 0, blocked: 0 }
  for (const status of statuses) counts[status]++
  const total = statuses.length
  const description = ['已返回 ' + counts.completed + ' / ' + total]
  if (counts.failed) description.push(counts.failed + ' 项失败')
  if (counts.interrupted) description.push(counts.interrupted + ' 项已中断')
  if (counts.cancelled) description.push(counts.cancelled + ' 项已取消')
  if (counts.blocked) description.push(counts.blocked + ' 项待处理')
  if (counts.unknown) description.push(counts.unknown + ' 项无记录')
  return { completed: counts.completed, total, attention: description.length > 1, summary: description.join(' · ') }
}

export type DelegationWait = '等授权' | '等答复' | '等确认'

/** 只给仍在等待用户的那一轮添加直达入口，不带出同一会话已结束的首派。 */
export function hiddenDelegationRequests(
  hidden: readonly DelegatedStep[], pending: (childId: string) => DelegationWait | undefined,
) {
  return hidden.flatMap(row => {
    const reason = row.run.status === 'running' && pending(row.childId)
    return reason ? [{ childId: row.childId, title: row.title, reason }] : []
  })
}

const knownStates = new Set(['running', 'completed', 'cancelled', 'failed', 'interrupted'])

/** 只按这个父会话内的真实工具 ID 关联，不解析工具返回的自由文本，也不靠同名、创建时间猜测。 */
export function delegationSteps(sessions: readonly AgentSessionMeta[], parentId: string, ids: readonly string[]): DelegatedStep[] {
  if (!parentId || !ids.length) return []
  const calls = new Set(ids)
  const steps: DelegatedStep[] = []
  for (const session of sessions) {
    if (session.parentSessionId !== parentId || !session.sourceDelegationId || session.id === parentId
      || session.archived || !Array.isArray(session.delegationRuns)) continue
    for (const [index, run] of session.delegationRuns.entries()) {
      if (!run || !calls.has(run.toolUseId) || !run.userMessageUuid || !Number.isSafeInteger(run.startedAt)
        || run.startedAt <= 0 || !knownStates.has(run.status)) continue
      if (run.status === 'running' && (run.userMessageUuid !== session.delegationUserMessageUuid || index !== session.delegationRuns.length - 1)) continue
      const title = session.title?.replace(/^协作[：:]\s*/, '').trim() || '子任务'
      steps.push({ childId: session.id, title, run, followUp: !!run.followUp || index > 0 })
    }
  }
  // 同一毫秒启动时用稳定的消息标识排序，不随会话的 updatedAt 抖动。
  return steps.sort((a, b) => a.run.startedAt - b.run.startedAt || a.run.userMessageUuid.localeCompare(b.run.userMessageUuid))
}

export function delegationDuration(run: AgentDelegationRun, now: number): number | undefined {
  const end = run.status === 'running' ? now : run.completedAt
  return end !== undefined && Number.isSafeInteger(end) && end >= run.startedAt ? end - run.startedAt : undefined
}

/** 实际时间在共同横轴上的位置。没有结束时刻的中断不补猜一段用时。 */
export function delegationTimeline(steps: DelegatedStep[], now: number) {
  const first = steps[0]?.run.startedAt ?? now
  const rows = steps.map(({ run, ...rest }) => {
    const duration = delegationDuration(run, now)
    return { ...rest, run, duration, offset: run.startedAt - first }
  })
  const span = rows.reduce((n, row) => row.duration === undefined ? n : Math.max(n, row.offset + row.duration), 0)
  let latest = 0
  let overlap = false
  for (const row of rows) {
    if (row.duration === undefined || row.duration <= 0) continue
    if (row.offset < latest) overlap = true
    latest = Math.max(latest, row.offset + row.duration)
  }
  return { rows, span, overlap }
}

export function shortElapsed(ms: number): string {
  if (ms < 1000) return '<1 秒'
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return seconds + ' 秒'
  const minutes = Math.floor(seconds / 60)
  const digits = (n: number): string => String(n).padStart(2, '0')
  return minutes < 60 ? minutes + ':' + digits(seconds % 60)
    : Math.floor(minutes / 60) + ':' + digits(minutes % 60) + ':' + digits(seconds % 60)
}

/** 只有确属子会话、由系统生成且带有本次首派身份的消息才用任务摘要代替技术信封。 */
export function delegationBrief(session: AgentSessionMeta | undefined, messageId: string | undefined, text: string): string | undefined {
  if (!session?.parentSessionId || !session.sourceDelegationId || !session.delegationGoal || !messageId) return
  const first = session.delegationRuns?.[0]
  if (first?.followUp) return
  const original = first?.userMessageUuid ?? session.delegationUserMessageUuid
  if (messageId !== original) return
  const header = '你是 Mirage 协作子 Agent。你由父 Agent 会话 ' + session.parentSessionId + ' 委派创建，委派 ID 为 ' + session.sourceDelegationId + '。'
  if (!text.startsWith(header) || !text.includes('\n## 子任务\n') || !text.includes('\n## 输出要求\n')) return
  return session.delegationGoal
}
