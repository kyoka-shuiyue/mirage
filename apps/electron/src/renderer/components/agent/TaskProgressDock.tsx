/**
 * TaskProgressDock — 对话区右上角的「进程」悬浮窗（本地改版，mk.34）
 *
 * 取代原来输入框上方居中的任务进度小条：
 * - 内容：Agent 列出的第一步/第二步…（TaskCreate / TaskUpdate 聚合）与上下文压缩提示；
 * - 位置：贴**对话区**右上角（不是窗口右上角），右侧面板打开时随对话区一起让位，不会重叠；
 *   右侧留出滚动小地图（ScrollMinimap）的宽度；
 * - 行为：任务一开始自动展开；做完**不自动消失**，直到用户点「收起」；收起后本轮不再自动弹开，
 *   只更新胶囊上的数字；下一轮运行开始时再自动展开；
 * - token 用量固定在对话标题栏最右侧；任务卡只显示步骤与压缩提示。
 *
 * 数据只用本次运行的活动；liveMessages 在收尾时会被清空，所以这里保留最后一份快照。
 * 切换会话时（key=sessionId）整体重建，不带上一个会话的状态。
 */

import * as React from 'react'
import { CheckCircle2, ChevronUp, CircleAlert, ListTodo, Loader2 } from 'lucide-react'
import type { TabReviewReport } from '@proma/shared'
import { reviewNotice, usableReviewReport } from './TabReviewSummary'
import { cn } from '@/lib/utils'
import type { ToolActivity } from '@/atoms/agent-atoms'
import { ProgressBar, TaskRow } from './TaskProgressCard'
import {
  CompactionProgressDetails,
  compactionSignature,
  shouldClearRetainedCompactionForResumedStream,
  type ContextCompactionProgress,
} from './TaskProgressOverlay'
import { aggregateTaskItems, isTerminalTaskStatus, mergeTaskActivities, taskDockSummary, type TaskItem } from './task-progress'

/** 压缩结束后的反馈保留多久（与旧小条一致） */
const COMPACTION_RETENTION_MS = 4_000

function taskSignature(items: TaskItem[]): string {
  return items
    .map((item) => `${item.id}:${item.status}:${item.subject}:${item.activeForm ?? ''}`)
    .join('|')
}

function getCurrentTask(items: TaskItem[]): TaskItem | undefined {
  return [...items].reverse().find((item) => item.status === 'in_progress')
    ?? [...items].reverse().find((item) => !isTerminalTaskStatus(item.status))
}

interface TaskProgressDockProps {
  /** 仅当前 live turn 的任务工具活动，不传历史 turn。 */
  activities: ToolActivity[]
  streaming: boolean
  reviewReport?: TabReviewReport
  /** 与 Agent 任务并列的系统级短时操作；当前用于上下文压缩。 */
  contextCompaction?: ContextCompactionProgress
}

export function TaskProgressDock({ activities, streaming, contextCompaction, reviewReport }: TaskProgressDockProps): React.ReactElement | null {
  const liveItems = React.useMemo(() => aggregateTaskItems(activities, false), [activities])
  const liveSignature = taskSignature(liveItems)
  const hasLiveTasks = liveItems.length > 0

  // 流式消息会拆段或暂时清空：同一轮合并步骤快照，新一轮才清掉上一轮。
  const [retainedActivities, setRetainedActivities] = React.useState<ToolActivity[]>([])
  const [retainedSignature, setRetainedSignature] = React.useState('')
  const [collapsed, setCollapsed] = React.useState(false)
  const panelRef = React.useRef<HTMLElement>(null)
  const expandButtonRef = React.useRef<HTMLButtonElement>(null)
  React.useLayoutEffect(() => {
    panelRef.current?.toggleAttribute('inert', collapsed)
  })
  const wasStreamingRef = React.useRef(streaming)
  React.useEffect(() => {
    const newRun = streaming && !wasStreamingRef.current
    if (newRun) {
      setCollapsed(false)
      setRetainedActivities(hasLiveTasks ? activities : [])
      setRetainedSignature(hasLiveTasks ? liveSignature : '')
    } else if (hasLiveTasks && liveSignature !== retainedSignature) {
      setRetainedActivities((previous) => mergeTaskActivities(previous, activities))
      setRetainedSignature(liveSignature)
    }
    wasStreamingRef.current = streaming
  }, [activities, streaming, hasLiveTasks, liveSignature, retainedSignature])

  // 压缩提示：运行中直接显示；结束后保留 4 秒；同一 stream 恢复工作后立即让位
  const [retainedCompaction, setRetainedCompaction] = React.useState<ContextCompactionProgress | undefined>()
  const liveCompactionSignature = contextCompaction ? compactionSignature(contextCompaction) : ''
  React.useEffect(() => {
    if (contextCompaction) setRetainedCompaction(contextCompaction)
  }, [contextCompaction, liveCompactionSignature])
  React.useEffect(() => {
    if (!shouldClearRetainedCompactionForResumedStream(streaming, contextCompaction, retainedCompaction)) return
    setRetainedCompaction(undefined)
  }, [streaming, contextCompaction, retainedCompaction])
  const retainedCompactionSignature = retainedCompaction ? compactionSignature(retainedCompaction) : ''
  React.useEffect(() => {
    if (contextCompaction || !retainedCompaction || retainedCompaction.status === 'running') return
    const timer = window.setTimeout(() => setRetainedCompaction(undefined), COMPACTION_RETENTION_MS)
    return () => window.clearTimeout(timer)
  }, [contextCompaction, retainedCompaction, retainedCompactionSignature])

  // 新一轮的第一帧就隔离旧任务；否则渲染当帧也要合并历史，避免步骤闪失。
  const newRunStarting = streaming && !wasStreamingRef.current
  const displayActivities = hasLiveTasks
    ? mergeTaskActivities(newRunStarting ? [] : retainedActivities, activities)
    : (newRunStarting ? [] : retainedActivities)
  const displayItems = React.useMemo(
    () => aggregateTaskItems(displayActivities, !streaming),
    [displayActivities, streaming],
  )
  const displayCompaction = contextCompaction ?? retainedCompaction
  const hasDisplayTasks = displayItems.length > 0

  // 没有任务时，固定在标题栏的用量入口仍独立可见。
  if (!hasDisplayTasks && !displayCompaction) return null

  const { completed: completedCount, label: taskAlert } = taskDockSummary(displayItems)
  const notice = !streaming && hasDisplayTasks ? reviewNotice(usableReviewReport(reviewReport)) : undefined
  const warning = notice ?? taskAlert
  const totalCount = displayItems.length
  const currentTask = getCurrentTask(displayItems)
  const allDone = hasDisplayTasks && completedCount === totalCount
  const isRunning = streaming && (currentTask?.status === 'in_progress' || displayCompaction?.status === 'running')
  const statusIcon = isRunning
    ? <Loader2 className="size-3.5 shrink-0 motion-safe:animate-spin text-blue-500" />
    : warning
      ? <CircleAlert className="size-3.5 shrink-0 text-muted-foreground" />
      : allDone
      ? <CheckCircle2 className="size-3.5 shrink-0 text-green-500" />
      : <ListTodo className="size-3.5 shrink-0 text-muted-foreground" />
  const currentLabel = displayCompaction?.label ?? warning ?? (allDone
    ? '清单已完成'
    : (currentTask?.activeForm ?? currentTask?.subject ?? '任务进度'))

  return (
    <div className="pointer-events-none absolute right-9 top-1 z-20 flex max-w-[min(340px,calc(100%-3.5rem))] flex-col items-end">
        <div hidden={!collapsed} className="pointer-events-auto absolute right-0 top-0">
          <button
            ref={expandButtonRef}
            type="button"
            aria-label="展开任务进度"
            aria-expanded={false}
            onClick={() => {
              setCollapsed(false)
              requestAnimationFrame(() => panelRef.current?.querySelector<HTMLButtonElement>('button')?.focus())
            }}
            className={cn(
              'proma-surface-solid flex h-8 max-w-[240px] items-center gap-1.5 rounded-md border border-border/60 bg-background/90 px-2.5 text-left shadow-sm backdrop-blur-sm',
              'transition-[background-color,transform] duration-200 hover:bg-accent/80 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            )}
          >
            {statusIcon}
            {hasDisplayTasks && (
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                {completedCount}/{totalCount}
              </span>
            )}
            <span className="truncate text-[12px] text-foreground/90">{currentLabel}</span>
          </button>
        </div>
        <section
          ref={panelRef}
          aria-label="任务进度"
          aria-hidden={collapsed}
          data-collapsed={collapsed}
          // 悬浮窗压在消息之上，开壁纸时也保持实底（proma-surface-solid 把本栏透明度归 1），否则字会和壁纸糊在一起
          className="task-progress-panel proma-surface-solid pointer-events-auto flex w-[320px] max-w-full flex-col overflow-hidden rounded-lg border border-border/60 bg-background/95 shadow-md backdrop-blur-sm"
        >
          <header className="flex items-center gap-2 px-3 pb-1.5 pt-2">
            {statusIcon}
            <span className="text-[13px] font-medium text-foreground/90">{hasDisplayTasks ? '任务清单' : '任务进度'}</span>
            {hasDisplayTasks && (
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {completedCount}/{totalCount}
              </span>
            )}
            {warning && <span data-task-notice="" className="min-w-0 truncate text-xs text-muted-foreground">{warning}</span>}
            <button
              type="button"
              aria-label="收起任务进度"
              title="收起"
              onClick={() => {
                setCollapsed(true)
                requestAnimationFrame(() => expandButtonRef.current?.focus())
              }}
              className="ml-auto flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ChevronUp className="size-3.5" />
            </button>
          </header>

          {hasDisplayTasks && (
            <div className="px-3">
              <ProgressBar completed={completedCount} total={totalCount} />
            </div>
          )}

          {displayCompaction && (
            <div className="px-2 pb-1">
              <CompactionProgressDetails progress={displayCompaction} />
            </div>
          )}

          {hasDisplayTasks && (
            <div className="max-h-[45vh] overflow-y-auto px-3 pb-2">
              {displayItems.map((item) => (
                <TaskRow key={item.id} item={item} />
              ))}
            </div>
          )}

        </section>
    </div>
  )
}
