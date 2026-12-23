import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { atom, createStore, Provider, useAtomValue } from 'jotai'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentSessionMeta, ConversationMeta } from '@proma/shared'
import { AgentViewContext, WorkspacePaneContext } from './workspace-pane'
import { AgentHeader } from '@/components/agent/AgentHeader'
import { WorkspaceChatHeader } from '@/components/chat/ChatHeader'
import { TooltipProvider } from '@/components/ui/tooltip'
import { agentSessionDraftsAtom, agentSessionDraftHtmlAtom, agentSessionsAtom, agentSidePanelOpenAtomFamily, currentAgentSessionIdAtom } from '@/atoms/agent-atoms'
import { conversationsAtom, conversationParallelModeAtom } from '@/atoms/chat-atoms'
import { appendBrowserFeedbackDraftAtom } from '@/components/browser/browser-feedback-draft'
import { flushPendingDraftSync, registerPendingDraftSync } from '@/lib/agent-draft-sync'
import { useAgentViewSessionId } from '@/hooks/useAgentViewSessionId'
import { conversationAttachments, watchHiddenAttachments } from '@/components/chat/useConversationAttachments'
import { workspaceLayoutAtom } from '@/atoms/workspace-layout'
import { closeWorkspacePane, focusWorkspace, type WorkspaceLayout } from '@/lib/workspace-layout'

describe('分栏会话归属', () => {
  test('Given 两份普通聊天附件 When 切换与关闭同栏标签 Then 仅释放已关闭的附件', () => {
    const store = createStore()
    const a = conversationAttachments('a')
    const b = conversationAttachments('b')
    const file = { id: 'attachment-a', mediaType: 'text/plain', localPath: '', filename: '甲.txt', size: 4 }
    store.set(a, [file])
    store.set(b, [{ ...file, id: 'attachment-b', filename: '乙.txt' }])
    const layout: WorkspaceLayout = {
      focus: 'main',
      root: { kind: 'pane', id: 'main', active: 1, tabs: [{ type: 'chat', sessionId: 'a' }, { type: 'chat', sessionId: 'b' }] },
    }
    store.set(workspaceLayoutAtom, layout)
    watchHiddenAttachments(store, 'a')
    store.set(workspaceLayoutAtom, focusWorkspace(layout, 'main', 0))
    expect(store.get(conversationAttachments('a'))).toEqual([file])
    store.set(workspaceLayoutAtom, layout)
    watchHiddenAttachments(store, 'a')
    store.set(workspaceLayoutAtom, closeWorkspacePane(layout, 'main', 0))
    expect(store.get(a)).toHaveLength(0)
    expect(store.get(b).map(item => item.filename)).toEqual(['乙.txt'])
  })

  test('Given 全局焦点在甲 When 分栏渲染乙的标题栏 Then 使用乙的右栏状态且不重复布局和标题', () => {
    const store = createStore()
    store.set(currentAgentSessionIdAtom, 'a')
    store.set(agentSessionsAtom, [{ id: 'b', title: '乙的标题' } as AgentSessionMeta])
    store.set(agentSidePanelOpenAtomFamily('a'), true)
    store.set(agentSidePanelOpenAtomFamily('b'), false)
    const markup = renderToStaticMarkup(
      <Provider store={store}>
        <WorkspacePaneContext.Provider value={{ active: false, inWorkspace: true }}>
          <AgentHeader sessionId="b" />
        </WorkspacePaneContext.Provider>
      </Provider>,
    )
    expect(markup).toContain('展开右侧工作区')
    expect(markup).not.toContain('乙的标题')
    expect(markup).not.toContain('aria-label="布局"')
  })

  test('Given 两个普通聊天 When 分栏标题和正文分开挂载 Then 并排状态和置顶按钮来自各自会话', () => {
    const store = createStore()
    store.set(conversationsAtom, [
      { id: 'a', title: '甲的标题', pinned: true },
      { id: 'b', title: '乙的标题', pinned: false },
    ] as ConversationMeta[])
    store.set(conversationParallelModeAtom, new Map([['b', true]]))
    const render = (id: string) => renderToStaticMarkup(
      <Provider store={store}>
        <WorkspacePaneContext.Provider value={{ active: id === 'a', inWorkspace: true }}>
          <TooltipProvider><WorkspaceChatHeader conversationId={id} /></TooltipProvider>
        </WorkspacePaneContext.Provider>
      </Provider>,
    )
    expect(render('a')).toContain('aria-label="取消置顶"')
    expect(render('a')).toContain('aria-label="并排模式"')
    expect(render('b')).toContain('aria-label="置顶对话"')
    expect(render('b')).toContain('aria-label="关闭并排模式"')
    expect(render('b')).not.toContain('乙的标题')
  })

  test('Given 切换焦点 When 查询工具结果归属与模型菜单 Then 新焦点不会改变已挂载会话', () => {
    const store = createStore()
    const a = { sessionId: 'a', modelSelectorOpen: atom(false) }
    const b = { sessionId: 'b', modelSelectorOpen: atom(false) }
    store.set(currentAgentSessionIdAtom, 'a')
    store.set(b.modelSelectorOpen, true)
    function Panel(): React.ReactElement {
      const pane = React.useContext(AgentViewContext)!
      const sessionId = useAgentViewSessionId(currentAgentSessionIdAtom)
      return <span>{sessionId}-{useAtomValue(pane.modelSelectorOpen) ? '开' : '关'}</span>
    }
    const render = () => renderToStaticMarkup(<Provider store={store}>
      <AgentViewContext.Provider value={a}><Panel /></AgentViewContext.Provider>
      <AgentViewContext.Provider value={b}><Panel /></AgentViewContext.Provider>
    </Provider>)
    expect(render()).toBe('<span>a-关</span><span>b-开</span>')
    store.set(currentAgentSessionIdAtom, 'b')
    expect(render()).toBe('<span>a-关</span><span>b-开</span>')
  })
})

describe('批注追加前的草稿同步', () => {
  test('Given 两个编辑器尚未防抖保存 When 追加网页反馈 Then 只提交目标会话并保留最新富文本', () => {
    const store = createStore()
    const sync = (id: string) => registerPendingDraftSync(id, () => {
      store.set(agentSessionDraftsAtom, prev => new Map(prev).set(id, id + '最新输入'))
      store.set(agentSessionDraftHtmlAtom, prev => new Map(prev).set(id, '<p><strong>' + id + '最新输入</strong></p>'))
    })
    const cleanup = [sync('a'), sync('b')]
    try {
      flushPendingDraftSync('b')
      store.set(appendBrowserFeedbackDraftAtom, {
        sessionId: 'b', element: { page: '页面', selector: 'button', label: '保存' }, text: '稍微调大',
      })
      expect(store.get(agentSessionDraftsAtom).get('b')).toStartWith('b最新输入\n\n网页反馈')
      expect(store.get(agentSessionDraftHtmlAtom).get('b')).toStartWith('<p><strong>b最新输入</strong></p>')
      expect(store.get(agentSessionDraftsAtom).has('a')).toBe(false)
    } finally { cleanup.forEach(dispose => dispose()) }
  })

  test('Given 分栏重排期间旧实例晚卸载 When 再次同步 Then 保留新回调，最终卸载后不再触发', () => {
    const calls: string[] = []
    const old = registerPendingDraftSync('moving', () => calls.push('旧'))
    const current = registerPendingDraftSync('moving', () => calls.push('新'))
    old()
    flushPendingDraftSync('moving')
    current()
    flushPendingDraftSync('moving')
    expect(calls).toEqual(['新'])
  })
})
