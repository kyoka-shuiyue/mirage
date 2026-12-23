/**
 * CollapsedWorkspacePopover — 折叠态侧栏的项目快速切换弹层
 *
 * 鼠标悬停在折叠侧栏的 Agent 模式按钮上时弹出，提供：
 * - 当前所有项目列表，点击即切换
 * - 顶部 `+` 按钮支持 inline 新建
 *
 * 不包含重命名/删除/拖拽/高度调整等低频操作。
 * 切换/创建逻辑通过 useProjectActions 与展开态共享，确保行为一致。
 * 单击图标切换模式，悬停或方向右键查看项目。
 */

import * as React from 'react'
import { FolderOpen, FolderInput, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useProjectActions } from '@/hooks/useProjectActions'
import { HOVER_POPOVER_CONTENT_CLASS, useHoverPopover } from '@/hooks/useHoverPopover'
import { LocalProjectBadge } from './LocalProjectBadge'

interface CollapsedWorkspacePopoverProps {
  children: React.ReactNode
}

export function CollapsedWorkspacePopover({
  children,
}: CollapsedWorkspacePopoverProps): React.ReactElement {
  const { workspaces, currentWorkspaceId, selectProject, createProject, createProjectFromFolder } = useProjectActions()

  // 新建状态
  const [creating, setCreating] = React.useState(false)
  const [newName, setNewName] = React.useState('')
  const createInputRef = React.useRef<HTMLInputElement>(null)
  const contentRef = React.useRef<HTMLDivElement>(null)
  const popover = useHoverPopover({ onOpenChange: open => {
    if (!open) setCreating(false)
  } })

  const handleSelect = (workspaceId: string): void => {
    selectProject(workspaceId)
    popover.close()
  }

  const handleStartCreate = (e: React.MouseEvent): void => {
    e.stopPropagation()
    setCreating(true)
    setNewName('')
    requestAnimationFrame(() => {
      createInputRef.current?.focus()
    })
  }

  const handleCreate = async (): Promise<void> => {
    const trimmed = newName.trim()
    if (!trimmed) {
      setCreating(false)
      return
    }
    const workspace = await createProject(trimmed)
    setCreating(false)
    if (workspace) popover.close()
  }

  const handleCreateKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter') {
      if (e.nativeEvent.isComposing) return
      e.preventDefault()
      handleCreate()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setCreating(false)
    }
  }

  return (
    <Popover open={popover.open} onOpenChange={popover.onOpenChange}>
      <PopoverTrigger
        asChild
        {...popover.hoverProps}
        aria-keyshortcuts="ArrowRight"
        onKeyDown={event => {
          if (event.key !== 'ArrowRight') return
          event.preventDefault()
          popover.openByKeyboard()
          const list = contentRef.current
          if (list) (list.querySelector<HTMLButtonElement>('button[aria-current]') ?? list.querySelector('button'))?.focus()
        }}
        onClick={event => {
          // 图标自己的单击已经切换了模式，阻止 Radix 再打开项目列表。
          event.preventDefault()
          popover.close()
        }}
      >
        {children}
      </PopoverTrigger>
      <PopoverContent
        ref={contentRef}
        aria-label="Agent 项目"
        side="right"
        align="start"
        sideOffset={8}
        className={cn('w-56 p-0', HOVER_POPOVER_CONTENT_CLASS)}
        {...popover.contentFocusProps}
        {...popover.hoverProps}
        onMouseLeave={creating ? undefined : popover.hoverProps.onMouseLeave}
      >
        {/* 头部 */}
        <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-border/40">
          <span className="text-[11px] font-medium text-foreground/50 uppercase tracking-wide">
            Agent 模式 · 项目
          </span>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={async () => { if (await createProjectFromFolder()) popover.close() }}
              className="p-1 rounded hover:bg-foreground/[0.06] text-foreground/35 hover:text-foreground/60 transition-colors"
              title="从本地文件夹创建项目"
            >
              <FolderInput size={13} />
            </button>
            <button
              type="button"
              onClick={handleStartCreate}
              className="p-1 rounded hover:bg-foreground/[0.06] text-foreground/35 hover:text-foreground/60 transition-colors"
              title="新建空白项目"
            >
              <Plus size={13} />
            </button>
          </div>
        </div>

        {/* 项目列表 */}
        <div className="flex flex-col p-1 max-h-[320px] overflow-y-auto scrollbar-thin">
          {workspaces.map((ws) => (
            <button
              key={ws.id}
              type="button"
              aria-current={ws.id === currentWorkspaceId ? 'true' : undefined}
              onClick={() => handleSelect(ws.id)}
              className={cn(
                'w-full flex items-center gap-2 px-2 py-[5px] rounded-md text-[13px] transition-colors duration-100 text-left',
                ws.id === currentWorkspaceId
                  ? 'bg-foreground/[0.08] text-foreground shadow-[0_1px_2px_0_rgba(0,0,0,0.05)]'
                  : 'text-foreground/70 hover:bg-foreground/[0.04]',
              )}
            >
              <FolderOpen size={13} className="flex-shrink-0 text-foreground/40" />
              <span className="flex-1 min-w-0 truncate">{ws.name}</span>
              <LocalProjectBadge
                projectRootPath={ws.projectRootPath}
                projectRootStatus={ws.projectRootStatus}
              />
            </button>
          ))}

          {creating && (
            <div className="flex items-center gap-2 px-2 py-[5px]">
              <FolderOpen size={13} className="flex-shrink-0 text-foreground/40" />
              <input
                ref={createInputRef}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={handleCreateKeyDown}
                onBlur={() => setCreating(false)}
                placeholder="项目名称..."
                className="flex-1 min-w-0 bg-transparent text-[13px] text-foreground border-b border-primary/50 outline-none px-0.5"
                maxLength={50}
              />
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
