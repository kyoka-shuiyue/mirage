import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { createStore, Provider } from 'jotai'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { PALETTES, PALETTE_MODES, THEME_STYLES, type Palette } from '../../../types'
import { displayedThemeAtom, lightWorkbenchPaletteAtom, palettePreviewAtom, resolveAppearance, resolvedThemeAtom, themeModeAtom, themeStyleAtom, wallpaperPaletteAtom, wallpaperStyleAtom } from '@/atoms/theme'
import { wallpaperAtom, wallpaperDataUrlAtom } from '@/atoms/wallpaper'
import { AppearanceSettings } from './AppearanceSettings'

describe('外观设置中的配色预览', () => {
  test('已有深色配色时，八个小样各自展示操作、选中项、标签与气泡，只有原选择被选中', () => {
    const store = createStore()
    store.set(themeModeAtom, 'dark')
    store.set(themeStyleAtom, 'pine')
    const html = renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    const samples = [...html.matchAll(/data-palette="([^"]+)" aria-pressed="(true|false)"[^>]*>(.*?)<\/button>/gs)]
    expect(samples.map(([, id, chosen]) => [id, chosen])).toEqual([
      ['tide', 'false'], ['ocean', 'false'], ['crystal', 'false'], ['vellum', 'false'],
      ['clay', 'false'], ['pine', 'true'], ['obsidian', 'false'], ['carbon', 'false'],
    ])
    for (const sample of samples) {
      for (const color of ['primary', 'selection', 'tab-indicator', 'user-bubble']) {
        expect(sample[3]).toContain('var(--' + color + ')')
      }
    }
    expect(html).not.toContain('关闭壁纸后恢复')
    expect(html).not.toContain('紫藤')
    expect(html).not.toMatch(/主题模式|跟随系统|>浅色<|>深色</)
    expect(html.match(/data-tone="dark"/g)).toHaveLength(3)
    expect(html.match(/data-tone="light"/g)).toHaveLength(5)
    for (const title of ['云笺', '白昼冷晶', '黑曜深空', '暖炭微光']) expect(html).toContain(title)
  })

  test('旧版设置与色板明暗相反时，启动脚本、工作台和预览都按色板显示', () => {
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
    const startup = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]
    if (!startup) throw Error('缺少启动脚本')
    const store = createStore()
    for (const mode of ['light', 'dark', 'system', 'special'] as const) {
      store.set(themeModeAtom, mode)
      for (const style of THEME_STYLES) {
        const { palette, mode: tone } = resolveAppearance(mode, style)
        store.set(themeStyleAtom, style)
        const dataset: Record<string, string> = {}
        let dark: boolean | undefined
        runInNewContext(startup, {
          localStorage: { getItem: (key: string) => key === 'proma-theme-mode' ? mode : style },
          document: { documentElement: { dataset, classList: { toggle: (key: string, value: boolean) => {
            if (key === 'dark') dark = value
          } } } },
        })
        expect(dataset.palette).toBe(palette)
        expect(dark).toBe(tone === 'dark')
        expect(store.get(resolvedThemeAtom)).toBe(tone)
        expect(tone).toBe(PALETTE_MODES[palette])
      }
    }
    store.set(themeStyleAtom, 'carbon')
    for (const palette of Object.keys(PALETTES) as Palette[]) {
      store.set(palettePreviewAtom, palette)
      expect(store.get(resolvedThemeAtom)).toBe(PALETTE_MODES[palette])
      expect(store.get(themeStyleAtom)).toBe('carbon')
    }
    store.set(palettePreviewAtom, null)
    expect(store.get(resolvedThemeAtom)).toBe('dark')
  })

  test('Given 普通主题和壁纸保存了旧紫藤 When 打开与取消试色 Then 映射到黑曜与石墨，不回写旧设置', () => {
    const store = createStore()
    store.set(themeModeAtom, 'dark')
    store.set(themeStyleAtom, 'iris')
    const render = () => renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    expect(render()).toContain('data-palette="obsidian" aria-pressed="true"')
    const config = { ...store.get(wallpaperAtom), enabled: true, classicBlue: false, palette: 'iris' } as const
    store.set(wallpaperAtom, config)
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    const snapshots = render()
    expect(snapshots.match(/data-base="/g)).toHaveLength(5)
    expect(snapshots).not.toContain('data-palette=')
    expect(snapshots).not.toContain('界面主题')
    expect(snapshots).toContain('壁纸底色')
    expect(snapshots).not.toContain('紫藤')
    expect(store.get(wallpaperPaletteAtom)).toBe('graphite')
    store.set(palettePreviewAtom, 'carbon')
    expect(store.get(displayedThemeAtom).wallpaperPalette).toBe('graphite')
    store.set(palettePreviewAtom, 'pine')
    expect(store.get(displayedThemeAtom)).toMatchObject({ wallpaperPalette: 'pine', mode: 'light' })
    store.set(palettePreviewAtom, null)
    expect(store.get(displayedThemeAtom)).toMatchObject({ wallpaperPalette: 'graphite', mode: 'dark' })
    expect(store.get(themeStyleAtom)).toBe('iris')
    expect(store.get(wallpaperAtom)).toBe(config)
  })

  test('试色只影响当前工作台，退出恢复旧风格和玻璃材质，不写入原选择', () => {
    const store = createStore()
    store.set(themeModeAtom, 'special')
    store.set(themeStyleAtom, 'forest-light')
    const prior = store.get(displayedThemeAtom)
    store.set(palettePreviewAtom, 'vellum')
    expect(store.get(lightWorkbenchPaletteAtom)).toBe('vellum')
    expect(store.get(displayedThemeAtom)).toMatchObject({ mode: 'light', style: 'vellum' })
    expect(store.get(themeStyleAtom)).toBe('forest-light')
    store.set(palettePreviewAtom, null)
    expect(store.get(displayedThemeAtom)).toEqual(prior)
    expect(store.get(lightWorkbenchPaletteAtom)).toBeNull()
  })

  test('米黄仅属于普通工作台，壁纸试色不串改普通界面与经典蓝', () => {
    const store = createStore()
    const render = () => renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    store.set(themeModeAtom, 'system')
    store.set(themeStyleAtom, 'vellum')
    expect(render()).toContain('米黄')
    const settings = { ...store.get(wallpaperAtom), enabled: true, classicBlue: true }
    store.set(wallpaperAtom, settings)
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    expect(render()).not.toContain('data-palette="vellum"')
    expect(store.get(lightWorkbenchPaletteAtom)).toBe('tide')
    store.set(palettePreviewAtom, 'pine')
    expect(store.get(displayedThemeAtom)).toMatchObject({ wallpaperStyle: null, wallpaperPalette: 'pine' })
    store.set(palettePreviewAtom, 'ocean')
    expect(store.get(displayedThemeAtom)).toMatchObject({ mode: 'light', wallpaperStyle: 'ocean-light' })
    store.set(palettePreviewAtom, null)
    expect(store.get(wallpaperAtom)).toBe(settings)
    store.set(wallpaperAtom, { ...settings, enabled: false })
    expect(store.get(displayedThemeAtom).style).toBe('vellum')
    expect(store.get(lightWorkbenchPaletteAtom)).toBe('vellum')
  })

  test('澄海与云笺标注纸色，松间只保留深色样式', () => {
    const store = createStore()
    store.set(themeModeAtom, 'light')
    const html = renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    expect(html).toMatch(/data-palette="tide"[^]*?澄海<span[^>]*>白色<\/span>/)
    expect(html).toContain('data-tone="dark" data-palette="pine"')
    expect(html).not.toContain('浅绿')
  })

  test('壁纸启用时，预览不修改旧主题或分区透明度', () => {
    const store = createStore()
    store.set(themeModeAtom, 'special')
    store.set(themeStyleAtom, 'forest-dark')
    const wallpaper = { ...store.get(wallpaperAtom), enabled: true, revealSidebar: 37, revealChat: 43 }
    store.set(wallpaperAtom, wallpaper)
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    const html = renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    expect(html).not.toContain('界面主题')
    expect(html).toContain('松枝绿')
    expect(store.get(resolvedThemeAtom)).toBe('light')
    expect(html).not.toContain('>浅绿</span>')
    expect(store.get(wallpaperStyleAtom)).toBeNull()
    expect(store.get(wallpaperPaletteAtom)).toBe('pine')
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
    for (const palette of ['pine', 'clay', 'tide', 'graphite'] as const) {
      const config = { ...store.get(wallpaperAtom), enabled: true, classicBlue: false, palette }
      store.set(wallpaperAtom, config)
      expect(render()).toContain(`data-base="${palette}" aria-pressed="true"`)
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
    expect(render()).not.toContain('经典蓝')
    expect(render()).toContain('潮汐蓝')
    expect(store.get(lightWorkbenchPaletteAtom)).toBeNull()
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    expect(store.get(lightWorkbenchPaletteAtom)).toBe('tide')
    expect(render()).not.toContain('aria-label="经典蓝"')
    expect(render()).not.toContain('aria-label="启用壁纸"')
    expect(render()).toContain('data-base="ocean" aria-pressed="false"')
    expect(store.get(wallpaperStyleAtom)).toBeNull()
    store.set(wallpaperAtom, { ...wallpaper, classicBlue: true })
    expect(store.get(wallpaperStyleAtom)).toBe('ocean-light')
    expect(store.get(lightWorkbenchPaletteAtom)).toBe('tide')
    store.set(wallpaperAtom, { ...wallpaper, classicBlue: true, enabled: false })
    expect(render()).not.toContain('aria-label="经典蓝"')
    expect(store.get(wallpaperStyleAtom)).toBeNull()
    expect(store.get(lightWorkbenchPaletteAtom)).toBeNull()
  })

  test('普通界面选择潮汐蓝，经典蓝保留为壁纸底色', () => {
    const store = createStore()
    store.set(themeModeAtom, 'light')
    store.set(themeStyleAtom, 'ocean')
    expect(store.get(lightWorkbenchPaletteAtom)).toBe('ocean')
    expect(store.get(wallpaperStyleAtom)).toBeNull()
    const html = renderToStaticMarkup(<Provider store={store}><AppearanceSettings /></Provider>)
    expect(html).toMatch(/data-palette="ocean" aria-pressed="true"[^]*?潮汐蓝/)
    expect(html).not.toContain('aria-label="壁纸预设"')
  })

  test('同名 ID 的深色松间和浅色松枝绿分别恢复，试色不改变壁纸与分区', () => {
    const store = createStore()
    store.set(themeStyleAtom, 'pine')
    const saved = { ...store.get(wallpaperAtom), fileName: 'image.jpg', enabled: true, custom: true,
      palette: 'pine', revealInput: 41, revealSidebar: 64, revealRight: 18, blur: 24 } as const
    store.set(wallpaperAtom, saved)
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    expect(store.get(resolvedThemeAtom)).toBe('light')
    store.set(palettePreviewAtom, 'graphite')
    expect(store.get(resolvedThemeAtom)).toBe('dark')
    store.set(palettePreviewAtom, null)
    expect(store.get(wallpaperAtom)).toBe(saved)
    store.set(wallpaperAtom, { ...saved, enabled: false })
    expect(store.get(displayedThemeAtom)).toMatchObject({ mode: 'dark', style: 'pine', wallpaperPalette: null })
    store.set(wallpaperAtom, saved)
    expect(store.get(displayedThemeAtom)).toMatchObject({ mode: 'light', wallpaperPalette: 'pine' })
    for (const [id, base] of [['carbon', 'graphite'], ['obsidian', 'graphite'], ['crystal', 'tide']] as const) {
      store.set(wallpaperAtom, { ...saved, palette: id })
      expect(store.get(wallpaperPaletteAtom)).toBe(base)
    }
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
    expect(html).toContain('aria-label="壁纸底色"')
    expect(html).toContain('data-base="ocean" aria-pressed="true"')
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

  test('经典蓝固定浅蓝色，关闭后恢复旧版非蓝壁纸的对应色板', () => {
    const store = createStore()
    const wallpaper = { ...store.get(wallpaperAtom), enabled: true, classicBlue: true }
    store.set(wallpaperAtom, wallpaper)
    store.set(wallpaperDataUrlAtom, 'data:image/png;base64,AA==')
    store.set(themeModeAtom, 'system')
    expect(store.get(resolvedThemeAtom)).toBe('light')
    expect(store.get(wallpaperStyleAtom)).toBe('ocean-light')
    expect(store.get(lightWorkbenchPaletteAtom)).toBe('tide')
    store.set(themeModeAtom, 'dark')
    expect(store.get(wallpaperStyleAtom)).toBe('ocean-light')
    store.set(themeModeAtom, 'special')
    store.set(themeStyleAtom, 'slate-light')
    expect(store.get(wallpaperStyleAtom)).toBe('ocean-light')
    store.set(wallpaperAtom, { ...wallpaper, classicBlue: false })
    expect(store.get(wallpaperPaletteAtom)).toBe('clay')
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
      expect(html).toContain('data-base="ocean" aria-pressed="true"')
      expect(store.get(wallpaperStyleAtom)).toBe('ocean-light')
      expect(store.get(wallpaperAtom)).toEqual(wallpaper)
      store.set(wallpaperAtom, { ...wallpaper, classicBlue: false })
      expect(store.get(wallpaperStyleAtom)).toBeNull()
      expect(store.get(themeStyleAtom)).toBe(style)
    })
  }
})
