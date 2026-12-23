/**
 * ChatHeader - 对话头部
 *
 * 显示对话标题（可点击编辑）+ 置顶按钮 + 并排模式切换按钮。
 */

import * as React from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { ConversationProvider } from '@/contexts/session-context'
import { WorkspacePaneContext } from '@/contexts/workspace-pane'
import { WorkspaceLayoutButton } from '@/components/workspace/WorkspaceLayoutButton'
import { Pencil, Check, X, Pin, Columns2 } from 'lucide-react'
import { conversationsAtom } from '@/atoms/chat-atoms'
import { useConversationParallelMode } from '@/hooks/useConversationSettings'
import type { ConversationMeta } from '@proma/shared'
import { SystemPromptSelector } from './SystemPromptSelector'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

interface ChatHeaderProps {
  conversation: ConversationMeta | null
  embedded?: boolean
}

/** 分屏标题由工作区负责，这里只提供所属对话的操作。 */
export function WorkspaceChatHeader({ conversationId }: { conversationId: string }): React.ReactElement {
  const conversation = useAtomValue(conversationsAtom).find(item => item.id === conversationId) ?? null
  return (
    <ConversationProvider conversationId={conversationId}>
      <ChatHeader conversation={conversation} />
    </ConversationProvider>
  )
}

export function ChatHeader({ conversation, embedded = false }: ChatHeaderProps): React.ReactElement | null {
  const { inWorkspace } = React.useContext(WorkspacePaneContext)
  const compact = inWorkspace && !embedded
  const setConversations = useSetAtom(conversationsAtom)
  const [parallelMode, setParallelMode] = useConversationParallelMode()
  const [editing, setEditing] = React.useState(false)
  const [editTitle, setEditTitle] = React.useState('')
  const inputRef = React.useRef<HTMLInputElement>(null)

  if (!conversation) return null

  /** 进入编辑模式 */
  const startEdit = (): void => {
    setEditTitle(conversation.title)
    setEditing(true)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  /** 保存标题 */
  const saveTitle = async (): Promise<void> => {
    const trimmed = editTitle.trim()
    if (!trimmed || trimmed === conversation.title) {
      setEditing(false)
      return
    }

    try {
      const updated = await window.electronAPI.updateConversationTitle(conversation.id, trimmed)
      setConversations((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      )
    } catch (error) {
      console.error('[ChatHeader] 更新标题失败:', error)
    }
    setEditing(false)
  }

  /** 键盘事件 */
  const handleKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter') {
      e.preventDefault()
      saveTitle()
    } else if (e.key === 'Escape') {
      setEditing(false)
    }
  }

  return (
    <div className={cn('flex items-center', compact ? 'shrink-0' : 'conversation-header relative z-[51] gap-2 px-4 h-[48px]')}>
      {/* 系统控制按钮由窗口顶部的统一标题栏承载。 */}
      {!compact && <div className="absolute inset-0 titlebar-drag-region pointer-events-none" />}
      {!compact && (editing ? (
        <div className="flex items-center gap-1.5 flex-1 min-w-0 titlebar-no-drag">
          <input
            ref={inputRef}
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={saveTitle}
            className="flex-1 bg-transparent text-sm font-medium border-b border-primary/50 outline-none px-0 py-0.5 min-w-0"
            maxLength={100}
          />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={saveTitle}
            className="p-1 text-muted-foreground hover:text-foreground transition-colors"
          >
            <Check className="size-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setEditing(false)}
            className="p-1 text-muted-foreground hover:text-foreground transition-colors"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-1.5 flex-1 min-w-0">
          <span className="conversation-title truncate text-sm font-medium text-foreground">
            {conversation.title}
          </span>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={startEdit}
            className="titlebar-no-drag p-1 text-muted-foreground hover:text-foreground transition-colors"
            aria-label="编辑标题"
          >
            <Pencil className="size-3.5" />
          </button>
        </div>
      ))}

      {/* 右侧按钮组 */}
      <div className="flex items-center gap-0.5 titlebar-no-drag ml-auto">
        <SystemPromptSelector />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={conversation.pinned ? '取消置顶' : '置顶对话'}
              className={cn('h-7 w-7', conversation.pinned && 'bg-accent text-accent-foreground')}
              onClick={async () => {
                const updated = await window.electronAPI.togglePinConversation(conversation.id)
                setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
              }}
            >
              <Pin className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom"><p>{conversation.pinned ? '取消置顶' : '置顶对话'}</p></TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={parallelMode ? '关闭并排模式' : '并排模式'}
              className={cn('h-7 w-7', parallelMode && 'bg-accent text-accent-foreground')}
              onClick={() => setParallelMode(!parallelMode)}
            >
              <Columns2 className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom"><p>{parallelMode ? '关闭并排模式' : '并排模式'}</p></TooltipContent>
        </Tooltip>
        {!inWorkspace && !embedded && <WorkspaceLayoutButton />}
      </div>
    </div>
  )
}
