import * as React from 'react'
import { useAtomValue, useStore } from 'jotai'
import { ArrowUpRight, Check, ChevronDown, CircleAlert, CirclePause, GitBranch, LoaderCircle, X } from 'lucide-react'
import { toast } from 'sonner'
import type { AgentDelegationStatus } from '@proma/shared'
import {
  agentDiffPanelTabAtom, agentSessionsAtom, agentSideDelegationMapAtom, agentSidePanelOpenAtomFamily, agentSidePanelSplitMapAtom,
  allPendingAskUserRequestsAtom, allPendingExitPlanRequestsAtom, allPendingPermissionRequestsAtom,
  getDelegationSidePanelTab, unviewedCompletedDelegatedSessionIdsAtom,
} from '@/atoms/agent-atoms'
import { activeSessionIdAtom } from '@/atoms/tab-atoms'
import { useAgentViewSessionId } from '@/hooks/useAgentViewSessionId'
import { markSessionCompletionViewed } from '@/lib/agent-completion-presence'
import { selectDelegatedSession } from '@/lib/agent-session-list'
import {
  delegationSteps, delegationSummary, delegationTimeline, hiddenDelegationRequests, shortElapsed,
  type DelegatedStep, type DelegationWait,
} from '@/lib/delegation-activity'
import { rememberStopGenerationTarget } from '@/lib/stop-generation-target'
import { cn } from '@/lib/utils'
import './delegation-progress.css'

const VISIBLE_STEPS = 4

const states: Record<AgentDelegationStatus, string> = {
  running: '执行中', completed: '已返回', failed: '失败', cancelled: '已取消', interrupted: '已中断',
}

function DelegationLanes({ parentId, steps }: { parentId: string; steps: DelegatedStep[] }): React.ReactElement {
  const store = useStore()
  const permissions = useAtomValue(allPendingPermissionRequestsAtom)
  const questions = useAtomValue(allPendingAskUserRequestsAtom)
  const plans = useAtomValue(allPendingExitPlanRequestsAtom)
  const destination = useAtomValue(agentSideDelegationMapAtom).get(parentId)
  const tab = useAtomValue(agentDiffPanelTabAtom).get(parentId)
  const visible = useAtomValue(agentSidePanelOpenAtomFamily(parentId)) && tab === getDelegationSidePanelTab()
  const [expanded, setExpanded] = React.useState(false)
  const running = steps.some(step => step.run.status === 'running')
  const [now, setNow] = React.useState(Date.now)
  React.useEffect(() => {
    if (!running) return
    const tick = (): void => { if (!document.hidden) setNow(Date.now()) }
    tick()
    document.addEventListener('visibilitychange', tick)
    const timer = window.setInterval(tick, 1000)
    return () => {
      document.removeEventListener('visibilitychange', tick)
      window.clearInterval(timer)
    }
  }, [running])
  function openChild(childId: string): void {
    const child = store.get(agentSessionsAtom).find(item => item.id === childId)
    if (!child?.sourceDelegationId || child.parentSessionId !== parentId || child.archived) {
      toast.info('这个子会话已不可用')
      return
    }
    if (store.get(agentSidePanelSplitMapAtom).has(parentId)) {
      toast.info('请先退出右栏并排模式，再切换子会话')
      return
    }
    store.set(agentSideDelegationMapAtom, previous => selectDelegatedSession(previous, parentId, childId))
    store.set(agentDiffPanelTabAtom, previous => new Map(previous).set(parentId, getDelegationSidePanelTab()))
    store.set(agentSidePanelOpenAtomFamily(parentId), true)
    store.set(unviewedCompletedDelegatedSessionIdsAtom, previous => markSessionCompletionViewed(previous, childId))
    rememberStopGenerationTarget({ kind: 'agent', sessionId: childId })
  }
  const { rows, span, overlap } = delegationTimeline(steps, now)
  const heading = overlap ? '并行协作' : '协作任务'
  const laneTime = span > 0 && rows.every(row => row.duration !== undefined)
  function blockedBy(childId: string): DelegationWait | undefined {
    if (permissions.get(childId)?.length) return '等授权'
    if (questions.get(childId)?.length) return '等答复'
    if (plans.get(childId)?.length) return '等确认'
    return undefined
  }
  const hidden = rows.slice(VISIBLE_STEPS)
  const requests = hiddenDelegationRequests(hidden, blockedBy)
  const firstRequest = requests[0]
  return (
    <section aria-label={heading} data-delegation-progress="" data-agent-history-selection-excluded="true"
      className="w-full max-w-[38rem] min-w-0 space-y-1 py-2 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-1.5 text-[13px] text-muted-foreground">
        <GitBranch className="size-3.5 shrink-0" aria-hidden />
        <span className="font-medium text-foreground/85">{heading}</span>
        <span role="status" className="tabular-nums">{delegationSummary(steps)}</span>
        {laneTime && steps.length > 1 && (
          <span data-delegation-span="" className="ml-auto tabular-nums" title="从首项启动到最后一项返回，进行中按当前时刻计算">
            协作用时 {shortElapsed(span)}
          </span>
        )}
      </div>
      <div className="space-y-0.5">
        {(expanded ? rows : rows.slice(0, VISIBLE_STEPS)).map(({ childId, title, followUp, run, duration, offset }) => {
          const active = run.status === 'running'
          const blocked = active && blockedBy(childId)
          const status = blocked || states[run.status]
          const cancelled = run.status === 'cancelled' || run.status === 'interrupted'
          const failed = run.status === 'failed'
          const Icon = blocked ? CirclePause : failed ? CircleAlert : cancelled ? X : active ? LoaderCircle : Check
          const current = visible && destination === childId
          const elapsed = duration === undefined ? '—' : shortElapsed(duration)
          const name = (followUp ? '续跑 · ' : '') + title
          return (
            <button key={run.userMessageUuid} type="button" data-delegation-step={run.status}
              aria-label={'在右栏查看' + name + '，' + status + (duration === undefined ? '' : '，' + elapsed)}
              aria-pressed={current} title={name + ' · ' + status} onClick={() => openChild(childId)}
              className={cn(
                'group flex w-full min-w-0 items-center gap-2 rounded-lg px-1.5 py-1.5 text-left hover:bg-foreground/[.055] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-safe:transition-colors',
                current && 'bg-foreground/[.045]',
              )}>
              <Icon aria-hidden className={cn('size-3.5 shrink-0',
                blocked ? 'text-amber-600 dark:text-amber-400' : failed ? 'text-destructive' : cancelled ? 'text-muted-foreground'
                  : active ? 'text-primary motion-safe:animate-spin' : 'text-emerald-600 dark:text-emerald-400')} />
              <span data-delegation-name="" className="min-w-0 flex-1 truncate">{name}</span>
              {laneTime && (
                <span data-delegation-track="" aria-hidden className="relative h-1.5 w-[29%] shrink-0 overflow-hidden rounded-full bg-foreground/[.075]">
                  <span className={cn('absolute inset-y-0 rounded-full motion-safe:transition-[left,width] motion-safe:duration-200',
                    blocked ? 'bg-amber-500/65' : failed ? 'bg-destructive/65' : cancelled ? 'bg-muted-foreground/40'
                      : active ? 'bg-primary/70' : 'bg-emerald-600/65 dark:bg-emerald-400/70')}
                    style={{ left: offset * 100 / span + '%', width: (duration ?? 0) * 100 / span + '%' }} />
                </span>
              )}
              <span data-delegation-state="" className={cn('min-w-[3em] shrink-0 text-[13px] text-right',
                blocked ? 'text-amber-700 dark:text-amber-300' : failed ? 'text-destructive' : 'text-muted-foreground')}>{status}</span>
              <span data-delegation-time="" className={cn('shrink-0 text-right text-[13px] tabular-nums text-muted-foreground',
                span >= 3_600_000 ? 'min-w-[8ch]' : 'min-w-[5ch]')}>{elapsed}</span>
              <ArrowUpRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground/60 group-hover:text-foreground" />
            </button>
          )
        })}
      </div>
      {hidden.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(open => !open)}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronDown aria-hidden className={cn('size-3.5 motion-safe:transition-transform', expanded && 'rotate-180')} />
            {expanded ? '收起' : '展开其余 ' + hidden.length + ' 项'}
            {!expanded && requests.length > 1 && <span>· {requests.length} 项待处理</span>}
          </button>
          {!expanded && firstRequest && (
            <button type="button" data-delegation-request={firstRequest.reason}
              onClick={() => openChild(firstRequest.childId)}
              aria-label={'在右栏查看' + firstRequest.title + '，' + firstRequest.reason}
              className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md px-1.5 py-1 text-amber-700 hover:bg-amber-500/10 focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-300">
              <CirclePause aria-hidden className="size-3.5 shrink-0" />
              <span className="max-w-[14em] truncate">{firstRequest.title}</span>
              <span className="shrink-0">· {firstRequest.reason}</span>
              <ArrowUpRight aria-hidden className="size-3.5 shrink-0" />
            </button>
          )}
        </div>
      )}
    </section>
  )
}

export function DelegationProgress({ callIds }: { callIds: string[] }): React.ReactElement | null {
  const parentId = useAgentViewSessionId(activeSessionIdAtom)
  const sessions = useAtomValue(agentSessionsAtom)
  if (!parentId) return null
  const steps = delegationSteps(sessions, parentId, callIds)
  return steps.length > 0 ? <DelegationLanes parentId={parentId} steps={steps} /> : null
}
