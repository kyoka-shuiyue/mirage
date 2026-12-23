import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { createStore, Provider } from 'jotai'
import { renderToStaticMarkup } from 'react-dom/server'
import { wallpaperAtom, wallpaperDataUrlAtom } from '@/atoms/wallpaper'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AgentThinkingPopover } from './AgentThinkingPopover'
import type { ThinkingMode } from './thinking-level-style'

describe('持续模式的工具栏反馈', () => {
  for (const enabled of [true, false]) {
    test(`壁纸${enabled ? '开启' : '关闭'}时，只有 Persistent 按钮挂载边缘流光`, () => {
      const store = createStore()
      store.set(wallpaperAtom, { ...store.get(wallpaperAtom), enabled })
      store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
      const render = (mode: ThinkingMode): string => renderToStaticMarkup(
        <Provider store={store}>
          <TooltipProvider>
            <AgentThinkingPopover codexConfig={{ mode, thinkingLevel: 'high', levels: ['high'], onThinkingCommit: () => {} }} />
          </TooltipProvider>
        </Provider>,
      )
      const html = render('persistent')
      expect(html).toContain('class="persistent-glass"')
      expect(html).toContain('class="persistent-beacon"')
      expect(html).toContain('>Persistent</span>')
      expect(render('ultra')).not.toContain('persistent-glass')
      expect(render('standard')).not.toContain('persistent-glass')
    })
  }
})
