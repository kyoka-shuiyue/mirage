import type { ToolActivity } from '@/atoms/agent-atoms'
import type { AssistantTurn, MessageGroup } from '@proma/session-core'

/** 暂停后的持久化恢复只取最近一次用户输入后的步骤，不能从整段历史捞旧任务。 */
export function latestTaskTurns(groups: MessageGroup[]): AssistantTurn[] {
  let lastUserIndex = -1
  for (let i = 0; i < groups.length; i++) {
    if (groups[i]?.type === 'user') lastUserIndex = i
  }
  if (lastUserIndex < 0) return []
  return groups.slice(lastUserIndex + 1).filter((group): group is AssistantTurn => group.type === 'assistant-turn')
}

/** 可见进度工具名集合（用于聚合判断，与 SDKMessageRenderer 共享语义）。 */
export const TASK_TOOL_NAMES = new Set(['TaskCreate', 'TaskUpdate'])

export type TaskItemStatus = 'pending' | 'in_progress' | 'completed' | 'blocked' | 'cancelled' | 'error' | 'deleted'

/** Claude SDK 与 Pi 兼容任务工具共用的终态集合。 */
export function isTerminalTaskStatus(status: TaskItemStatus): boolean {
  return status === 'completed' || status === 'cancelled' || status === 'error' || status === 'deleted'
}

export interface TaskItem {
  id: string
  subject: string
  status: TaskItemStatus
  activeForm?: string
}

/** 终态还包含取消或失败，不能全部算作已经完成。 */
export function taskDockSummary(items: TaskItem[]): { completed: number; label?: string } {
  const completed = items.filter(item => item.status === 'completed').length
  if (items.some(item => item.status === 'error')) return { completed, label: '清单有失败项' }
  if (items.some(item => item.status === 'blocked')) return { completed, label: '清单有受阻项' }
  if (items.some(item => item.status === 'cancelled')) return { completed, label: '清单有取消项' }
  return { completed }
}

/** 保留先前步骤，同时用同一个 tool_use 的较新结果覆盖未完成快照。 */
export function mergeTaskActivities(previous: ToolActivity[], incoming: ToolActivity[]): ToolActivity[] {
  if (incoming.length === 0) return previous
  const merged = [...previous]
  const indices = new Map(previous.map((activity, index) => [activity.toolUseId, index]))
  let changed = false
  for (const activity of incoming) {
    const index = indices.get(activity.toolUseId)
    if (index === undefined) {
      indices.set(activity.toolUseId, merged.length)
      merged.push(activity)
      changed = true
    } else {
      const old = merged[index]!
      if (old.result !== activity.result || old.done !== activity.done || old.isError !== activity.isError
        || JSON.stringify(old.input) !== JSON.stringify(activity.input)) {
        merged[index] = activity
        changed = true
      }
    }
  }
  return changed ? merged : previous
}

interface TaskOutput {
  task?: {
    id?: unknown
    subject?: unknown
    status?: unknown
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim()
  if (!trimmed) return null

  try {
    const parsed = JSON.parse(trimmed)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

/**
 * SDK tool_result content can be a raw string or an array of text blocks.
 * Keep this extraction narrow so binary/image blocks do not leak into task parsing.
 */
export function extractToolResultText(content: unknown): string | undefined {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return undefined

  const text = content
    .map((block) => {
      if (!isRecord(block)) return ''
      return typeof block.text === 'string' ? block.text : ''
    })
    .join('')

  return text || undefined
}

function parseTaskResult(result: string | undefined): { id: string; subject?: string; status?: unknown } | null {
  if (!result) return null

  const json = parseJsonObject(result) as TaskOutput | null
  const task = json?.task
  if (isRecord(task) && (typeof task.id === 'string' || typeof task.id === 'number')) {
    return {
      id: String(task.id),
      subject: typeof task.subject === 'string' ? task.subject : undefined,
      status: task.status,
    }
  }

  return null
}

function toTaskStatus(value: unknown, fallback: TaskItemStatus = 'pending'): TaskItemStatus {
  if (
    value === 'pending'
    || value === 'in_progress'
    || value === 'completed'
    || value === 'blocked'
    || value === 'cancelled'
    || value === 'error'
    || value === 'deleted'
  ) {
    return value
  }
  return fallback
}

function stringId(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  return undefined
}

function taskIdFromInput(input: Record<string, unknown>): string | undefined {
  return stringId(input.taskId ?? input.task_id ?? input.id)
}

/**
 * 从 ToolActivity[] 中提取并聚合所有任务项的最新状态。
 *
 * 策略：
 * 1. TaskCreate 读取 SDK 0.3 的结构化输出 `{ task: { id, subject } }`
 * 2. TaskUpdate 优先使用同一 ID 的实际工具结果，跨轮恢复名称和状态，不串用其他任务。
 */
export function aggregateTaskItems(
  activities: ToolActivity[],
  streamEnded: boolean,
  historicalTaskSubjects?: Map<string, string>,
): TaskItem[] {
  const taskMap = new Map<string, TaskItem>()

  const taskCreateIdMap = new Map<string, string>()
  const taskCreateSubjectMap = new Map<string, string>()

  for (const activity of activities) {
    if (activity.toolName !== 'TaskCreate') continue

    const parsedResult = parseTaskResult(activity.result)
    const taskId = parsedResult?.id ?? activity.toolUseId
    taskCreateIdMap.set(activity.toolUseId, taskId)

    if (parsedResult?.subject) {
      taskCreateSubjectMap.set(taskId, parsedResult.subject)
    }
  }

  for (const activity of activities) {
    if (activity.toolName === 'TaskCreate') {
      const id = taskCreateIdMap.get(activity.toolUseId) ?? activity.toolUseId
      const subject = typeof activity.input.subject === 'string'
        ? activity.input.subject
        : taskCreateSubjectMap.get(id)
          ?? (typeof activity.input.description === 'string' ? activity.input.description : '未命名任务')

      taskMap.set(id, {
        id,
        subject,
        status: 'pending',
        activeForm: typeof activity.input.activeForm === 'string' ? activity.input.activeForm : undefined,
      })
    } else if (activity.toolName === 'TaskUpdate') {
      const taskId = taskIdFromInput(activity.input)
      if (!taskId) continue

      // 失败的调用不能把尚未完成的步骤标成成功。
      if (activity.isError) continue
      const existing = taskMap.get(taskId)
      const result = parseTaskResult(activity.result)
      const confirmed = result?.id === taskId ? result : undefined
      const inputSubject = typeof activity.input.subject === 'string' ? activity.input.subject : undefined
      taskMap.set(taskId, {
        id: taskId,
        subject: confirmed?.subject ?? inputSubject ?? existing?.subject ?? historicalTaskSubjects?.get(taskId) ?? `任务 #${taskId}`,
        status: toTaskStatus(confirmed?.status ?? activity.input.status, existing?.status ?? 'pending'),
        activeForm: typeof activity.input.activeForm === 'string' ? activity.input.activeForm : existing?.activeForm,
      })
    }
  }

  let items = Array.from(taskMap.values()).filter((t) => t.status !== 'deleted')
  if (streamEnded) {
    items = items.map((t) =>
      t.status === 'in_progress' ? { ...t, status: 'pending' as const } : t
    )
  }
  return items
}
