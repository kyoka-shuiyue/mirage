/**
 * Agent 会话的累计 Token 用量。主会话合计包含委派子会话，并显示各子 Agent 的用量。
 */

import * as React from 'react'
import { atom, useAtomValue } from 'jotai'
import { selectAtom } from 'jotai/utils'
import { Coins, Database } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { agentLiveMessagesAtomFamily, agentRunningSessionIdsAtom, agentSDKMessagesCacheAtom, agentSessionsAtom, agentSessionViewStreamStateAtomFamily } from '@/atoms/agent-atoms'
import { TokenBreakdown } from '../settings/TokenUsageParts'
import { formatShare } from '../settings/token-usage-format'
import { cn } from '@/lib/utils'
import type { SDKMessage, SessionTokenUsageView } from '@proma/shared'
import { cacheHitPercent, summarizeSessionStatistics, tokenTotal } from './session-statistics'

const EMPTY_MESSAGES: SDKMessage[] = []

function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`
  return String(value)
}

interface SessionUsagePanelProps {
  sessionId: string
  /**
   * pill：独立小胶囊（悬浮窗收起态 / 无任务时单独显示）；
   * footer：嵌在悬浮窗卡片底栏的一行。
   */
  variant?: 'pill' | 'footer' | 'status'
  transcriptUsage?: SessionTokenUsageView['total']
}

export function SessionUsagePanel({ sessionId, variant = 'pill', transcriptUsage }: SessionUsagePanelProps): React.ReactElement | null {
  const streamState = useAtomValue(agentSessionViewStreamStateAtomFamily(sessionId))
  const childUsageRevisionAtom = React.useMemo(() => atom(get => {
    const sessions = get(agentSessionsAtom)
    const runningIds = get(agentRunningSessionIdsAtom)
    return JSON.stringify(sessions
      .filter(session => session.parentSessionId === sessionId || session.rootSessionId === sessionId)
      .map(session => JSON.stringify([session.id, session.title, runningIds.has(session.id)]))
      .sort())
  }), [sessionId])
  const childUsageRevision = useAtomValue(childUsageRevisionAtom)
  const cachedMessagesAtom = React.useMemo(() => selectAtom(agentSDKMessagesCacheAtom, cache => cache.get(sessionId) ?? EMPTY_MESSAGES), [sessionId])
  const cachedMessages = useAtomValue(cachedMessagesAtom)
  const liveMessages = useAtomValue(agentLiveMessagesAtomFamily(sessionId))
  const messageUsage = React.useMemo(() => transcriptUsage ?? summarizeSessionStatistics(cachedMessages, liveMessages).total, [transcriptUsage, cachedMessages, liveMessages])
  const [loadedUsage, setLoadedUsage] = React.useState<{ sessionId: string; value: SessionTokenUsageView | null } | null>(null)
  const usage = loadedUsage?.sessionId === sessionId ? loadedUsage.value : null
  const [open, setOpen] = React.useState(false)
  const closeTimer = React.useRef<number | undefined>(undefined)
  const cancelClose = React.useCallback(() => {
    if (closeTimer.current !== undefined) window.clearTimeout(closeTimer.current)
    closeTimer.current = undefined
  }, [])
  const scheduleClose = React.useCallback(() => {
    cancelClose()
    // 鼠标从按钮跨过 portal 间隙进入面板时不应意外关闭。
    closeTimer.current = window.setTimeout(() => setOpen(false), 350)
  }, [cancelClose])
  React.useEffect(() => () => cancelClose(), [cancelClose])

  // 主会话或任一子会话完成后刷新；打开明细时也重新读取落盘用量。
  React.useEffect(() => {
    setOpen(false)
    cancelClose()
  }, [sessionId, cancelClose])

  React.useEffect(() => {
    let cancelled = false
    window.electronAPI.getSessionTokenUsage(sessionId)
      .then((result) => {
        if (!cancelled) setLoadedUsage({ sessionId, value: result })
      })
      .catch((error) => {
        console.error('[用量面板] 读取失败:', error)
      })
    return () => { cancelled = true }
  }, [sessionId, open, streamState.running, childUsageRevision])

  const showLiveOwn = usage && streamState.running && !usage.ownHasSharedHistory
    && tokenTotal(messageUsage) > tokenTotal(usage.ownTotal)
  const own = showLiveOwn || !usage ? messageUsage : usage.ownTotal
  const displayUsage = usage
    ? {
        input: usage.total.input - usage.ownTotal.input + own.input,
        output: usage.total.output - usage.ownTotal.output + own.output,
        cacheRead: usage.total.cacheRead - usage.ownTotal.cacheRead + own.cacheRead,
        cacheWrite: usage.total.cacheWrite - usage.ownTotal.cacheWrite + own.cacheWrite,
      }
    : own
  const total = tokenTotal(displayUsage)
  const hit = cacheHitPercent(displayUsage)
  const hasUsage = total > 0
  const children = usage?.children ?? []

  if (variant === 'status') {
    if (!hasUsage) return null
    const inputTotal = displayUsage.input + displayUsage.cacheRead + displayUsage.cacheWrite
    const showCacheHit = inputTotal > 0 && hit != null
    return (
      <span data-session-statistics-item="usage" data-token-summary className="inline-flex shrink-0 h-6 items-center justify-center gap-1.5 whitespace-nowrap text-[11px] leading-6 tabular-nums">
        <span data-token-total title={children.length ? '总用量（含子 Agent）' : '会话用量'} className="inline-flex items-center gap-1.5"><Database className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{formatTokens(total)} tok</span></span>
        {showCacheHit && <span data-cache-hit-summary className="session-token-cache">缓存命中 {hit}%</span>}
      </span>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="本会话 token 用量（悬停查看明细）"
          aria-expanded={open}
          onClick={(event) => { event.preventDefault(); cancelClose(); setOpen(true) }}
          onPointerEnter={() => { cancelClose(); setOpen(true) }}
          onPointerLeave={scheduleClose}
          onFocus={cancelClose}
          onBlur={scheduleClose}
          className={cn(
            'inline-flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-muted-foreground transition-[background-color,color] hover:text-foreground',
            variant === 'pill'
              ? 'proma-token-usage-trigger h-8 rounded-control bg-transparent px-2.5 hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
              : 'h-6 rounded px-1.5 hover:bg-muted',
            open && 'text-foreground',
          )}
        >
          <Coins className="size-3.5" />
          <span>{hasUsage ? formatTokens(total) : '暂无用量'}</span>
          {variant === 'footer' && <span className="text-muted-foreground/70">token</span>}
        </button>
      </PopoverTrigger>
      {/* 开壁纸时弹出层会跟着整体透明度变淡，数字面板必须实底才看得清 */}
      <PopoverContent
        align="end"
        className="proma-surface-solid z-[100] max-h-[var(--radix-popover-content-available-height)] w-[380px] max-w-[calc(100vw-24px)] overflow-y-auto"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onPointerEnter={cancelClose}
        onPointerLeave={scheduleClose}
      >
        {!hasUsage ? (
          <p className="text-xs text-muted-foreground">当前会话暂无用量数据，运行结束后更新。</p>
        ) : (
          <div className="flex flex-col gap-3">
            <div>
              <p className="text-[11px] text-muted-foreground">总 Token 用量{children.length > 0 ? '（含子 Agent）' : ''}</p>
              <p className="text-2xl font-semibold tracking-tight tabular-nums">{total.toLocaleString()}</p>
              <p className="text-[11px] text-muted-foreground">
                {usage && usage.runs > 0 ? `共 ${usage.runs} 轮运行` : ''}
                {usage?.contextWindow ? `${usage.runs > 0 ? ' · ' : ''}上下文窗口 ${formatTokens(usage.contextWindow)}` : ''}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">缓存命中 {hit == null ? '—' : `${hit}%`}</p>
            </div>

            <div className="border-t pt-3">
              <TokenBreakdown counts={displayUsage} compact />
            </div>

            {children.length > 0 && (
              <section className="border-t pt-3" aria-label="子 Agent 用量排名">
                <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] tabular-nums text-muted-foreground">
                  <span>主 Agent <strong className="font-medium text-foreground">{tokenTotal(own).toLocaleString()}</strong></span>
                  <span>子 Agent 合计 <strong className="font-medium text-foreground">{(total - tokenTotal(own)).toLocaleString()}</strong></span>
                </div>
                <p className="mb-1.5 text-[11px] text-muted-foreground">子 Agent 用量排名</p>
                <ol className="flex flex-col gap-1" data-child-agent-usage-ranking>
                  {children.map((child, index) => (
                    <li key={child.sessionId} className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-2 text-[11px]">
                      <span className="tabular-nums text-muted-foreground" aria-hidden="true">{index + 1}</span>
                      <span className="truncate" title={child.title}>{child.title}</span>
                      <span className="text-right tabular-nums">{child.total.toLocaleString()}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            <div className="border-t pt-3">
              <p className="mb-1.5 text-[11px] text-muted-foreground">按模型排名（运行结束后更新）</p>
              <ol className="flex flex-col gap-1">
                {usage?.byModel.map((model, index) => (
                  <li key={model.modelId} className="flex items-center gap-2 text-[11px]">
                    <span className="w-4 shrink-0 tabular-nums text-muted-foreground">{index + 1}</span>
                    <span className="min-w-0 flex-1 truncate" title={model.modelId}>{model.modelId}</span>
                    <span className="shrink-0 tabular-nums">{formatTokens(model.used ?? 0)}</span>
                    <span className="w-14 shrink-0 text-right tabular-nums text-muted-foreground">
                      {total > 0 ? formatShare((model.used ?? 0) / total) : '—'}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
