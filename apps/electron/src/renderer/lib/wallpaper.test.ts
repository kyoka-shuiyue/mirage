/**
 * 壁纸 DOM 变量换算测试（本地改版）
 *
 * 这里钉住的是"效果"与"可读性"的边界：透出拉到最大也必须留下最低不透明度，
 * 否则文字直接压在壁纸上读不了。测试用最小假 document，不引 DOM 依赖。
 */

import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { createStore } from 'jotai'
import { adjustWallpaperAtom, changeWallpaperImageAtom, initializeWallpaper, wallpaperAtom, wallpaperActiveAtom, wallpaperDataUrlAtom } from '../atoms/wallpaper'
import type { WallpaperSettings } from '../../types'
import { applyWallpaperAdjustments, applyWallpaperToDOM, wallpaperLevels, wallpaperSurface } from './wallpaper'

function createFakeRoot(): {
  dataset: Record<string, string>
  classList: { added: string[]; removed: string[]; contains: (name: string) => boolean }
  vars: Record<string, string>
} {
  const classes = new Set<string>()
  const root = {
    dataset: {} as Record<string, string>,
    classList: {
      added: [] as string[],
      removed: [] as string[],
      contains: (name: string) => classes.has(name),
    },
    vars: {} as Record<string, string>,
  }
  // 组件包在 import 时会往 document.head 注入 CSS，因此这里要给出 head 形状；
  // 结束后必须删掉全局，否则会泄漏给同一进程里后续加载的渲染层测试。
  const head = { children: [] as unknown[] }
  ;(globalThis as unknown as { document: unknown }).document = {
    head,
    documentElement: {
      dataset: root.dataset,
      classList: {
        add: (name: string) => { classes.add(name); root.classList.added.push(name) },
        remove: (name: string) => { classes.delete(name); root.classList.removed.push(name) },
        toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name) },
        contains: (name: string) => classes.has(name),
      },
      style: {
        setProperty: (name: string, value: string) => { root.vars[name] = value },
        removeProperty: (name: string) => { delete root.vars[name] },
      },
    },
    getElementsByTagName: () => [head],
    createElement: () => ({ setAttribute() {}, textContent: '' }),
  }
  return root
}

afterAll(() => {
  delete (globalThis as { document?: unknown }).document
})

const wallpaper = (overrides: Partial<WallpaperSettings> = {}): WallpaperSettings => ({
  enabled: true,
  custom: true,
  reveal: 55,
  blur: 30,
  dim: 25,
  ...overrides,
} as WallpaperSettings)

const DATA_URL = 'data:image/png;base64,AAAA'

describe('表面不透明度换算', () => {
  test('Given 透出 0 与 100 When 换算 Then 分别得到完全不透明与最低可读不透明', () => {
    const root = createFakeRoot()
    applyWallpaperToDOM(wallpaper({ reveal: 0 }), DATA_URL)
    expect(root.vars['--surface-alpha']).toBe('1')
    applyWallpaperToDOM(wallpaper({ reveal: 100 }), DATA_URL)
    expect(root.vars['--surface-alpha']).toBe('0.06')
  })

  test('Given 透出值越界 When 换算 Then 夹在 0.06 与 1 之间，不出现 0 或负值', () => {
    const root = createFakeRoot()
    for (const [input, expected] of [[-40, '1'], [999, '0.06']] as const) {
      applyWallpaperToDOM(wallpaper({ reveal: input }), DATA_URL)
      expect(root.vars['--surface-alpha']).toBe(expected)
    }
    applyWallpaperToDOM(wallpaper({ reveal: 50 }), DATA_URL)
    const alpha = Number(root.vars['--surface-alpha'])
    expect(alpha).toBeGreaterThan(0.06)
    expect(alpha).toBeLessThan(1)
  })

  test('Given 壁纸关闭或图片缺失 When 应用 Then 表面恢复完全不透明并清掉壁纸变量', () => {
    const root = createFakeRoot()
    applyWallpaperToDOM(wallpaper(), DATA_URL)
    applyWallpaperToDOM(wallpaper({ enabled: false }), DATA_URL)
    expect(root.vars['--surface-alpha']).toBe('1')
    expect(root.vars['--wallpaper-image']).toBeUndefined()
    expect(root.classList.removed).toContain('proma-wallpaper-active')

    applyWallpaperToDOM(wallpaper(), null)
    expect(root.vars['--wallpaper-image']).toBeUndefined()
  })

  test('Given 启用且有图 When 应用 Then 挂上激活类名并写入图片', () => {
    const root = createFakeRoot()
    applyWallpaperToDOM(wallpaper(), DATA_URL)
    expect(root.classList.added).toContain('proma-wallpaper-active')
    expect(root.vars['--wallpaper-image']).toStartWith('url("blob:')
  })
})

describe('壁纸资源生命周期', () => {
  test('Given 大图只生成一次本地引用 When 连续调节、换图、关闭 Then 复用并释放到期引用', async () => {
    const root = createFakeRoot()
    applyWallpaperToDOM(wallpaper(), DATA_URL)
    const url = () => root.vars['--wallpaper-image']!.slice(5, -2)
    const first = url()
    const response = await fetch(first)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect((await response.arrayBuffer()).byteLength).toBe(3)
    for (let i = 0; i < 100; i++) applyWallpaperAdjustments(wallpaper({ revealInput: i }))
    expect(url()).toBe(first)
    applyWallpaperToDOM(wallpaper(), 'data:image/jpeg;base64,AA==')
    const second = url()
    expect(second).not.toBe(first)
    await expect(fetch(first)).rejects.toThrow()
    applyWallpaperToDOM(undefined, null)
    await expect(fetch(second)).rejects.toThrow()
  })
})

describe('分区域透出', () => {
  test('Given 三栏各自设过值 When 应用 Then 每栏按自己的数值换算，整体值同时写进 master 供回落', () => {
    const root = createFakeRoot()
    applyWallpaperToDOM(
      wallpaper({ reveal: 50, revealSidebar: 100, revealChat: 0, revealRight: 50 }),
      DATA_URL,
    )
    expect(root.vars['--surface-alpha-sidebar']).toBe('0.06')
    expect(root.vars['--surface-alpha-chat']).toBe('1')
    expect(root.vars['--surface-alpha-right']).toBe('0.53')
    expect(root.vars['--surface-alpha-master']).toBe('0.53')
  })

  test('Given 只有左栏单独设值 When 应用 Then 另外两栏变量缺席，由 CSS 回落到整体值', () => {
    const root = createFakeRoot()
    applyWallpaperToDOM(wallpaper({ revealSidebar: 90 }), DATA_URL)
    expect(root.vars['--surface-alpha-sidebar']).toBeDefined()
    expect(root.vars['--surface-alpha-chat']).toBeUndefined()
    expect(root.vars['--surface-alpha-right']).toBeUndefined()
  })

  test('Given 之前单独设过三栏值 When 关闭壁纸 Then 三条变量全部清掉，不留残余透出', () => {
    const root = createFakeRoot()
    const regions = { revealSidebar: 90, revealChat: 80, revealRight: 70 }
    applyWallpaperToDOM(wallpaper(regions), DATA_URL)
    expect(root.vars['--surface-alpha-sidebar']).toBeDefined()

    applyWallpaperToDOM(wallpaper({ ...regions, enabled: false }), DATA_URL)
    expect(root.vars['--surface-alpha-sidebar']).toBeUndefined()
    expect(root.vars['--surface-alpha-chat']).toBeUndefined()
    expect(root.vars['--surface-alpha-right']).toBeUndefined()
    expect(root.vars['--surface-alpha-master']).toBe('1')
    expect(root.vars['--surface-alpha']).toBe('1')
  })
})

describe('切换主题后壁纸状态是否存活', () => {
  test('Given 壁纸已启用 When 像主题切换那样增删 html 的 class Then 激活类名与变量都不丢', () => {
    const root = createFakeRoot()
    applyWallpaperToDOM(wallpaper({ reveal: 60 }), DATA_URL)
    const alphaBefore = root.vars['--surface-alpha']
    expect(root.classList.contains('proma-wallpaper-active')).toBe(true)

    // applyThemeToDOM 是定向 add/remove/toggle，不整体重写 className；这里照它的动作模拟一遍
    const html = (globalThis as unknown as {
      document: { documentElement: { classList: { add(n: string): void; remove(n: string): void; toggle(n: string, on: boolean): void } } }
    }).document.documentElement
    html.classList.add('theme-terminal-dark')
    html.classList.remove('theme-paper-light')
    html.classList.toggle('dark', true)
    html.classList.toggle('dark', false)
    html.classList.remove('theme-terminal-dark')
    html.classList.add('theme-paper-light')

    expect(root.classList.contains('proma-wallpaper-active'), '主题切换把壁纸激活类名冲掉了').toBe(true)
    expect(root.vars['--surface-alpha']).toBe(alphaBefore)
    expect(root.vars['--wallpaper-image']).toStartWith('url("blob:')
  })
})

describe('模糊与压暗换算', () => {
  test('Given 模糊 0 与 100 When 应用 Then 像素值在 0 到 24 之间线性变化', () => {
    const root = createFakeRoot()
    applyWallpaperToDOM(wallpaper({ blur: 0 }), DATA_URL)
    expect(root.vars['--wallpaper-blur']).toBe('0px')
    applyWallpaperToDOM(wallpaper({ blur: 100 }), DATA_URL)
    expect(root.vars['--wallpaper-blur']).toBe('24px')
    applyWallpaperToDOM(wallpaper({ blur: 30 }), DATA_URL)
    expect(root.vars['--wallpaper-blur']).toBe('7.2px')
  })

  test('Given 压暗 0 与 100 When 应用 Then 亮度从 1 降到 0.35 且越界被夹住', () => {
    const root = createFakeRoot()
    applyWallpaperToDOM(wallpaper({ dim: 0 }), DATA_URL)
    expect(root.vars['--wallpaper-brightness']).toBe('1')
    applyWallpaperToDOM(wallpaper({ dim: 100 }), DATA_URL)
    expect(Number(root.vars['--wallpaper-brightness'])).toBeCloseTo(0.35, 5)
    applyWallpaperToDOM(wallpaper({ dim: 500 }), DATA_URL)
    expect(Number(root.vars['--wallpaper-brightness'])).toBeGreaterThanOrEqual(0.35)
  })
})

describe('预设与手动调节各自记忆', () => {
  test('旧配置未选预设或预设失效时均渲染清透，原滑杆和图片引用保留', () => {
    const root = createFakeRoot()
    const old = wallpaper({ custom: undefined, revealSidebar: 11, blur: 49 })
    applyWallpaperToDOM(old, DATA_URL)
    expect(root.dataset.wallpaperSurface).toBe('clear')
    const image = root.vars['--wallpaper-image']
    const defaults = { ...root.vars }
    for (const preset of ['frosted', 'vivid', 'clear'] as const) {
      const next = { ...old, preset }
      applyWallpaperAdjustments(next)
      expect(root.dataset.wallpaperSurface).toBe(preset)
      expect(root.vars['--wallpaper-image']).toBe(image)
      expect(next.blur).toBe(49)
      expect(next.revealSidebar).toBe(11)
    }
    expect(root.vars).toEqual(defaults)
    const unknown = { ...old, preset: 'unknown' as 'clear' }
    expect(wallpaperSurface(unknown)).toBe('clear')
    applyWallpaperAdjustments(unknown)
    expect(root.vars).toEqual(defaults)
  })

  test('已有精调切回清透后，分区、输入框跟随、模糊和压暗均保持原来的效果', () => {
    const root = createFakeRoot()
    const tuned = wallpaper({
      preset: 'clear', customPreset: 'clear', reveal: 76, revealSidebar: 38, revealChat: 66, revealRight: 37, blur: 5, dim: 15,
    })
    applyWallpaperToDOM(tuned, DATA_URL)
    const manual = { ...root.vars }
    expect(root.dataset.wallpaperCustom).toBe('true')
    applyWallpaperAdjustments({ ...tuned, custom: false, revealInput: 85, dim: 0, blur: 0, revealChat: 99 })
    expect(root.dataset.wallpaperCustom).toBeUndefined()
    expect(root.dataset.wallpaperSurface).toBe('clear')
    expect(root.vars).toEqual(manual)
    expect(root.vars['--surface-alpha-input']).toBeUndefined()
  })

  test('三档共用精调的压暗量，高透和模糊在清透两侧等幅改变各区透出，柔焦依次增加', () => {
    const root = createFakeRoot()
    const sample = (preset: 'clear' | 'vivid' | 'frosted') => {
      applyWallpaperAdjustments(wallpaper({ custom: false, preset, blur: 85, revealInput: 8 }))
      return { ...root.vars }
    }
    const frosted = sample('frosted')
    const clear = sample('clear')
    const vivid = sample('vivid')
    expect(clear['--wallpaper-blur']).toBe('1.2px')
    expect(vivid['--wallpaper-blur']).toBe('0.48px')
    expect(frosted['--wallpaper-blur']).toBe('2.4px')
    expect(clear['--surface-alpha-chat']).toBe('0.38')
    for (const key of ['--surface-alpha-master', '--surface-alpha-sidebar', '--surface-alpha-chat', '--surface-alpha-right']) {
      expect(Number(frosted[key])).toBeGreaterThan(Number(clear[key]))
      expect(Number(clear[key])).toBeGreaterThan(Number(vivid[key]))
      expect((Number(frosted[key]) + Number(vivid[key])) / 2).toBeCloseTo(Number(clear[key]), 2)
    }
    for (const vars of [frosted, clear, vivid]) {
      expect(vars['--surface-alpha-input']).toBeUndefined()
      expect(vars['--wallpaper-brightness']).toBe('0.9025')
    }
  })

  test('自定义模糊为零时切换三种基础效果，仍不施加任何底图模糊和压暗', () => {
    const root = createFakeRoot()
    for (const customPreset of ['clear', 'vivid', 'frosted'] as const) {
      applyWallpaperAdjustments(wallpaper({ customPreset, blur: 0, dim: 0, revealChat: 90 }))
      expect(root.dataset.wallpaperSurface).toBe(customPreset)
      expect(root.vars['--wallpaper-blur']).toBe('0px')
      expect(root.vars['--wallpaper-brightness']).toBe('1')
      expect(root.vars['--surface-alpha-chat']).toBe('0.154')
    }
  })

  test('自定义保留材质和单独的输入框值，跟随对话区、回预设与停用都不残留覆盖', () => {
    const root = createFakeRoot()
    const next = wallpaper({ preset: 'clear', customPreset: 'vivid', revealChat: 50, revealInput: 80 })
    applyWallpaperToDOM(next, DATA_URL)
    expect(root.dataset.wallpaperSurface).toBe('vivid')
    expect(root.vars['--surface-alpha-input']).toBe('0.248')
    expect(root.vars['--surface-alpha-chat']).toBe('0.53')
    applyWallpaperAdjustments({ ...next, revealInput: undefined })
    expect(root.vars['--surface-alpha-input']).toBeUndefined()
    applyWallpaperAdjustments({ ...next, custom: false })
    expect(root.dataset.wallpaperSurface).toBe('clear')
    expect(root.vars['--surface-alpha-input']).toBeUndefined()
    expect(wallpaperLevels(next)).toEqual(next)
    applyWallpaperToDOM(next, null)
    expect(root.dataset.wallpaperSurface).toBeUndefined()
    expect(root.vars['--wallpaper-image']).toBeUndefined()
  })
})

describe('本地壁纸切换与保存', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else Reflect.deleteProperty(globalThis, 'window')
    applyWallpaperToDOM(undefined, null)
  })

  function setup(initial: WallpaperSettings, options: { missing?: boolean; cancel?: boolean; fail?: boolean } = {}) {
    const root = createFakeRoot()
    const store = createStore()
    const events: string[] = []
    let saved = initial
    const electronAPI = {
      getSettings: async () => ({ wallpaper: saved }),
      readWallpaper: async (file: string) => {
        events.push('读取 ' + file)
        return options.missing ? null : DATA_URL
      },
      pickWallpaper: async () => {
        events.push('选图')
        return options.cancel ? { cancelled: true } : { fileName: 'new.png', dataUrl: DATA_URL, cancelled: false }
      },
      deleteWallpaper: async (file: string) => { events.push('删除 ' + file) },
      updateSettings: async ({ wallpaper }: { wallpaper: WallpaperSettings }) => {
        events.push('保存')
        if (options.fail) throw new Error('无法写入')
        saved = wallpaper
        return { wallpaper }
      },
    }
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { electronAPI } })
    const start = () => initializeWallpaper(value => store.set(wallpaperAtom, value), url => store.set(wallpaperDataUrlAtom, url))
    return { store, root, events, start }
  }

  test('旧配置停用后重启，再次启用读回原图，未单设区域仍跟随整体', async () => {
    const old = { enabled: false, fileName: 'old.png', reveal: 65, dim: 7, blur: 8 }
    const { store, root, events, start } = setup(old)
    await start()
    expect(events).toEqual([])
    await store.set(changeWallpaperImageAtom, 'enable')
    expect(events).toEqual(['读取 old.png', '保存'])
    expect(root.dataset.wallpaperSurface).toBe('clear')
    await store.set(adjustWallpaperAtom, { custom: true, customPreset: 'vivid', revealInput: 81 })
    await store.set(adjustWallpaperAtom, { custom: false, preset: 'frosted' })
    await start()
    expect(root.dataset.wallpaperSurface).toBe('frosted')
    await store.set(adjustWallpaperAtom, { custom: true })
    expect(root.dataset.wallpaperSurface).toBe('vivid')
    expect(root.vars['--surface-alpha-sidebar']).toBeUndefined()
    expect(root.vars['--surface-alpha-chat']).toBeUndefined()
    expect(root.vars['--surface-alpha-input']).toBe('0.239')
    expect(store.get(wallpaperAtom).reveal).toBe(65)
  })

  test('旧图缺失时回到普通界面，重选取消仍保留文件名和偏好', async () => {
    const old = wallpaper({ fileName: 'missing.png', classicBlue: true })
    const { store, events, start } = setup(old, { missing: true, cancel: true })
    await start()
    expect(store.get(wallpaperActiveAtom)).toBe(false)
    expect(await store.set(changeWallpaperImageAtom, 'enable')).toBe(false)
    expect(events).toEqual(['读取 missing.png', '读取 missing.png', '选图'])
    expect(store.get(wallpaperAtom)).toEqual(old)
  })

  test('更换与清除都在保存成功后才释放上一张图', async () => {
    const { store, events, start } = setup(wallpaper({ fileName: 'old.png' }))
    await start()
    await store.set(changeWallpaperImageAtom, 'pick')
    await store.set(changeWallpaperImageAtom, 'clear')
    expect(events).toEqual(['读取 old.png', '选图', '保存', '删除 old.png', '保存', '删除 new.png'])
    expect(store.get(wallpaperActiveAtom)).toBe(false)
    expect(store.get(wallpaperDataUrlAtom)).toBeNull()
  })

  test('磁盘写入失败，恢复画面和选择，更换或清除都不删除旧图', async () => {
    const old = wallpaper({ fileName: 'old.png', customPreset: 'vivid' })
    const { store, root, events, start } = setup(old, { fail: true })
    await start()
    await expect(store.set(adjustWallpaperAtom, { custom: false })).rejects.toThrow('无法写入')
    await expect(store.set(changeWallpaperImageAtom, 'pick')).rejects.toThrow('无法写入')
    await expect(store.set(changeWallpaperImageAtom, 'clear')).rejects.toThrow('无法写入')
    expect(events.some(event => event.startsWith('删除'))).toBe(false)
    expect(store.get(wallpaperAtom)).toEqual(old)
    expect(root.dataset.wallpaperSurface).toBe('vivid')
    expect(store.get(wallpaperActiveAtom)).toBe(true)
  })
})
