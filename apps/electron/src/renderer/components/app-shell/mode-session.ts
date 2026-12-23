import type { AppMode } from '@/atoms/app-mode'
import type { TabItem } from '@/atoms/tab-atoms'

interface ModeSession {
  id: string
  title: string
  archived?: boolean
  isDraft?: boolean
}

/** 展开/收起共用。优先续接实际打开的内容，不因列表排序切回无关会话。 */
export function resolveModeSession(
  mode: AppMode,
  sessions: readonly ModeSession[],
  currentId: string | null,
  tabs: readonly TabItem[],
  draftIds: ReadonlySet<string>,
): ModeSession | undefined {
  const current = sessions.find(item => item.id === currentId && !item.archived)
  if (current) return current
  for (const tab of tabs) {
    if (tab.type !== mode) continue
    const session = sessions.find(item => item.id === tab.sessionId)
    if (session && !session.archived) return session
  }
  return sessions.find(item => !item.archived && !item.isDraft && !draftIds.has(item.id))
}
