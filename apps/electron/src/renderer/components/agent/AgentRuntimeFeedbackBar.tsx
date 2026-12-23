import * as React from 'react'
import type { AgentInputReceipt } from '@proma/shared'
import type { AgentRuntimeFeedbackState } from '@/lib/agent-runtime-feedback'

const TERMINAL_RECEIPT_RETENTION_MS = 4_000

interface AgentRuntimeFeedbackBarProps {
  feedback?: AgentRuntimeFeedbackState
  isStopping: boolean
}

function latestReceipt(inputs: Record<string, AgentInputReceipt>): AgentInputReceipt | undefined {
  let latest: AgentInputReceipt | undefined
  for (const receipt of Object.values(inputs)) {
    if (!latest || receipt.timestamp >= latest.timestamp) latest = receipt
  }
  return latest
}

function receiptMessage(receipt: AgentInputReceipt): string {
  switch (receipt.status) {
    case 'queued':
      return '已收到补充指令，等待采用'
    case 'consumed':
      return '补充指令已加入本轮上下文'
    case 'handled':
      return '补充指令已由输入处理器处理'
    case 'cancelled':
      return '该补充指令未在本轮采用'
  }
}

function receiptSignature(receipt: AgentInputReceipt): string {
  return `${receipt.messageId}:${receipt.status}:${receipt.timestamp}`
}

function formatElapsedSeconds(seconds: number): string | undefined {
  if (!Number.isFinite(seconds) || seconds < 0) return undefined
  return seconds < 10 ? seconds.toFixed(1) : String(Math.round(seconds))
}

export function AgentRuntimeFeedbackBar({
  feedback,
  isStopping,
}: AgentRuntimeFeedbackBarProps): React.ReactElement | null {
  const [expiredReceiptSignature, setExpiredReceiptSignature] = React.useState<string>()
  const receipt = feedback ? latestReceipt(feedback.inputs) : undefined
  const signature = receipt ? receiptSignature(receipt) : ''
  const isTerminalReceipt = receipt !== undefined && receipt.status !== 'queued'

  React.useEffect(() => {
    if (!receipt || !isTerminalReceipt) return
    const remaining = Math.max(0, TERMINAL_RECEIPT_RETENTION_MS - (Date.now() - receipt.timestamp))
    const timer = window.setTimeout(() => setExpiredReceiptSignature(signature), remaining)
    return () => window.clearTimeout(timer)
  }, [signature, receipt, isTerminalReceipt])

  const visibleReceipt = receipt && !(isTerminalReceipt && expiredReceiptSignature === signature)
    ? receipt
    : undefined
  const tools = feedback ? Object.values(feedback.tools) : []
  const runningTool = tools[tools.length - 1]

  if (isStopping) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex min-w-0 items-center gap-1.5 px-3 py-1 text-[11px] text-muted-foreground"
      >
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
        <span className="truncate">正在停止，等待当前操作结束</span>
      </div>
    )
  }

  if (!runningTool && !visibleReceipt) return null

  const toolLabel = runningTool?.label?.trim() || `正在使用 ${runningTool?.toolName ?? ''}`
  const elapsedSeconds = runningTool?.elapsedSeconds === undefined
    ? undefined
    : formatElapsedSeconds(runningTool.elapsedSeconds)

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-w-0 flex-col gap-0.5 px-3 py-1 text-[11px] text-muted-foreground"
    >
      {runningTool && (
        <span className="flex min-w-0 items-center gap-1.5">
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
          <span className="truncate">{toolLabel}</span>
          {elapsedSeconds !== undefined && (
            <span aria-hidden="true" className="shrink-0 tabular-nums text-muted-foreground/75">
              · {elapsedSeconds} 秒
            </span>
          )}
        </span>
      )}
      {visibleReceipt && (
        <span className="flex min-w-0 items-center gap-1.5">
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current opacity-60" />
          <span className="truncate">{receiptMessage(visibleReceipt)}</span>
        </span>
      )}
    </div>
  )
}
