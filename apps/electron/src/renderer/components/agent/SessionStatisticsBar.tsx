import * as React from 'react'
import { useAtomValue } from 'jotai'
import { Gauge } from 'lucide-react'
import type { SDKMessage } from '@proma/shared'
import { agentLiveMessagesAtomFamily } from '@/atoms/agent-atoms'
import { SessionUsagePanel } from './SessionUsagePanel'
import { ContextUsageBadge } from './ContextUsageBadge'
import { summarizeSessionStatistics } from './session-statistics'
import './session-statistics-layout.css'

interface SessionStatisticsBarProps {
  sessionId: string
  messages: SDKMessage[]
  isProcessing: boolean
  onCompact: () => void
  channelId?: string | null
  channelUpdatedAt?: number
}

/** 轻量状态栏独立订阅当前会话，流式消息不会带动输入框重渲染。 */
export function SessionStatisticsBar({ messages, ...props }: SessionStatisticsBarProps): React.ReactElement {
  const live = useAtomValue(agentLiveMessagesAtomFamily(props.sessionId))
  const stats = React.useMemo(() => summarizeSessionStatistics(messages, live), [messages, live])
  const speed = stats.tokensPerSecond
  return (
    <div data-session-statistics style={{ containerType: 'inline-size', containerName: 'session-statistics' }} className="mx-auto flex w-full max-w-[680px] min-w-0 items-center justify-evenly gap-x-3 pt-1 pb-0 empty:pt-0 text-[11px] tabular-nums text-muted-foreground">
      {stats.rounds > 0 || stats.steps > 0 || (speed != null && speed > 0) ? (
        <span data-session-statistics-item="metrics" className="inline-flex min-h-6 shrink-0 flex-nowrap whitespace-nowrap items-center gap-x-2 leading-6" title="轮数是用户输入次数，步骤是主 Agent 的模型响应次数。平均速度按本会话累计输出的 token 数除以模型生成用时计算。">
          <Gauge className="size-3.5 shrink-0 max-[480px]:hidden" />
          {stats.rounds > 0 && <span>{stats.rounds} 轮</span>}
          {stats.steps > 0 && <span>{stats.steps} 步</span>}
          {speed != null && speed > 0 && (
            <span className="session-average-speed whitespace-nowrap">平均 {speed >= 10 ? Math.round(speed) : speed.toFixed(1)} tok/s</span>
          )}
        </span>
      ) : null}
      <SessionUsagePanel sessionId={props.sessionId} variant="status" transcriptUsage={stats.total} />
      <ContextUsageBadge {...props} variant="status" />
    </div>
  )
}
