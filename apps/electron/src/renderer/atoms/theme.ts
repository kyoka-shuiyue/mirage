import { atom } from 'jotai'
import { PALETTE_MODES, PALETTES, THEME_STYLES, WALLPAPER_BASES, type Palette, type WallpaperBase, type ThemeMode, type ThemeStyle, type WallpaperSettings } from '../../types'
import { wallpaperActiveAtom, wallpaperAtom } from './wallpaper'

const modeKey = 'proma-theme-mode'
const styleKey = 'proma-theme-style'

function readCached(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}

function modeOf(value: string | null): ThemeMode {
  return value === 'light' || value === 'system' || value === 'special' ? value : 'dark'
}

function styleOf(value?: string | null): ThemeStyle {
  return THEME_STYLES.find(style => style === value) ?? 'default'
}

function cacheTheme(mode: ThemeMode, style: ThemeStyle): void {
  try {
    localStorage.setItem(modeKey, mode)
    localStorage.setItem(styleKey, style)
  } catch { /* 缓存只用于首帧，以主进程设置为准。 */ }
}

/** 明暗只用于识别没有色板 ID 的早期设置。已保存的色板始终优先。 */
export function resolveAppearance(mode: ThemeMode, style: ThemeStyle) {
  const palette: Palette = Object.hasOwn(PALETTES, style) ? style as Palette
    : style === 'iris' || style === 'slate-dark' ? 'obsidian'
    : style === 'ocean-light' || style === 'ocean-dark' ? 'ocean'
    : /^(forest|terminal)-/.test(style) ? 'pine'
    : style === 'slate-light' ? 'clay'
    : mode === 'dark' ? 'obsidian' : 'tide'
  return { palette, mode: PALETTE_MODES[palette] }
}

export const themeModeAtom = atom<ThemeMode>(modeOf(readCached(modeKey)))
export const themeStyleAtom = atom<ThemeStyle>(styleOf(readCached(styleKey)))
/** 只在当前窗口试色。绝不写入首帧缓存，也不通知其他窗口。 */
export const palettePreviewAtom = atom<Palette | WallpaperBase | null>(null)

/** 显式关闭经典蓝时，不能让旧的 ocean-* 风格再把它打开。 */
export const classicBlueAtom = atom((get) => get(wallpaperAtom).classicBlue
  ?? (get(themeModeAtom) === 'special' && resolveAppearance('special', get(themeStyleAtom)).palette === 'ocean'))

/** 兼容旧底色。历史设置在用户主动换底色前保留原值。 */
export function wallpaperBaseFor(saved: WallpaperSettings['palette']): Exclude<WallpaperBase, 'ocean'> {
  if (saved === 'iris' || saved === 'obsidian' || saved === 'carbon' || saved === 'graphite') return 'graphite'
  if (saved === 'pine' || saved === 'clay') return saved
  return 'tide'
}

export const wallpaperPaletteAtom = atom((get): WallpaperBase | null => {
  if (!get(wallpaperActiveAtom)) return null
  if (get(classicBlueAtom)) return 'ocean'
  const saved = get(wallpaperAtom).palette
  if (saved || get(themeModeAtom) !== 'special') return wallpaperBaseFor(saved)
  const { palette } = resolveAppearance('special', get(themeStyleAtom))
  return palette === 'ocean' || palette === 'vellum' ? 'tide' : wallpaperBaseFor(palette)
})

/** 同名的旧 ID 也必须经所属目录解析，例如松间是深色主题，松枝绿是浅色壁纸底色。 */
export const displayedThemeAtom = atom((get) => {
  const original = resolveAppearance(get(themeModeAtom), get(themeStyleAtom)).palette
  const wallpaper = get(wallpaperPaletteAtom)
  const preview = get(palettePreviewAtom)
  const style = !wallpaper && preview && preview !== 'graphite' ? preview : original
  const wallpaperPalette = wallpaper && preview && Object.hasOwn(WALLPAPER_BASES, preview)
    ? preview as WallpaperBase : wallpaper
  const wallpaperStyle = wallpaperPalette === 'ocean' ? 'ocean-light' as const : null
  const mode = wallpaperPalette ? (wallpaperPalette === 'graphite' ? 'dark' : 'light') : PALETTE_MODES[style]
  return { mode, style, wallpaperPalette, wallpaperStyle } as const
})

export const resolvedThemeAtom = atom((get) => get(displayedThemeAtom).mode)
export const wallpaperStyleAtom = atom((get) => get(displayedThemeAtom).wallpaperStyle)

export const lightWorkbenchPaletteAtom = atom((get) => {
  const { mode, style, wallpaperPalette } = get(displayedThemeAtom)
  if (mode === 'dark') return null
  return wallpaperPalette ? 'tide' : style
})

export function applyThemeToDOM({ mode, style, wallpaperPalette, wallpaperStyle }: {
  mode: 'light' | 'dark'
  style: Palette
  wallpaperPalette: WallpaperBase | null
  wallpaperStyle: 'ocean-light' | null
}): void {
  const html = document.documentElement
  if (html.dataset.palette !== style) html.dataset.palette = style
  if (wallpaperPalette && !wallpaperStyle) html.dataset.wallpaperPalette = wallpaperPalette
  else delete html.dataset.wallpaperPalette
  html.classList.toggle('dark', mode === 'dark')
  html.classList.toggle('theme-ocean-light', wallpaperStyle === 'ocean-light')
}

export async function initializeTheme(
  setMode: (mode: ThemeMode) => void,
  setStyle: (style: ThemeStyle) => void,
): Promise<() => void> {
  const sync = (value: { themeMode: string; themeStyle?: string }): void => {
    const mode = modeOf(value.themeMode)
    const style = styleOf(value.themeStyle)
    setMode(mode)
    setStyle(style)
    cacheTheme(mode, style)
  }
  sync(await window.electronAPI.getSettings())
  return window.electronAPI.onThemeSettingsChanged(sync)
}

/** 与旧窗口兼容，一次保存配色和它唯一的明暗值。 */
export async function saveTheme(themeStyle: Palette, wallpaper?: WallpaperSettings): Promise<void> {
  const themeMode = PALETTE_MODES[themeStyle]
  await window.electronAPI.updateSettings({ themeMode, themeStyle, ...(wallpaper && { wallpaper }) })
  cacheTheme(themeMode, themeStyle)
}
