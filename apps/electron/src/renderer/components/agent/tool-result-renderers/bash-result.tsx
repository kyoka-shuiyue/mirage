/**
 * Bash 工具结果渲染器 — Codex 式命令块
 *
 * 随主题变化的浅色/暗色代码块：顶部是 `$ 命令` 与复制按钮，下方是输出；
 * 失败时错误行标红并在底部注明，长输出交给 CollapsibleResult 折叠。
 */

import * as React from 'react'
import { Check, Copy } from 'lucide-react'
import { cn } from '@/lib/utils'
import { copyTextToClipboard } from '@/lib/clipboard'
import { CollapsibleResult } from './collapsible-result'

interface BashResultRendererProps {
  result: string
  isError: boolean
  input: Record<string, unknown>
}

/** 简单检测 stderr 行（常见模式） */
export function classifyBashOutputLine(line: string): 'stderr' | 'normal' {
  const lower = line.trimStart().toLowerCase()
  if (
    lower.startsWith('error:') ||
    lower.startsWith('error ') ||
    lower.startsWith('fatal:') ||
    lower.startsWith('warning:') ||
    lower.includes('traceback') ||
    lower.includes('exception') ||
    lower.startsWith('stderr:') ||
    /^\(fail\)|^\d+ fail\b|^✗|^×/.test(lower)
  ) {
    return 'stderr'
  }
  return 'normal'
}

function CopyCommandButton({ command }: { command: string }): React.ReactElement {
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(timer)
  }, [copied])
  return (
    <button
      type="button"
      title={copied ? '已复制' : '复制命令'}
      aria-label={copied ? '已复制' : '复制命令'}
      onClick={() => { void copyTextToClipboard(command).then(() => setCopied(true)).catch(() => undefined) }}
      className="shrink-0 rounded p-1 text-muted-foreground/60 opacity-0 transition-[opacity,color,background-color] hover:bg-foreground/[0.06] hover:text-foreground focus-visible:opacity-100 group-hover/cmd:opacity-100"
    >
      {copied ? <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="size-3.5" />}
    </button>
  )
}

export function BashResultRenderer({ result, isError, input }: BashResultRendererProps): React.ReactElement {
  const command = typeof input.command === 'string' ? input.command.trim() : undefined
  const output = result.replace(/\s+$/, '')

  const renderOutput = React.useCallback((text: string): React.ReactNode => (
    <div className="max-h-[360px] overflow-auto px-3 py-2">
      {text ? text.split('\n').map((line, i) => {
        const isErrorLine = classifyBashOutputLine(line) === 'stderr'
        return (
          <div
            key={i}
            className={cn(
              'min-h-[18px] whitespace-pre-wrap break-all',
              isErrorLine ? 'text-red-600 dark:text-red-400' : 'text-foreground/70',
            )}
          >
            {line || '\u200B'}
          </div>
        )
      }) : <div className="text-muted-foreground/60">（无输出）</div>}
    </div>
  ), [])

  return (
    <div className={cn(
      'overflow-hidden rounded-lg border font-mono text-[12px] leading-[18px]',
      'border-border/60 bg-muted/40 dark:bg-black/25',
      isError && 'border-red-500/25',
    )}>
      {command && (
        <div className="group/cmd flex items-start gap-2 border-b border-border/50 px-3 py-1.5">
          <span className="select-none text-muted-foreground/50">$</span>
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-all text-foreground/85">{command}</span>
          <CopyCommandButton command={command} />
        </div>
      )}
      <CollapsibleResult content={output} renderContent={renderOutput} className="[&>button]:mx-3 [&>button]:mb-2 [&>button]:mt-0" />
      {isError && (
        <div className="border-t border-red-500/15 px-3 py-1 font-sans text-[11px] text-red-600/80 dark:text-red-400/80">
          命令执行失败
        </div>
      )}
    </div>
  )
}
