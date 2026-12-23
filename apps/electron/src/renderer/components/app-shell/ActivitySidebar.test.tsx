import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'bun:test'
import { createStore, Provider } from 'jotai'
import type { AgentSessionMeta, SDKAssistantMessage } from '@proma/shared'
import { liveMessagesMapAtom } from '@/atoms/agent-atoms'
import type { ActivityGroups, ActivitySidebarItem } from '@/lib/activity-sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ActivitySidebar, ActivityToggle } from './ActivitySidebar'

function makeSession(id: string, title: string): AgentSessionMeta {
  return { id, title, createdAt: 1, updatedAt: 2 }
}

function makeReply(text: string): SDKAssistantMessage {
  return { type: 'assistant', uuid: text, parent_tool_use_id: null, message: { content: [{ type: 'text', text }] } }
}

function makeGroups(): ActivityGroups {
  return {
    priority: [
      {
        session: makeSession('blocked-session', 'Needs a decision'),
        projectName: 'Amber workspace',
        status: 'blocked',
        unread: false,
      },
      {
        session: makeSession('completed-session', 'Finished while away'),
        projectName: 'Pink workspace',
        status: 'completed',
        unread: true,
      },
      {
        session: makeSession('running-session', 'Currently running'),
        projectName: 'Blue workspace',
        status: 'running',
        unread: false,
      },
    ],
    recent: [
      {
        session: makeSession('recent-session', 'A recent conversation'),
        projectName: 'Recent workspace',
        status: 'idle',
        unread: false,
      },
    ],
  }
}

describe('ActivitySidebar', () => {
  test('空分组渲染时显示中性的空状态', () => {
    const markup = renderToStaticMarkup(
      <ActivitySidebar groups={{ priority: [], recent: [] }} activeSessionId={null} onSelect={() => undefined} />,
    )

    expect(markup).toContain('暂无活动')
    expect(markup).not.toContain('全部完成')
  })

  test('只有最近会话时显示关注空提示和最近列表', () => {
    const groups = makeGroups()
    const markup = renderToStaticMarkup(
      <ActivitySidebar groups={{ priority: [], recent: groups.recent }} activeSessionId={null} onSelect={() => undefined} />,
    )

    expect(markup).toContain('暂无需要关注的会话')
    expect(markup).toContain('最近')
    expect(markup).toContain('A recent conversation')
  })

  test('存在优先关注和最近会话时显示分组、状态标记与选中态', () => {
    const markup = renderToStaticMarkup(
      <ActivitySidebar groups={makeGroups()} activeSessionId="running-session" onSelect={() => undefined} />,
    )

    expect(markup).toContain('优先关注')
    expect(markup).toContain('最近')
    expect(markup).toContain('Amber workspace')
    expect(markup).toContain('Pink workspace')
    expect(markup).toContain('Blue workspace')
    expect(markup).toContain('lucide-loader-circle size-3.5 shrink-0 animate-spin text-blue-500 motion-reduce:animate-none')
    expect(markup).toContain('size-2 shrink-0 rounded-full bg-amber-500')
    expect(markup).toContain('size-2 shrink-0 rounded-full bg-pink-500')
    expect(markup).toContain('aria-current="true"')
    expect(markup).toContain('aria-label="Needs a decision，Amber workspace，需要处理"')
    expect(markup).toContain('已完成，尚未查看')
  })

  test('会话名和项目名很长时保留完整辅助标签并截断行内文本', () => {
    const longTitle = 'This is a deliberately long session title that should stay accessible in full'
    const longProject = 'This is a deliberately long project name that should stay accessible in full'
    const markup = renderToStaticMarkup(
      <ActivitySidebar
        groups={{
          priority: [],
          recent: [{
            session: makeSession('long-session', longTitle),
            projectName: longProject,
            status: 'idle',
            unread: false,
          }],
        }}
        activeSessionId={null}
        onSelect={() => undefined}
      />,
    )

    expect(markup).toContain(`title="${longTitle}，${longProject}，无待处理状态"`)
    expect(markup).toContain('truncate text-[14px]')
    expect(markup).toContain('truncate">This is a deliberately long project name')
  })

  test('行内标题 14px、项目名 12px，状态点与标题首行对齐而不是整行居中', () => {
    const markup = renderToStaticMarkup(
      <ActivitySidebar groups={makeGroups()} activeSessionId={null} onSelect={() => undefined} />,
    )

    expect(markup).toContain('items-start gap-2 rounded-lg px-2.5 py-2.5')
    expect(markup).toContain('block truncate text-[14px] font-semibold leading-5')
    expect(markup).toContain('text-[12px] leading-4 text-foreground/60')
    // 状态点容器高度等于标题行高（20px），顶对齐后恰好与标题垂直居中。
    expect(markup).toContain('flex h-5 w-4 shrink-0 items-center justify-center')
    expect(markup).toContain('text-[13px] font-medium leading-5 text-foreground/55')
  })

  test('有回复时预览最多 2 行、13px，并允许长链接任意位置换行', () => {
    const store = createStore()
    store.set(liveMessagesMapAtom, new Map([['reply-session', [makeReply('## 结论\n**已修复**登录问题，详见 [说明](https://example.com/very/long/path)')]]]))
    const markup = renderToStaticMarkup(
      <Provider store={store}>
        <ActivitySidebar
          groups={{ priority: [], recent: [{ session: makeSession('reply-session', '有回复'), projectName: '项目', status: 'idle', unread: false }] }}
          activeSessionId={null}
          onSelect={() => undefined}
        />
      </Provider>,
    )

    expect(markup).toContain('mt-1 line-clamp-2 text-[13px] leading-5 text-foreground/70 [overflow-wrap:anywhere]')
    expect(markup).toContain('结论 已修复登录问题，详见 说明')
    expect(markup).not.toContain('**')
    expect(markup).not.toContain('## ')
  })

  test('没有回复时预览不占高度也不留间距，但保留可观察的锚点', () => {
    const markup = renderToStaticMarkup(
      <ActivitySidebar groups={makeGroups()} activeSessionId={null} onSelect={() => undefined} />,
    )

    expect(markup).toContain('<span data-activity-reply="true" class="block"></span>')
    expect(markup).not.toContain('line-clamp-2')
    expect(markup).toContain('<span class="flex min-w-0 flex-1 flex-col">')
  })

  test('父会话行保留父标题，选择目标指向需要处理的协作会话', () => {
    const parent = makeSession('parent-session', '父会话标题')
    const child = makeSession('blocked-child', '阻塞的子会话标题')
    const item: ActivitySidebarItem = {
      session: parent,
      targetSession: child,
      projectName: '项目预览',
      status: 'blocked',
      unread: false,
    }
    const markup = renderToStaticMarkup(
      <ActivitySidebar groups={{ priority: [item], recent: [] }} activeSessionId={null} onSelect={() => undefined} />,
    )

    expect(markup).toContain('父会话标题')
    expect(markup).not.toContain('阻塞的子会话标题')
  })
})

describe('ActivityToggle', () => {
  test('活动视图启用且有待关注项时暴露按下状态和提醒点', () => {
    const markup = renderToStaticMarkup(
      <TooltipProvider><ActivityToggle active hasAttention onClick={() => undefined} /></TooltipProvider>,
    )

    expect(markup).toContain('aria-label="活动视图"')
    expect(markup).toContain('aria-pressed="true"')
    expect(markup).toContain('size-[35px]')
    expect(markup).toContain('bg-pink-500/10')
    expect(markup).toContain('size-1.5 rounded-full bg-pink-500')
  })
})
