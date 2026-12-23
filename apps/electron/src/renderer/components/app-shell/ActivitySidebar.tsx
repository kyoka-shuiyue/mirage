import * as React from 'react'
import { Bell, Folder, LoaderCircle } from 'lucide-react'
import type { AgentSessionMeta } from '@proma/shared'
import type { SessionIndicatorStatus } from '@/atoms/agent-atoms'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ShortcutKeycaps } from '@/components/shortcuts/ShortcutKeycaps'
import { cn } from '@/lib/utils'
import type { ActivityGroups, ActivitySidebarItem } from '@/lib/activity-sidebar'
import { ActivityReplyPreview } from './ActivityReplyPreview'

interface ActivitySidebarProps {
  groups: ActivityGroups
  activeSessionId: string | null
  onSelect: (session: AgentSessionMeta) => void
}

interface ActivityRowProps {
  item: ActivitySidebarItem
  active: boolean
  onSelect: (session: AgentSessionMeta) => void
}

interface ActivityGroupProps {
  label: string
  items: ActivitySidebarItem[]
  activeSessionId: string | null
  onSelect: (session: AgentSessionMeta) => void
}

function getActivityStatusLabel(status: SessionIndicatorStatus, unread: boolean): string {
  switch (status) {
    case 'running':
      return '正在运行'
    case 'blocked':
      return '需要处理'
    case 'completed':
      return unread ? '已完成，尚未查看' : '已完成'
    case 'idle':
      return '无待处理状态'
  }
}

function ActivityStatusMark({ status, unread }: Pick<ActivitySidebarItem, 'status' | 'unread'>): React.ReactElement | null {
  if (status === 'running') {
    return (
      <LoaderCircle
        className="size-3.5 shrink-0 animate-spin text-blue-500 motion-reduce:animate-none"
      />
    )
  }

  if (status === 'blocked') {
    return <span className="size-2 shrink-0 rounded-full bg-amber-500" />
  }

  if (status === 'completed' && unread) {
    return <span className="size-2 shrink-0 rounded-full bg-pink-500" />
  }

  return null
}

function ActivityRow({ item, active, onSelect }: ActivityRowProps): React.ReactElement {
  const statusLabel = getActivityStatusLabel(item.status, item.unread)
  const accessibleLabel = `${item.session.title}，${item.projectName}，${statusLabel}`

  return (
    <button
      type="button"
      aria-label={accessibleLabel}
      aria-current={active ? 'true' : undefined}
      title={accessibleLabel}
      onClick={() => onSelect(item.targetSession ?? item.session)}
      className={cn(
        'flex w-full min-w-0 items-start gap-2 rounded-lg px-2.5 py-2.5 text-left transition-colors titlebar-no-drag',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active ? 'bg-foreground/[0.07] text-foreground' : 'text-foreground/85 hover:bg-foreground/[0.045] hover:text-foreground',
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="block truncate text-[14px] font-semibold leading-5">
          {item.session.title}
        </span>
        <ActivityReplyPreview session={item.targetSession ?? item.session} />
        <span className="mt-1.5 flex min-w-0 items-center gap-1 text-[12px] leading-4 text-foreground/60">
          <Folder aria-hidden="true" className="size-3 shrink-0" />
          <span className="truncate">{item.projectName}</span>
        </span>
      </span>
      {/* 状态点与标题首行（行高 20px）居中对齐，不随下方多行预览垂直居中。 */}
      <span className="flex h-5 w-4 shrink-0 items-center justify-center" aria-hidden="true">
        <ActivityStatusMark status={item.status} unread={item.unread} />
      </span>
    </button>
  )
}

function ActivityGroup({ label, items, activeSessionId, onSelect }: ActivityGroupProps): React.ReactElement | null {
  if (items.length === 0) return null

  return (
    <section aria-label={label} className="flex min-w-0 flex-col gap-1">
      <h2 className="px-2.5 pb-0.5 text-[13px] font-medium leading-5 text-foreground/55">
        {label}
      </h2>
      {items.map((item) => (
        <ActivityRow
          key={item.session.id}
          item={item}
          active={item.session.id === activeSessionId}
          onSelect={onSelect}
        />
      ))}
    </section>
  )
}

export function ActivitySidebar({ groups, activeSessionId, onSelect }: ActivitySidebarProps): React.ReactElement {
  const hasPriority = groups.priority.length > 0
  const hasRecent = groups.recent.length > 0
  const isEmpty = !hasPriority && !hasRecent

  return (
    <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin titlebar-no-drag px-2 pb-3">
      {isEmpty ? (
        <div className="px-2.5 py-4 text-[13px] text-foreground/50">暂无活动</div>
      ) : (
        <div className="flex min-w-0 flex-col gap-4 py-2">
          {!hasPriority && hasRecent && (
            <div className="px-2.5 text-[12px] leading-4 text-foreground/45">暂无需要关注的会话</div>
          )}
          <ActivityGroup
            label="优先关注"
            items={groups.priority}
            activeSessionId={activeSessionId}
            onSelect={onSelect}
          />
          <ActivityGroup
            label="最近"
            items={groups.recent}
            activeSessionId={activeSessionId}
            onSelect={onSelect}
          />
        </div>
      )}
    </div>
  )
}

export interface ActivityToggleProps {
  active: boolean
  hasAttention: boolean
  onClick: () => void
  compact?: boolean
}

export function ActivityToggle({ active, hasAttention, onClick, compact = false }: ActivityToggleProps): React.ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label="活动视图"
          aria-pressed={active}
          onClick={onClick}
          className={cn(
            'relative inline-flex shrink-0 items-center justify-center rounded-lg titlebar-no-drag transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            'size-[35px]',
            active
              ? 'bg-pink-500/10 text-pink-600 hover:bg-pink-500/15 dark:text-pink-400'
              : 'text-foreground/50 hover:bg-foreground/[0.06] hover:text-foreground/75',
          )}
        >
          <Bell aria-hidden="true" className={cn(compact ? 'size-4' : 'size-[17px]')} />
          {hasAttention && (
            <span aria-hidden="true" className="absolute right-1 top-1 size-1.5 rounded-full bg-pink-500" />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side={compact ? 'right' : 'bottom'}>
        <span className="flex items-center gap-2">
          <span>活动视图</span>
          <ShortcutKeycaps
            shortcutId="toggle-activity-view"
            keycapClassName="h-5 min-w-5 px-1 text-[11px]"
            separatorClassName="text-[10px]"
          />
        </span>
      </TooltipContent>
    </Tooltip>
  )
}
