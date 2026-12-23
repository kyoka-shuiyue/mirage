import { atom } from 'jotai'
import { PALETTES, THEME_STYLES, type Palette, type ThemeMode, type ThemeStyle, type WallpaperSettings } from '../../types'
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

/** 旧主题按原来的明暗和色系显示。仅当用户自己改色时才保存新 ID。 */
export function resolveAppearance(mode: ThemeMode, style: ThemeStyle): { mode: Exclude<ThemeMode, 'special'>; palette: Palette } {
  if (mode !== 'special') return { mode, palette: Object.hasOwn(PALETTES, style) ? style as Palette : 'tide' }
  const palette = /^(forest|terminal)-/.test(style) ? 'pine'
    : style === 'slate-light' ? 'clay' : style === 'slate-dark' ? 'iris' : 'tide'
  return { mode: style.endsWith('-light') ? 'light' : 'dark', palette }
}

export const themeModeAtom = atom<ThemeMode>(modeOf(readCached(modeKey)))
export const themeStyleAtom = atom<ThemeStyle>(styleOf(readCached(styleKey)))
export const systemIsDarkAtom = atom(typeof matchMedia === 'undefined' || matchMedia('(prefers-color-scheme: dark)').matches)
export const resolvedThemeAtom = atom((get) => {
  const { mode } = resolveAppearance(get(themeModeAtom), get(themeStyleAtom))
  return mode === 'system' ? (get(systemIsDarkAtom) ? 'dark' : 'light') : mode
})

/** 仅决定浅色玻璃的材质和反射色。窗口布局与配色、壁纸及明暗状态无关。 */
export const lightWorkbenchPaletteAtom = atom((get) => {
  if (get(resolvedThemeAtom) === 'dark') return null
  if (get(wallpaperActiveAtom)) return 'tide'
  const { palette } = resolveAppearance(get(themeModeAtom), get(themeStyleAtom))
  return palette === 'ocean' ? 'tide' : palette
})

function isOcean(style: ThemeStyle): boolean {
  return style === 'ocean-light' || style === 'ocean-dark'
}

/** 旧版蓝色只在没有明确选择时继承，允许用户在保留旧主题 ID 的同时关闭它。 */
export const classicBlueAtom = atom((get) => get(wallpaperAtom).classicBlue
  ?? (get(themeModeAtom) === 'special' && isOcean(get(themeStyleAtom))))

/** 配色卡与工作台共用当前配色。壁纸保留旧版经典蓝偏好，普通界面另存。 */
export const wallpaperPaletteAtom = atom((get): Palette | null => {
  if (!get(wallpaperActiveAtom)) return null
  if (get(classicBlueAtom)) return 'ocean'
  const saved = get(wallpaperAtom).palette
  if (saved && Object.hasOwn(PALETTES, saved)) return saved
  return get(themeModeAtom) === 'special'
    ? resolveAppearance('special', get(themeStyleAtom)).palette
    : 'tide'
})

export const wallpaperStyleAtom = atom((get) => {
  if (!get(wallpaperActiveAtom)) return null
  if (get(classicBlueAtom)) return get(resolvedThemeAtom) === 'dark' ? 'ocean-dark' : 'ocean-light'
  if (get(wallpaperAtom).palette) return null
  const style = get(themeStyleAtom)
  return get(themeModeAtom) === 'special' && !isOcean(style) ? style : null
})

export function applyThemeToDOM(
  themeMode: ThemeMode, style: ThemeStyle = 'default', systemDark = true,
  wallpaperStyle: ThemeStyle | null = null, wallpaperPalette: Palette | null = null,
): void {
  const html = document.documentElement
  const { mode, palette } = resolveAppearance(themeMode, style)
  if (html.dataset.palette !== palette) html.dataset.palette = palette
  if (wallpaperPalette && !wallpaperStyle) html.dataset.wallpaperPalette = wallpaperPalette
  else delete html.dataset.wallpaperPalette
  html.classList.toggle('dark', mode === 'system' ? systemDark : mode === 'dark')
  // 旧版壁纸沿用原底色与控件，独立于普通配色。
  for (const id of THEME_STYLES) {
    if (id !== 'default' && !Object.hasOwn(PALETTES, id)) html.classList.toggle('theme-' + id, id === wallpaperStyle)
  }
}

export async function initializeTheme(
  setMode: (mode: ThemeMode) => void,
  setSystemDark: (dark: boolean) => void,
  setStyle: (style: ThemeStyle) => void,
): Promise<() => void> {
  const sync = (value: { themeMode: string; themeStyle?: string }): void => {
    const mode = modeOf(value.themeMode)
    const style = styleOf(value.themeStyle)
    setMode(mode)
    setStyle(style)
    cacheTheme(mode, style)
  }
  const [settings, dark] = await Promise.all([window.electronAPI.getSettings(), window.electronAPI.getSystemTheme()])
  sync(settings)
  setSystemDark(dark)
  const offSystem = window.electronAPI.onSystemThemeChanged(setSystemDark)
  const offTheme = window.electronAPI.onThemeSettingsChanged(sync)
  return () => { offSystem(); offTheme() }
}

/** 配色与明暗一次提交，避免跨窗口收到两次不完整的主题。 */
export async function saveTheme(themeMode: ThemeMode, themeStyle: ThemeStyle, wallpaper?: WallpaperSettings): Promise<void> {
  await window.electronAPI.updateSettings({ themeMode, themeStyle, ...(wallpaper && { wallpaper }) })
  cacheTheme(themeMode, themeStyle)
}
