/**
 * SessionGoalBanner - 目标模式的目标横幅（本地改版）
 *
 * 只在当前会话处于目标模式且有目标时出现：目标原文、第几轮 / 上限、状态色，
 * 以及手动完成与清除两个出口。轮次到上限时后端会自动转受阻，这里如实显示原因。
 */

import * as React from 'react'
import { useAtomValue } from 'jotai'
import { CheckCircle2, Flag, Target, X } from 'lucide-react'
import { toast } from 'sonner'
import { agentSessionsAtom } from '@/atoms/agent-atoms'
import { cn } from '@/lib/utils'
import type { SessionGoal } from '@proma/shared'

interface SessionGoalBannerProps {
  sessionId: string
  /** 当前会话的对话模式；非 goal 时不显示 */
  chatMode: string
}

const STATUS_STYLE: Record<SessionGoal['status'], string> = {
  active: 'border-primary/25 bg-primary/[0.06]',
  complete: 'border-emerald-500/25 bg-emerald-500/[0.06]',
  blocked: 'border-amber-500/30 bg-amber-500/[0.07]',
}

export function SessionGoalBanner({ sessionId, chatMode }: SessionGoalBannerProps): React.ReactElement | null {
  const sessions = useAtomValue(agentSessionsAtom)
  const goal = sessions.find((session) => session.id === sessionId)?.goal
  const [busy, setBusy] = React.useState(false)

  const act = React.useCallback(async (action: 'complete' | 'clear'): Promise<void> => {
    setBusy(true)
    try {
      await window.electronAPI.updateSessionGoal(sessionId, action)
    } catch (error) {
      console.error('[目标横幅] 操作失败:', error)
      toast.error(action === 'complete' ? '标记完成失败' : '清除目标失败')
    } finally {
      setBusy(false)
    }
  }, [sessionId])

  if (chatMode !== 'goal' || !goal) return null

  const percent = Math.min(100, Math.round((goal.roundsStarted / goal.maxRounds) * 100))

  return (
    <div
      className={cn(
        'mx-3 mt-2 flex items-start gap-3 rounded-xl border px-3 py-2',
        STATUS_STYLE[goal.status],
      )}
    >
      <Target className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px]" title={goal.objective}>{goal.objective}</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {goal.status === 'active' && `第 ${goal.roundsStarted} / ${goal.maxRounds} 轮 · ${percent}%`}
          {goal.status === 'complete' && '已完成'}
          {goal.status === 'blocked' && (goal.blockerReason ?? '已受阻')}
        </p>
      </div>
      {goal.status !== 'complete' && (
        <button
          type="button"
          onClick={() => { void act('complete') }}
          disabled={busy}
          className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
          title="标记为已完成"
          aria-label="标记为已完成"
        >
          <CheckCircle2 className="size-4" />
        </button>
      )}
      <button
        type="button"
        onClick={() => { void act('clear') }}
        disabled={busy}
        className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
        title="清除目标"
        aria-label="清除目标"
      >
        <X className="size-4" />
      </button>
      {goal.status === 'blocked' && <Flag className="mt-0.5 hidden size-3.5 shrink-0 text-amber-500" aria-hidden />}
    </div>
  )
}
