import { atom } from 'jotai'
import type { WallpaperSettings } from '../../types'
import { applyWallpaperAdjustments, applyWallpaperToDOM, PRESET_LEVELS } from '@/lib/wallpaper'

/** 新用户从清透开始微调。读取旧配置时不把未单设的区域变成固定值。 */
export const DEFAULT_WALLPAPER: WallpaperSettings = { enabled: false, ...PRESET_LEVELS }
export const wallpaperAtom = atom<WallpaperSettings>(DEFAULT_WALLPAPER)
export const wallpaperDataUrlAtom = atom<string | null>(null)
export const wallpaperActiveAtom = atom((get) => get(wallpaperAtom).enabled && !!get(wallpaperDataUrlAtom))

/** 图片仅在内存中使用。保留旧设置中的文件名和各区域调节量，不在启动时写配置。 */
export async function initializeWallpaper(
  setSettings: (settings: WallpaperSettings) => void,
  setDataUrl: (dataUrl: string | null) => void,
): Promise<void> {
  let settings = DEFAULT_WALLPAPER
  let dataUrl: string | null = null
  try {
    const stored: Partial<WallpaperSettings> | undefined = (await window.electronAPI.getSettings()).wallpaper
    if (stored) settings = { enabled: false, reveal: 55, blur: 30, dim: 25, ...stored }
    if (settings.enabled && settings.fileName) dataUrl = await window.electronAPI.readWallpaper(settings.fileName)
  } catch (error) {
    console.error('[壁纸] 读取失败:', error)
  }
  setSettings(settings)
  setDataUrl(dataUrl)
  applyWallpaperToDOM(settings, dataUrl)
}

/** 预设、分区和经典蓝立即生效。异步写入失败时，只回滚仍属于本次操作的状态。 */
export const adjustWallpaperAtom = atom(null, async (get, set, changes: Partial<WallpaperSettings>) => {
  const previous = get(wallpaperAtom)
  const next = { ...previous, ...changes }
  set(wallpaperAtom, next)
  if (get(wallpaperActiveAtom)) applyWallpaperAdjustments(next)
  try {
    await window.electronAPI.updateSettings({ wallpaper: next })
  } catch (error) {
    if (get(wallpaperAtom) !== next) return
    set(wallpaperAtom, previous)
    if (get(wallpaperActiveAtom)) applyWallpaperAdjustments(previous)
    throw error
  }
})

type ImageAction = 'pick' | 'enable' | 'disable' | 'clear'

/** 先提交新文件引用再清理旧图。停用保留文件，重新启用优先复用本地图片。 */
export const changeWallpaperImageAtom = atom(null, async (get, set, action: ImageAction) => {
  const api = window.electronAPI
  let dataUrl = get(wallpaperDataUrlAtom)
  let fileName = get(wallpaperAtom).fileName
  if (action === 'enable' && !dataUrl && fileName) dataUrl = await api.readWallpaper(fileName)
  if (action === 'pick' || (action === 'enable' && !dataUrl)) {
    const picked = await api.pickWallpaper()
    if (picked.error) throw new Error(picked.error)
    if (picked.cancelled || !picked.fileName || !picked.dataUrl) return false
    fileName = picked.fileName
    dataUrl = picked.dataUrl
  }
  if (action === 'clear') {
    fileName = undefined
    dataUrl = null
  }

  const current = get(wallpaperAtom)
  const next = { ...current, enabled: action === 'pick' || action === 'enable', fileName }
  await api.updateSettings({ wallpaper: next })
  set(wallpaperAtom, next)
  set(wallpaperDataUrlAtom, dataUrl)
  applyWallpaperToDOM(next, dataUrl)
  if (current.fileName && current.fileName !== fileName) {
    await api.deleteWallpaper(current.fileName).catch(() => undefined)
  }
  return true
})
