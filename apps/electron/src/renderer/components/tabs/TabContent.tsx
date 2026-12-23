/**
 * TabContent — 标签内容渲染器
 *
 * 根据标签类型渲染参数化的 ChatView 或 AgentView。
 * 直接传递 sessionId/conversationId prop，无需桥接全局 atoms。
 */

import * as React from 'react'
import { useAtomValue } from 'jotai'
import { tabsAtom } from '@/atoms/tab-atoms'
import { ChatView } from '@/components/chat'
import { AgentView } from '@/components/agent'
import { PreviewTabContent } from '@/components/diff/PreviewTabContent'
import { TabErrorBoundary } from './TabErrorBoundary'

export interface TabContentProps {
  tabId: string
}

export function TabContent({ tabId }: TabContentProps): React.ReactElement {
  const tabs = useAtomValue(tabsAtom)
  const tab = tabs.find((t) => t.id === tabId)

  // [FLASH-DEBUG] 监控 tab 查找失败（说明 tabId 指向了不存在的标签）
  React.useEffect(() => {
    if (!tab) {
      console.warn(`[FLASH-DEBUG] TabContent: tab not found for tabId="${tabId}"`, { tabIds: tabs.map(t => t.id) })
    }
  }, [tab, tabId, tabs])

  if (!tab) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
        标签页不存在
      </div>
    )
  }

  return <SessionContent type={tab.type} sessionId={tab.sessionId} />
}

/** 分屏里的会话可以在后台显示，不要求它同时成为全局唯一的活动标签。 */
export const SessionContent = React.memo(function SessionContent({ type, sessionId }: { type: 'agent' | 'chat' | 'preview'; sessionId: string }): React.ReactElement {
  if (type === 'chat') {
    return (
      <TabErrorBoundary key={sessionId} sessionId={sessionId}>
        <ChatView conversationId={sessionId} />
      </TabErrorBoundary>
    )
  }

  if (type === 'preview') {
    return (
      <TabErrorBoundary key={sessionId} sessionId={sessionId}>
        <PreviewTabContent sessionId={sessionId} />
      </TabErrorBoundary>
    )
  }

  return (
    <TabErrorBoundary key={sessionId} sessionId={sessionId}>
      <AgentView sessionId={sessionId} />
    </TabErrorBoundary>
  )
})
