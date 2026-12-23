import type { AgentSessionMeta } from '@proma/shared'
import type { SessionIndicatorStatus } from '@/atoms/agent-atoms'
import { buildAgentSessionTrees } from '@/lib/collapsed-agent-rail'
import { getAgentSessionTreeIndicatorStatus, getDelegatedChildSessionStatus } from '@/lib/agent-session-list'

export interface ActivitySidebarItem {
  session: AgentSessionMeta
  projectName: string
  status: SessionIndicatorStatus
  unread: boolean
  /** 保留父会话标题，点击时直达触发关注的协作会话。 */
  targetSession?: AgentSessionMeta
}

export interface ActivityGroups {
  priority: ActivitySidebarItem[]
  recent: ActivitySidebarItem[]
}

interface ActivitySidebarItemWithFreshness {
  item: ActivitySidebarItem
  updatedAt: number
}

/** 跨项目汇总活动；不改变原会话或未查看标记。 */
export function buildActivityGroups(
  sessions: readonly AgentSessionMeta[],
  workspaceNames: ReadonlyMap<string, string>,
  indicators: ReadonlyMap<string, SessionIndicatorStatus>,
  unreadIds: ReadonlySet<string>,
): ActivityGroups {
  const visibleSessions = sessions.filter((session) => !session.archived && !session.isDraft)
  const trees = buildAgentSessionTrees(visibleSessions, indicators)
  const items: ActivitySidebarItemWithFreshness[] = trees.map(({ session, childSessions }) => {
    const status = getAgentSessionTreeIndicatorStatus(session, childSessions, indicators)
    const parentOwnsStatus = indicators.get(session.id) === status
      && (status !== 'completed' || unreadIds.has(session.id))
    const targetSession = status !== 'idle' && !parentOwnsStatus
      ? childSessions.find(child => getDelegatedChildSessionStatus(child, indicators) === status
        && (status !== 'completed' || unreadIds.has(child.id)))
      : undefined
    return {
      item: {
        session,
        projectName: session.workspaceId
          ? workspaceNames.get(session.workspaceId) ?? '未绑定项目'
          : '未绑定项目',
        status,
        targetSession,
        unread: unreadIds.has(session.id) || childSessions.some((child) => unreadIds.has(child.id)),
      },
      updatedAt: childSessions.reduce(
        (latest, child) => Math.max(latest, child.updatedAt),
        session.updatedAt,
      ),
    }
  })

  const sortByFreshness = (a: ActivitySidebarItemWithFreshness, b: ActivitySidebarItemWithFreshness): number => (
    b.updatedAt - a.updatedAt || a.item.session.id.localeCompare(b.item.session.id)
  )
  // 前台完成后的上下文整理也会产生 completed；只有尚未查看的完成结果需要关注。
  const needsAttention = (item: ActivitySidebarItem): boolean => item.status === 'blocked'
    || item.status === 'running'
    || (item.status === 'completed' && item.unread)

  return {
    priority: items
      .filter(({ item }) => needsAttention(item))
      .sort(sortByFreshness)
      .map(({ item }) => item),
    recent: items
      .filter(({ item }) => !needsAttention(item))
      .sort(sortByFreshness)
      .map(({ item }) => item),
  }
}
