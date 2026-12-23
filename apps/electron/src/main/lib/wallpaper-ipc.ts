/**
 * 壁纸 IPC 通道（本地改版）
 *
 * 通道名沿用字面量写法（与应用更新模块此前的做法一致），避免为一个功能改动
 * 共享层的通道常量表。
 */

import { ipcMain } from 'electron'
import { getSettings } from './settings-service'
import { deleteWallpaperFile, pickAndSaveWallpaper, readWallpaperDataUrl } from './wallpaper-service'

export const WALLPAPER_IPC_CHANNELS = {
  PICK: 'wallpaper:pick',
  READ: 'wallpaper:read',
  DELETE: 'wallpaper:delete',
} as const

export interface WallpaperPickIpcResult {
  cancelled: boolean
  fileName?: string
  dataUrl?: string
  error?: string
}

export function registerWallpaperIpc(): void {
  ipcMain.handle(WALLPAPER_IPC_CHANNELS.PICK, async (): Promise<WallpaperPickIpcResult> => {
    try {
      const picked = await pickAndSaveWallpaper(getSettings().wallpaper?.fileName)
      if (!picked) return { cancelled: true }
      return { cancelled: false, fileName: picked.fileName, dataUrl: picked.dataUrl }
    } catch (error) {
      console.error('[壁纸] 选择或保存壁纸失败:', error)
      return { cancelled: true, error: error instanceof Error ? error.message : String(error) }
    }
  })

  // 图片字节不落 localStorage，每次启动由主进程从受管目录重新读出，避免大图静默丢失
  ipcMain.handle(WALLPAPER_IPC_CHANNELS.READ, (_event, fileName: unknown): string | null => {
    if (typeof fileName !== 'string') return null
    try {
      return readWallpaperDataUrl(fileName)
    } catch (error) {
      console.error('[壁纸] 读取壁纸失败:', error)
      return null
    }
  })

  ipcMain.handle(WALLPAPER_IPC_CHANNELS.DELETE, (_event, fileName: unknown): void => {
    if (typeof fileName !== 'string') return
    deleteWallpaperFile(fileName)
  })
}
