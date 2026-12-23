import * as React from 'react'
import { ArrowDownIcon, CheckCircle2, CircleAlert, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useStickToBottomContext } from 'use-stick-to-bottom'

export interface ContextCompactionProgress {
  status: 'running' | 'success' | 'noop' | 'failed'
  label: string
  detail?: string
  summary?: string
}

export function compactionSignature(progress: ContextCompactionProgress): string {
  return `${progress.status}:${progress.label}:${progress.detail ?? ''}:${progress.summary ?? ''}`
}

export function shouldRestoreCompactionProgress(signature: string, dismissedSignature: string): boolean {
  return signature !== dismissedSignature
}

/**
 * 压缩成功后，如果同一个 stream 已恢复正常工作，保留的终态反馈不能继续覆盖新的任务进度。
 * 手动压缩直接结束时 streaming 会变为 false，因此仍可保留短时成功反馈。
 */
export function shouldClearRetainedCompactionForResumedStream(
  streaming: boolean,
  contextCompaction: ContextCompactionProgress | undefined,
  retainedCompaction: ContextCompactionProgress | undefined,
): boolean {
  return streaming && !contextCompaction && !!retainedCompaction
}

export function CompactionProgressDetails({ progress }: { progress: ContextCompactionProgress }): React.ReactElement {
  const isRunning = progress.status === 'running'
  const isFailed = progress.status === 'failed'

  return (
    <div className="space-y-3 p-1">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
          {isRunning && <Loader2 className="size-4 animate-spin text-blue-500" />}
          {progress.status === 'success' && <CheckCircle2 className="size-4 text-green-500" />}
          {progress.status === 'noop' && <CheckCircle2 className="size-4 text-muted-foreground" />}
          {isFailed && <CircleAlert className="size-4 text-destructive" />}
        </span>
        <div className="min-w-0 space-y-1">
          <div className="text-[13px] font-medium text-foreground">{progress.label}</div>
          {progress.detail && <p className="text-xs text-muted-foreground">{progress.detail}</p>}
        </div>
      </div>
      {progress.summary && !isRunning && (
        <p className="max-h-28 overflow-y-auto rounded-md bg-muted/50 px-2.5 py-2 text-xs leading-5 text-muted-foreground">
          {progress.summary}
        </p>
      )}
    </div>
  )
}

/**
 * 输入框上方居中的「回到最下方」按钮。
 *
 * 本地改版（mk.34）：原先这里还兼作任务进度小条（运行时显示"2/5 · 正在…"，点开看任务清单，
 * 做完 4 秒自动消失）。用户要求把"进程"挪到对话区右上角做成可折叠的悬浮窗，
 * 见 TaskProgressDock.tsx；本组件只保留滚动按钮。压缩提示的类型与展示块仍从这里导出供悬浮窗复用。
 */
export function TaskProgressOverlay(): React.ReactElement | null {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext()
  if (isAtBottom) return null

  return (
    <Button
      aria-label="回到最下方"
      className="absolute bottom-[26px] left-1/2 size-10 -translate-x-1/2 rounded-md border border-border/60 bg-background/85 shadow-sm backdrop-blur-sm transition-[background-color,transform] duration-200 hover:bg-accent/80 active:scale-[0.96]"
      onClick={() => scrollToBottom()}
      type="button"
      variant="ghost"
    >
      <ArrowDownIcon className="size-4" />
    </Button>
  )
}
