import type { WallpaperPreset, WallpaperSettings } from '../../types'

type WallpaperLevels = Pick<WallpaperSettings,
  'reveal' | 'revealSidebar' | 'revealChat' | 'revealInput' | 'revealRight' | 'blur' | 'dim'>

/** 清透沿用原精调的分区差值。其他档位只改变透出和柔焦，不随透出提高亮度。 */
function presetLevels(offset: number, blur: number): WallpaperLevels {
  return {
    reveal: 76 + offset,
    revealSidebar: 38 + offset,
    revealChat: 66 + offset,
    revealRight: 37 + offset,
    blur,
    dim: 15,
  }
}

export const WALLPAPER_PRESETS = [
  { value: 'clear', label: '清透', hint: '推荐', levels: presetLevels(0, 5) },
  { value: 'vivid', label: '高透', hint: '突出原图', levels: presetLevels(7, 2) },
  { value: 'frosted', label: '模糊', hint: '柔焦', levels: presetLevels(-7, 10) },
] as const

const defaultPreset = WALLPAPER_PRESETS[0]
export const PRESET_LEVELS = defaultPreset.levels

function resolvePreset(id?: WallpaperPreset): typeof WALLPAPER_PRESETS[number] {
  return WALLPAPER_PRESETS.find(option => option.value === id) ?? defaultPreset
}

export function wallpaperSurface(settings: WallpaperSettings): WallpaperPreset {
  const id = settings.custom ? settings.customPreset ?? settings.preset : settings.preset
  return resolvePreset(id).value
}

export function wallpaperLevels(settings: WallpaperSettings): WallpaperSettings {
  return settings.custom ? settings : { ...settings, ...resolvePreset(settings.preset).levels, revealInput: undefined }
}

function percent(value: number): number {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0
}

/** 即使透出拉满也保留 6% 的阅读底色。 */
function surfaceAlpha(reveal: number): string {
  return String(Number((1 - percent(reveal) * .0094).toFixed(3)))
}

function regionAlpha(value?: number): string | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? surfaceAlpha(value) : undefined
}

export function wallpaperVariables(levels: WallpaperLevels | null): Record<`--${string}`, string | undefined> {
  const alpha = levels ? surfaceAlpha(levels.reveal) : '1'
  return {
    '--surface-alpha': alpha,
    '--surface-alpha-master': alpha,
    '--surface-alpha-sidebar': regionAlpha(levels?.revealSidebar),
    '--surface-alpha-chat': regionAlpha(levels?.revealChat),
    '--surface-alpha-input': regionAlpha(levels?.revealInput),
    '--surface-alpha-right': regionAlpha(levels?.revealRight),
    '--wallpaper-blur': levels ? Number((percent(levels.blur) * .24).toFixed(2)) + 'px' : undefined,
    '--wallpaper-brightness': levels ? String(1 - percent(levels.dim) * .0065) : undefined,
  }
}

/** 滑动期间只更新数值，不重复传输、解析或赋值整张壁纸。 */
export function applyWallpaperAdjustments(settings: WallpaperSettings | null): void {
  const root = document.documentElement
  const levels = settings && wallpaperLevels(settings)
  for (const [name, value] of Object.entries(wallpaperVariables(levels))) {
    if (value === undefined) root.style.removeProperty(name)
    else root.style.setProperty(name, value)
  }
  if (!levels) {
    delete root.dataset.wallpaperSurface
    delete root.dataset.wallpaperCustom
    return
  }
  const surface = wallpaperSurface(levels)
  if (root.dataset.wallpaperSurface !== surface) root.dataset.wallpaperSurface = surface
  if (levels.custom && !root.dataset.wallpaperCustom) root.dataset.wallpaperCustom = 'true'
  if (!levels.custom) delete root.dataset.wallpaperCustom
}

// 大图直接写入根 CSS 变量会让整个文档在每次拖动时反复解析数 MB 的字符串。
// 每个渲染窗口仅保留一条本地对象 URL，换图和停用时释放。
let imageUrl: string | undefined

function createImageUrl(dataUrl: string): string {
  const comma = dataUrl.indexOf(',')
  const type = dataUrl.slice(5, dataUrl.indexOf(';'))
  const binary = atob(dataUrl.slice(comma + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return URL.createObjectURL(new Blob([bytes], { type }))
}

export function applyWallpaperToDOM(settings: WallpaperSettings | undefined, dataUrl: string | null): void {
  const root = document.documentElement
  const previous = imageUrl
  imageUrl = settings?.enabled && dataUrl ? createImageUrl(dataUrl) : undefined
  if (imageUrl) {
    root.classList.add('proma-wallpaper-active')
    root.style.setProperty('--wallpaper-image', `url("${imageUrl}")`)
  } else {
    root.classList.remove('proma-wallpaper-active')
    root.style.removeProperty('--wallpaper-image')
  }
  if (previous) URL.revokeObjectURL(previous)
  applyWallpaperAdjustments(imageUrl && settings ? settings : null)
}
