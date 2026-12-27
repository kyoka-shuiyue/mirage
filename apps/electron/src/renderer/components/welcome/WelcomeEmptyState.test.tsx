import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { createStore, Provider } from 'jotai'
import { renderToStaticMarkup } from 'react-dom/server'
import { appModeAtom } from '@/atoms/app-mode'
import { themeModeAtom, themeStyleAtom } from '@/atoms/theme'
import { wallpaperAtom, wallpaperDataUrlAtom } from '@/atoms/wallpaper'
import { WelcomeEmptyState } from './WelcomeEmptyState'

describe('新建会话的统一欢迎页', () => {
  test('明暗、配色和壁纸切换不替换问候和月影，模式选择只保留在侧栏', () => {
    const store = createStore()
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    for (const style of ['tide', 'ocean', 'pine', 'clay', 'vellum', 'crystal', 'obsidian', 'carbon'] as const) {
      store.set(themeStyleAtom, style)
      for (const theme of ['light', 'dark'] as const) {
        store.set(themeModeAtom, theme)
        for (const enabled of [false, true]) {
          store.set(wallpaperAtom, { ...store.get(wallpaperAtom), enabled })
          for (const mode of ['agent', 'chat'] as const) {
            store.set(appModeAtom, mode)
            const html = renderToStaticMarkup(<Provider store={store}><WelcomeEmptyState /></Provider>)
            expect(html).toContain('class="welcome-moon" aria-hidden="true"')
            expect(html).toContain('<h1 ')
            expect(html).toContain('title="')
            expect(html).not.toContain('<button')
            expect(html).not.toContain('lucide-lightbulb')
          }
        }
      }
    }
  })

  test('两个空会话并排显示时，各自引用自己的渐变', () => {
    const store = createStore()
    store.set(themeModeAtom, 'light')
    store.set(themeStyleAtom, 'tide')
    const html = renderToStaticMarkup(<Provider store={store}><WelcomeEmptyState /><WelcomeEmptyState /></Provider>)
    const ids = [...html.matchAll(/Gradient id="([^"]+)"/g)].map(match => match[1])
    expect(ids.length).toBeGreaterThanOrEqual(4)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(html).toContain(`url(#${id})`)
  })
})
