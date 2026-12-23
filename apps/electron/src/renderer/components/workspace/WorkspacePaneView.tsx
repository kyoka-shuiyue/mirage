import * as React from 'react'
import { useAtomValue, useStore } from 'jotai'
import { Bot, FolderOpen, Globe, ListChecks, Maximize2, MessageSquare, Minimize2, PanelRightOpen, Plus, SquareTerminal, X } from 'lucide-react'
import { useWorkspaceBrowser } from '@/hooks/useWorkspaceBrowser'
import {
  agentDiffPanelTabAtom, agentSessionsAtom, agentSidePanelOpenAtomFamily, agentTerminalTabsAtom,
  getBrowserSidePanelTab, getTerminalSidePanelTab,
} from '@/atoms/agent-atoms'
import { conversationsAtom } from '@/atoms/chat-atoms'
import { browserStateMapAtom } from '@/atoms/browser-atoms'
import { currentWorkspaceAtom } from '@/atoms/workspace-layout'
import { AgentHeader } from '@/components/agent/AgentHeader'
import { WorkspaceChatHeader } from '@/components/chat/ChatHeader'
import { BrowserPanel } from '@/components/browser/BrowserPanel'
import { BrowserElementPickButton } from '@/components/browser/BrowserElementFeedback'
import { useBrowserElementFeedback } from '@/components/browser/useBrowserElementFeedback'
import { SessionContent } from '@/components/tabs/TabContent'
import { TabErrorBoundary } from '@/components/tabs/TabErrorBoundary'
import { WorkspacePaneContext } from '@/contexts/workspace-pane'
import { useWorkspaceActions } from '@/hooks/useWorkspaceActions'
import { beginWorkspaceDrag, endWorkspaceDrag } from '@/lib/workspace-drag'
import { currentItem, focusWorkspace, returnWorkspaceResource, workspaceKey, type WorkspaceContent, type WorkspacePane } from '@/lib/workspace-layout'
import type { WorkspaceRect } from '@/lib/workspace-geometry'
import { WorkspaceLayoutButton } from './WorkspaceLayoutButton'
import { WorkspaceContentPicker } from './WorkspaceContentPicker'
import { WorkspaceTool } from './WorkspaceTools'

const icons = { agent: Bot, chat: MessageSquare, browser: Globe, terminal: SquareTerminal, steps: ListChecks, files: FolderOpen }

interface PaneProps {
  target: WorkspacePane
  rect: WorkspaceRect
  active: boolean
  inWorkspace: boolean
  zoom: boolean
  hidden: boolean
  showLayout: boolean
}

export const WorkspacePaneView = React.memo(function WorkspacePaneView({
  target, rect, active, inWorkspace, zoom, hidden, showLayout,
}: PaneProps): React.ReactElement {
  const actions = useWorkspaceActions()
  const showBrowser = useWorkspaceBrowser()
  const store = useStore()
  const item = currentItem(target)
  const sessionId = item?.sessionId ?? ''
  const browserId = item?.type === 'browser' ? item.tabId : null
  const browsers = useAtomValue(browserStateMapAtom)
  const browserState = browsers.get(sessionId)
  const page = browserState?.tabs.find((tab) => tab.tabId === browserId)
  const feedback = useBrowserElementFeedback(sessionId, browserId)
  const canPick = !!page && !page.loading && !!page.visible && /^https?:\/\//i.test(page.url)
  const agents = useAtomValue(agentSessionsAtom)
  const chats = useAtomValue(conversationsAtom)
  const terminals = useAtomValue(agentTerminalTabsAtom)
  const context = React.useMemo(() => ({ active, inWorkspace }), [active, inWorkspace])
  const tabList = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    if (hidden || !inWorkspace) return
    const list = tabList.current
    const selected = list?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!list || !selected) return
    const box = list.getBoundingClientRect()
    const tab = selected.getBoundingClientRect()
    // 只移动本栏标签条，避免 scrollIntoView 连带滚动整个工作区。
    if (tab.left < box.left) list.scrollLeft += tab.left - box.left
    else if (tab.right > box.right) list.scrollLeft += tab.right - box.right
  }, [target.active, item, inWorkspace, hidden, rect.width, showLayout])
  const name = (tab: WorkspaceContent): string => {
    switch (tab.type) {
      case 'agent': return agents.find((agent) => agent.id === tab.sessionId)?.title || '新对话'
      case 'chat': return chats.find((chat) => chat.id === tab.sessionId)?.title || '新对话'
      case 'browser': return browsers.get(tab.sessionId)?.tabs.find((entry) => entry.tabId === tab.tabId)?.title || '新建标签页'
      case 'terminal': return terminals.get(tab.sessionId)?.find((entry) => entry.terminalId === tab.tabId)?.title || '终端'
      case 'files': return '项目文件'
      case 'steps': return '执行过程'
    }
  }
  const returnToRight = () => {
    if (item?.type !== 'browser' && item?.type !== 'terminal') return
    const tab = item.type === 'browser' ? getBrowserSidePanelTab(item.tabId) : getTerminalSidePanelTab(item.tabId)
    const layout = store.get(currentWorkspaceAtom)
    if (!layout) return
    actions.commit(returnWorkspaceResource(layout, target.id))
    store.set(agentDiffPanelTabAtom, (prev) => new Map(prev).set(sessionId, tab))
    store.set(agentSidePanelOpenAtomFamily(sessionId), true)
  }
  const toggleZoom = () => {
    const layout = store.get(currentWorkspaceAtom)
    if (layout) actions.commit({ ...focusWorkspace(layout, target.id), zoom: zoom ? undefined : target.id }, false)
  }
  const focus = () => { if (!active) actions.focus(target.id) }
  return (
    <WorkspacePaneContext.Provider value={context}>
      <section
        className="mirage-workspace-pane titlebar-no-drag"
        style={inWorkspace ? { ...rect, display: hidden ? 'none' : undefined } : { inset: 0 }}
        data-workspace-pane={target.id} data-focused={active} data-split={inWorkspace}
        data-workspace-content={item?.type ?? 'empty'} aria-label={item ? name(item) : '空位'}
        onPointerDownCapture={focus}
        onFocusCapture={focus}
      >
        {inWorkspace && (
          <div className="mirage-pane-cap" data-workspace-cap="">
            <div ref={tabList} className="mirage-pane-tabs scrollbar-none" role="tablist" aria-label="此栏内容">
              {target.tabs.map((tab, index) => {
                const Icon = icons[tab.type]
                const title = name(tab)
                const selected = index === target.active
                return (
                  <button
                    key={workspaceKey(tab)} type="button" draggable role="tab"
                    title={title} aria-selected={selected} aria-label={title}
                    className="mirage-pane-tab"
                    onDragStart={(event) => beginWorkspaceDrag(event.dataTransfer, tab, title)}
                    onDragEnd={endWorkspaceDrag}
                    onClick={() => actions.focus(target.id, index)}
                    onDoubleClick={toggleZoom}
                    onAuxClick={(event) => { if (event.button === 1) actions.close(target.id, index) }}
                    onKeyDown={(event) => {
                      if (event.key === 'Delete') { actions.close(target.id, index); return }
                      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                      event.preventDefault()
                      const next = (index + (event.key === 'ArrowLeft' ? -1 : 1) + target.tabs.length) % target.tabs.length
                      actions.focus(target.id, next)
                      event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
                    }}
                  >
                    <Icon size={14} className="shrink-0" />
                    <span className="truncate">{title}</span>
                  </button>
                )
              })}
              {!item && <span className="ml-1 text-xs text-muted-foreground">空位</span>}
            </div>
            <div className="mirage-pane-actions">
              {item?.type === 'agent' && <AgentHeader sessionId={sessionId} />}
              {item?.type === 'chat' && <WorkspaceChatHeader conversationId={sessionId} />}
              {item?.type === 'browser' && (
                <>
                  <BrowserElementPickButton picking={feedback.feedback?.type === 'picking'} disabled={!canPick} onClick={feedback.toggle} />
                  <button className="mirage-pane-action" title="新建网页标签" aria-label="新建网页标签" onClick={() => showBrowser(sessionId, target.id, true)}><Plus size={15} /></button>
                </>
              )}
              {(item?.type === 'browser' || item?.type === 'terminal') && (
                <button className="mirage-pane-action" title="放回右栏" aria-label="放回右栏" onClick={returnToRight}><PanelRightOpen size={14} /></button>
              )}
              {item && <WorkspaceContentPicker target={target} />}
              {showLayout && <WorkspaceLayoutButton />}
              {item && (
                <button className="mirage-pane-action" title={zoom ? '恢复排列' : '放大这一栏'} aria-label={zoom ? '恢复排列' : '放大这一栏'} onClick={toggleZoom}>
                  {zoom ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>
              )}
              <button className="mirage-pane-action" title="收起当前内容" aria-label="收起当前内容" onClick={() => actions.close(target.id)}><X size={15} /></button>
            </div>
          </div>
        )}
        <div className="mirage-pane-body">
          {!item ? (
            <div className="flex h-full flex-col items-center justify-center gap-2">
              <WorkspaceContentPicker target={target} />
              <span className="text-xs text-muted-foreground">也可以从左栏拖入对话</span>
            </div>
          ) : item.type === 'agent' || item.type === 'chat' ? (
            <SessionContent type={item.type} sessionId={sessionId} />
          ) : (
            <TabErrorBoundary key={workspaceKey(item)} sessionId={sessionId}>
              {item.type === 'browser' ? (
                <BrowserPanel sessionId={sessionId} tabId={item.tabId} state={browserState ?? null} feedback={feedback} />
              ) : <WorkspaceTool item={item} />}
            </TabErrorBoundary>
          )}
        </div>
      </section>
    </WorkspacePaneContext.Provider>
  )
})
