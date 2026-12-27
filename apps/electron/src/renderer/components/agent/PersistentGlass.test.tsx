import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { createStore, Provider } from 'jotai'
import { renderToStaticMarkup } from 'react-dom/server'
import { wallpaperAtom, wallpaperDataUrlAtom } from '@/atoms/wallpaper'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AgentThinkingPopover } from './AgentThinkingPopover'
import type { ThinkingMode } from './thinking-level-style'

describe('协作档位的工具栏反馈', () => {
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
      expect(html).not.toContain('ultra-mark')
      const ultra = render('ultra')
      expect(ultra).toContain('class="ultra-mark"')
      expect(ultra).toContain('class="ultra-star"')
      expect(ultra).toContain('class="ultra-facet"')
      expect(ultra).toContain('class="ultra-spark"')
      expect(ultra).not.toContain('lucide-chevrons-up')
      expect(ultra).toMatch(/aria-label="Ultra · [^"]+"/)
      expect(ultra).toContain('>Ultra</span>')
      expect(ultra).not.toContain('thinking-caption')
      expect(ultra).not.toContain('thinking-brain')
      expect(ultra).not.toContain('persistent-glass')
      const standard = render('standard')
      expect(standard).toContain('thinking-brain')
      expect(standard).not.toContain('ultra-mark')
      expect(standard).not.toContain('persistent-glass')
    })
  }
})
