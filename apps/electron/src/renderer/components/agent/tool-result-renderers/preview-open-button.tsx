/* 工具展开和文件预览是两个独立的操作，避免可点击控件相互嵌套。 */
import * as React from 'react'
import { AgentViewContext } from '@/contexts/workspace-pane'
import { useOpenPreview } from '@/components/diff/preview-opener'
import { cn } from '@/lib/utils'

interface ToolResultHeaderProps {
  canExpand: boolean
  expanded: boolean
  onToggle: () => void
  filePath?: string
  className?: string
  children: React.ReactNode
}

export function ToolResultHeader({ canExpand, expanded, onToggle, filePath, className, children }: ToolResultHeaderProps): React.ReactElement {
  const row = cn('flex min-w-0 items-center gap-2 text-left', className)
  return (
    <div className="flex min-w-0 items-center gap-1">
      {canExpand ? (
        <button
          type="button"
          data-tool-row
          aria-expanded={expanded}
          className={cn(row, 'group/row transition-colors hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40')}
          onClick={onToggle}
        >
          {children}
        </button>
      ) : <div data-tool-row className={row}>{children}</div>}
      {filePath && <PreviewOpenButton filePath={filePath} />}
    </div>
  )
}

function PreviewOpenButton({ filePath }: { filePath: string }): React.ReactElement | null {
  const sessionId = React.useContext(AgentViewContext)?.sessionId
  const openPreview = useOpenPreview()

  if (!sessionId || !filePath) return null

  const handleOpen = () => {
    openPreview(sessionId, { filePath, previewOnly: true, readOnly: true })
  }

  return (
    <button
      type="button"
      className={cn(
        'inline-flex shrink-0 items-center px-1.5 py-px rounded text-[11px] text-muted-foreground/60',
        'hover:text-foreground/70 hover:bg-muted/50',
        'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        'transition-colors duration-150 cursor-pointer',
      )}
      onClick={(e) => {
        e.stopPropagation()
        handleOpen()
      }}
      title="预览文件"
    >
      预览
    </button>
  )
}
