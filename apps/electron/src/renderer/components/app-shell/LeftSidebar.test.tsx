import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { createStore, Provider } from 'jotai'
import { agentSessionsAtom, agentWorkspacesAtom, unviewedCompletedSessionIdsAtom } from '@/atoms/agent-atoms'
import { appModeAtom } from '@/atoms/app-mode'
import { activeTabIdAtom, sidebarCollapsedAtom, tabsAtom } from '@/atoms/tab-atoms'
import { themeModeAtom, themeStyleAtom } from '@/atoms/theme'
import { wallpaperAtom, wallpaperDataUrlAtom } from '@/atoms/wallpaper'
import { TooltipProvider } from '@/components/ui/tooltip'
import { GlassSurface } from '@/components/ui/GlassSurface'
import { LeftSidebar } from './LeftSidebar'

function renderSidebar(store: ReturnType<typeof createStore>): string {
  return renderToStaticMarkup(
    <Provider store={store}>
      <TooltipProvider><LeftSidebar width={200} /></TooltipProvider>
    </Provider>,
  )
}

describe('左侧栏的命令与会话', () => {
  test('浅色侧栏保留折射，壁纸只让资料和设置按钮独立接光', () => {
    const store = createStore()
    store.set(themeStyleAtom, 'crystal')
    store.set(themeModeAtom, 'light')
    expect(renderSidebar(store)).toContain('class="glass-surface"')
    store.set(themeStyleAtom, 'pine')
    expect(renderSidebar(store)).not.toContain('glass-surface')
    store.set(themeModeAtom, 'light')
    store.set(wallpaperAtom, { ...store.get(wallpaperAtom), enabled: true })
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    const [list, identity] = renderSidebar(store).split('sidebar-identity')
    expect(list).not.toContain('glass-surface')
    expect(identity?.match(/class="glass-surface"/g)).toHaveLength(2)
    expect(identity).toContain('aria-label="打开用户档案"')
    expect(identity).toContain('aria-label="打开设置"')
  })

  test('五套浅色保留各自的光色，三套深色卸载折射，不受旧明暗设置影响', () => {
    const store = createStore()
    for (const style of ['pine', 'tide', 'clay', 'ocean', 'vellum', 'crystal', 'obsidian', 'carbon'] as const) {
      store.set(themeModeAtom, 'light')
      store.set(themeStyleAtom, style)
      const html = renderSidebar(store)
      const light = !['pine', 'obsidian', 'carbon'].includes(style)
      expect(html.includes('class="glass-light"')).toBe(light)
      if (light) expect(html).toContain('data-glass-tint="' + style + '"')
      store.set(themeModeAtom, 'dark')
      expect(renderSidebar(store).includes('glass-light')).toBe(light)
    }
  })

  test('澄海和浅色壁纸给输入框创建折射，切入深色时卸载', () => {
    const store = createStore()
    store.set(themeModeAtom, 'system')
    store.set(themeStyleAtom, 'tide')
    const renderInputGlass = () => renderToStaticMarkup(
      <Provider store={store}><GlassSurface /></Provider>,
    )
    expect(renderSidebar(store)).toContain('data-glass-tint="tide"')
    expect(renderInputGlass()).toContain('data-glass-tint="tide"')
    store.set(themeStyleAtom, 'obsidian')
    expect(renderInputGlass()).toBe('')
    store.set(wallpaperAtom, { ...store.get(wallpaperAtom), enabled: true })
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    expect(renderInputGlass()).toContain('data-glass-tint="tide"')
    const sidebar = renderSidebar(store)
    expect(sidebar.split('sidebar-identity')[0]).not.toContain('glass-surface')
    expect(sidebar).toContain('lucide-square-pen')
    store.set(wallpaperAtom, { ...store.get(wallpaperAtom), palette: 'carbon' })
    expect(renderInputGlass()).toBe('')
  })

  test('所有主题的工作区图标一致，材质变化不替换命令入口', () => {
    const store = createStore()
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    for (const palette of ['pine', 'clay', 'tide', 'ocean', 'vellum', 'crystal', 'obsidian', 'carbon'] as const) {
      store.set(themeStyleAtom, palette)
      for (const mode of ['light', 'dark'] as const) {
        store.set(themeModeAtom, mode)
        for (const enabled of [false, true]) {
          store.set(wallpaperAtom, { ...store.get(wallpaperAtom), enabled })
          const html = renderSidebar(store)
          for (const icon of ['square-pen', 'notebook-text', 'wrench']) {
            expect(html).toContain('lucide-' + icon)
          }
        }
      }
    }
  })

  test('普通与壁纸共用顶栏和命令行，活动紧跟搜索，每个操作都只挂载一次', () => {
    for (const enabled of [false, true]) {
      const store = createStore()
      store.set(wallpaperAtom, { ...store.get(wallpaperAtom), enabled })
      store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
      const html = renderSidebar(store)
      const labels = ['收起侧边栏', '新建任务', '搜索', '活动视图', '记忆', 'MCP/Skills', '工具']
      const positions = labels.map(label => {
        const attribute = `aria-label="${label}"`
        expect(html.split(attribute)).toHaveLength(2)
        return html.indexOf(attribute)
      })
      expect(positions).toEqual([...positions].sort((a, b) => a - b))
      expect(html).not.toContain('>搜索</span>')
    }
  })

  test('Chat 和折叠栏保留各自的新建、搜索与展开入口', () => {
    const store = createStore()
    store.set(appModeAtom, 'chat')
    const expanded = renderSidebar(store)
    expect(expanded).toContain('>新建对话</span>')
    expect(expanded).not.toContain('aria-label="活动视图"')
    store.set(sidebarCollapsedAtom, true)
    const rail = renderSidebar(store)
    expect(rail).toContain('aria-label="新建 Chat 对话"')
    expect(rail).toContain('aria-label="搜索"')
    expect(rail).toContain('aria-label="展开侧边栏"')
  })

  test('选中会话保留拖动引用和快捷切换标记，状态条独立于选中状态', () => {
    const store = createStore()
    const session = { id: 'a', workspaceId: 'local', title: '会话 A', createdAt: 1, updatedAt: 2 }
    store.set(agentWorkspacesAtom, [{ id: 'local', slug: 'default', name: '默认工作区', createdAt: 1, updatedAt: 2 }])
    store.set(agentSessionsAtom, [session])
    store.set(tabsAtom, [{ id: 'a', sessionId: 'a', type: 'agent', title: session.title }])
    store.set(activeTabIdAtom, 'a')
    store.set(unviewedCompletedSessionIdsAtom, new Set(['a']))
    const html = renderSidebar(store)
    const row = html.match(/<div [^>]*data-session-switch-id="a"[^>]*>/)?.[0]
    expect(row).toContain('aria-current="true"')
    expect(row).toContain('draggable="true"')
    expect(row).toContain('data-session-accent="green"')
    expect(html).toContain('aria-label="归档"')
    expect(html).toContain('aria-label="更多会话操作"')
  })
})
