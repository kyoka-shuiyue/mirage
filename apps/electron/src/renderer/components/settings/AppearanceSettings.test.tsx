import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { createStore, Provider } from 'jotai'
import { lightWorkbenchPaletteAtom, systemIsDarkAtom, themeModeAtom, themeStyleAtom, wallpaperPaletteAtom, wallpaperStyleAtom } from '@/atoms/theme'
import { wallpaperAtom, wallpaperDataUrlAtom } from '@/atoms/wallpaper'
import { AppearanceSettings } from './AppearanceSettings'

describe('外观设置中的配色预览', () => {
  test('已有深色配色时，五个小样各自展示操作、选中项、标签与气泡，只有原选择被选中', () => {
    const store = createStore()
    store.set(themeModeAtom, 'dark')
    store.set(themeStyleAtom, 'pine')
    const html = renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    const samples = [...html.matchAll(/data-palette="([^"]+)" aria-pressed="(true|false)"[^>]*>(.*?)<\/button>/gs)]
    expect(samples.map(([, id, chosen]) => [id, chosen])).toEqual([
      ['tide', 'false'], ['pine', 'true'], ['clay', 'false'], ['iris', 'false'], ['ocean', 'false'],
    ])
    for (const sample of samples) {
      for (const color of ['primary', 'selection', 'tab-indicator', 'user-bubble']) {
        expect(sample[3]).toContain('var(--' + color + ')')
      }
    }
    expect(html).not.toContain('关闭壁纸后恢复')
  })

  test('浅色入口明确标出白色与浅绿，保留原来的配色键', () => {
    const store = createStore()
    store.set(themeModeAtom, 'light')
    const html = renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    expect(html).toMatch(/data-palette="tide"[^]*?澄海<span[^>]*>白色<\/span>/)
    expect(html).toMatch(/data-palette="pine"[^]*?松间<span[^>]*>浅绿<\/span>/)
  })

  test('壁纸启用时，预览不修改旧主题或分区透明度', () => {
    const store = createStore()
    store.set(themeModeAtom, 'special')
    store.set(themeStyleAtom, 'forest-dark')
    const wallpaper = { ...store.get(wallpaperAtom), enabled: true, revealSidebar: 37, revealChat: 43 }
    store.set(wallpaperAtom, wallpaper)
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    const html = renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    expect(html).toContain('关闭壁纸后恢复「松间」')
    expect(html).not.toContain('>浅绿</span>')
    expect(store.get(wallpaperStyleAtom)).toBe('forest-dark')
    expect(store.get(themeStyleAtom)).toBe('forest-dark')
    expect(store.get(wallpaperAtom)).toEqual(wallpaper)
  })
})

describe('壁纸经典蓝', () => {
  test('壁纸配色与当前工作台同步，旧版经典蓝设置仍生效，关闭壁纸恢复普通界面', () => {
    const store = createStore()
    const render = () => renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    store.set(themeModeAtom, 'light')
    store.set(themeStyleAtom, 'ocean')
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    for (const palette of ['pine', 'clay', 'tide', 'iris'] as const) {
      const config = { ...store.get(wallpaperAtom), enabled: true, classicBlue: false, palette }
      store.set(wallpaperAtom, config)
      expect(render()).toContain(`data-palette="${palette}" aria-pressed="true"`)
      expect(store.get(wallpaperPaletteAtom)).toBe(palette)
      expect(store.get(wallpaperStyleAtom)).toBeNull()
      store.set(wallpaperAtom, { ...config, classicBlue: true })
      expect(store.get(wallpaperPaletteAtom)).toBe('ocean')
      expect(store.get(wallpaperStyleAtom)).toBe('ocean-light')
      store.set(wallpaperAtom, config)
      expect(store.get(wallpaperPaletteAtom)).toBe(palette)
      store.set(wallpaperAtom, { ...config, enabled: false })
      expect(store.get(wallpaperPaletteAtom)).toBeNull()
      expect(render()).toContain('data-palette="ocean" aria-pressed="true"')
    }
  })

  test('经典蓝只有一个配色入口，未选图片时不重复显示启用按钮，停用后恢复原色', () => {
    const store = createStore()
    const render = () => renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    store.set(themeModeAtom, 'light')
    store.set(themeStyleAtom, 'pine')
    const wallpaper = { ...store.get(wallpaperAtom), enabled: true, revealChat: 48 }
    store.set(wallpaperAtom, wallpaper)
    expect(render()).not.toContain('aria-label="经典蓝"')
    expect(render()).toContain('经典蓝')
    expect(store.get(lightWorkbenchPaletteAtom)).toBe('pine')
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    expect(store.get(lightWorkbenchPaletteAtom)).toBe('tide')
    expect(render()).not.toContain('aria-label="经典蓝"')
    expect(render()).not.toContain('aria-label="启用壁纸"')
    expect(render()).toContain('data-palette="ocean" aria-pressed="false"')
    expect(store.get(wallpaperStyleAtom)).toBeNull()
    store.set(wallpaperAtom, { ...wallpaper, classicBlue: true })
    expect(store.get(wallpaperStyleAtom)).toBe('ocean-light')
    expect(store.get(lightWorkbenchPaletteAtom)).toBe('tide')
    store.set(wallpaperAtom, { ...wallpaper, classicBlue: true, enabled: false })
    expect(render()).not.toContain('aria-label="经典蓝"')
    expect(store.get(wallpaperStyleAtom)).toBeNull()
    expect(store.get(lightWorkbenchPaletteAtom)).toBe('pine')
  })

  test('普通界面可直接选经典蓝，沿用白色工作台布局，壁纸开关独立', () => {
    const store = createStore()
    store.set(themeModeAtom, 'light')
    store.set(themeStyleAtom, 'ocean')
    expect(store.get(lightWorkbenchPaletteAtom)).toBe('tide')
    expect(store.get(wallpaperStyleAtom)).toBeNull()
    const html = renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    expect(html).toMatch(/data-palette="ocean" aria-pressed="true"[^]*?经典蓝/)
    expect(html).not.toContain('aria-label="壁纸预设"')
  })

  test('选图与启用只在有对应动作时出现，恢复已保存壁纸后仍能独立切换配色', () => {
    const store = createStore()
    const render = () => renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    expect(render()).toContain('选择图片')
    expect(render()).not.toContain('aria-label="启用壁纸"')
    const saved = { ...store.get(wallpaperAtom), enabled: false, fileName: 'image.jpg', classicBlue: true }
    store.set(wallpaperAtom, saved)
    expect(render()).toContain('aria-label="启用壁纸"')
    store.set(wallpaperAtom, { ...saved, enabled: true })
    expect(render()).toContain('原图无法读取')
    expect(render()).not.toContain('aria-label="启用壁纸"')
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    const html = render()
    expect(html).toContain('aria-label="壁纸配色"')
    expect(html).toContain('data-palette="ocean" aria-pressed="true"')
    expect(html).toContain('aria-label="启用壁纸"')
    expect(html).not.toContain('aria-label="经典蓝"')
  })

  test('预设只显示三种效果，自定义显示七个滑杆和当前材质', () => {
    const store = createStore()
    const render = () => renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    const settings = { ...store.get(wallpaperAtom), enabled: true }
    store.set(wallpaperAtom, settings)
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    const html = render()
    expect(html).toContain('aria-label="清透" aria-pressed="true"')
    expect(html).toContain('aria-label="模糊" aria-pressed="false"')
    expect(html).not.toContain('role="slider"')
    store.set(wallpaperAtom, { ...settings, custom: true, customPreset: 'vivid' })
    const custom = render()
    expect(custom).toContain('aria-label="高透" aria-pressed="true"')
    expect(custom.match(/role="slider"/g)).toHaveLength(7)
    expect(custom).toContain('aria-label="输入框透出"')
  })

  test('预览独立呈现每一档的背景和透出值，进入自定义后全部跟随实时滑杆', () => {
    const store = createStore()
    const render = () => renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    const settings = { ...store.get(wallpaperAtom), enabled: true, preset: 'frosted' as const, blur: 85 }
    store.set(wallpaperAtom, settings)
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    const preview = render().match(/<span class="wallpaper-sample"[^>]*>/g) ?? []
    expect(preview).toHaveLength(3)
    expect(preview[0]).toContain('--surface-alpha-chat:0.38;')
    expect(preview[0]).toContain('--wallpaper-blur:1.2px')
    expect(preview[1]).toContain('--wallpaper-blur:0.48px')
    expect(preview[2]).toContain('--wallpaper-blur:2.4px')
    for (const tag of preview) expect(tag).toContain('--wallpaper-brightness:0.9025')
    expect(new Set(preview.map(tag => tag.match(/--surface-alpha-chat:([\d.]+)/)?.[1])).size).toBe(3)
    store.set(wallpaperAtom, { ...settings, custom: true })
    expect(render()).not.toMatch(/class="wallpaper-sample"[^>]*--surface-alpha-chat/)
  })

  test('经典蓝跟随系统和手动明暗，关闭后旧版非蓝壁纸仍用原色', () => {
    const store = createStore()
    const wallpaper = { ...store.get(wallpaperAtom), enabled: true, classicBlue: true }
    store.set(wallpaperAtom, wallpaper)
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    store.set(themeModeAtom, 'system')
    store.set(systemIsDarkAtom, true)
    expect(store.get(wallpaperStyleAtom)).toBe('ocean-dark')
    expect(store.get(lightWorkbenchPaletteAtom)).toBeNull()
    store.set(systemIsDarkAtom, false)
    expect(store.get(wallpaperStyleAtom)).toBe('ocean-light')
    expect(store.get(lightWorkbenchPaletteAtom)).toBe('tide')
    store.set(themeModeAtom, 'dark')
    expect(store.get(wallpaperStyleAtom)).toBe('ocean-dark')
    store.set(themeModeAtom, 'special')
    store.set(themeStyleAtom, 'slate-light')
    expect(store.get(wallpaperStyleAtom)).toBe('ocean-light')
    store.set(wallpaperAtom, { ...wallpaper, classicBlue: false })
    expect(store.get(wallpaperStyleAtom)).toBe('slate-light')
  })

  for (const style of ['ocean-light', 'ocean-dark'] as const) {
    test(`旧版 ${style} 默认勾选，显式关闭不再套用旧蓝色`, () => {
      const store = createStore()
      store.set(themeModeAtom, 'special')
      store.set(themeStyleAtom, style)
      const wallpaper = { ...store.get(wallpaperAtom), enabled: true, revealRight: 31 }
      store.set(wallpaperAtom, wallpaper)
      store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
      const html = renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
      expect(html).not.toContain('aria-label="经典蓝"')
      expect(html).toContain('data-palette="ocean" aria-pressed="true"')
      expect(store.get(wallpaperStyleAtom)).toBe(style)
      expect(store.get(wallpaperAtom)).toEqual(wallpaper)
      store.set(wallpaperAtom, { ...wallpaper, classicBlue: false })
      expect(store.get(wallpaperStyleAtom)).toBeNull()
      expect(store.get(themeStyleAtom)).toBe(style)
    })
  }
})
