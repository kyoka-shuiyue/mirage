/**
 * 壁纸服务（本地改版）
 *
 * 用户选择的图片复制到 ~/.proma/wallpaper/ 下，settings.json 里只存这个受管
 * 目录内的相对路径；渲染层拿到的是一次性读出的 data URL，不落 localStorage，
 * 避免大图写入配额超限后被静默丢弃。
 */

import { dialog } from 'electron'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { basename, extname, join, resolve, sep } from 'node:path'
import { getConfigDir } from './config-paths'

/** 壁纸文件上限：明显超过屏幕需要量的文件直接拒绝，不读进内存 */
const MAX_WALLPAPER_BYTES = 24 * 1024 * 1024

const ALLOWED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp'])

const MIME_BY_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
}

export interface WallpaperPickResult {
  /** 相对受管壁纸目录的文件名，写进 settings.json */
  fileName: string
  /** 供渲染层直接用于 background-image 的 data URL */
  dataUrl: string
}

function getWallpaperDir(): string {
  const dir = join(getConfigDir(), 'wallpaper')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * 把 settings 里存的文件名解析成受管目录内的真实路径。
 *
 * settings.json 可被外部进程改写，因此这里拒绝绝对路径、目录穿越，并对
 * 已存在的结果做 realpath 校验，确保最终仍落在壁纸目录内。
 */
function resolveManagedWallpaperPath(fileName: string): string | null {
  if (!fileName || fileName.length > 255) return null
  if (fileName !== basename(fileName)) return null
  const dir = getWallpaperDir()
  const candidate = resolve(dir, fileName)
  if (!candidate.startsWith(dir + sep)) return null
  if (!existsSync(candidate)) return null
  if (!statSync(candidate).isFile()) return null
  const real = realpathSync(candidate)
  const realDir = existsSync(dir) ? realpathSync(dir) : dir
  if (real !== realDir && !real.startsWith(realDir + sep)) return null
  return real
}

function toDataUrl(filePath: string): string | null {
  const mime = MIME_BY_EXTENSION[extname(filePath).toLowerCase()]
  if (!mime) return null
  if (statSync(filePath).size > MAX_WALLPAPER_BYTES) return null
  return `data:${mime};base64,${readFileSync(filePath).toString('base64')}`
}

/**
 * 弹出系统文件选择框并把图片复制进受管目录。
 *
 * 用户取消时返回 null，不改动已有壁纸。
 */
export async function pickAndSaveWallpaper(currentFile?: string): Promise<WallpaperPickResult | null> {
  const options: Electron.OpenDialogOptions = {
    title: '选择壁纸图片',
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp'] }],
  }
  const outcome = await dialog.showOpenDialog(options)
  if (outcome.canceled || outcome.filePaths.length === 0) return null

  const source = outcome.filePaths[0]
  if (!source || !existsSync(source) || !statSync(source).isFile()) return null
  const extension = extname(source).toLowerCase()
  if (!ALLOWED_EXTENSIONS.has(extension)) return null
  if (statSync(source).size > MAX_WALLPAPER_BYTES) return null

  const digest = createHash('sha256').update(readFileSync(source)).digest('hex').slice(0, 16)
  const fileName = `${digest}${extension}`
  const target = join(getWallpaperDir(), fileName)
  if (!existsSync(target)) copyFileSync(source, target)

  // 新配置提交前保留正在使用的图片，避免保存失败后重启丢图。
  for (const entry of readdirSync(getWallpaperDir())) {
    if (entry === fileName || entry === currentFile) continue
    try {
      rmSync(join(getWallpaperDir(), entry), { force: true })
    } catch (error) {
      console.warn(`[壁纸] 旧壁纸清理失败，已跳过: ${entry}`, error)
    }
  }

  const dataUrl = toDataUrl(target)
  return dataUrl ? { fileName, dataUrl } : null
}

/** 按 settings 里存的文件名读出 data URL；文件缺失或不合法时返回 null */
export function readWallpaperDataUrl(fileName: string | undefined): string | null {
  if (!fileName) return null
  const filePath = resolveManagedWallpaperPath(fileName)
  if (!filePath) return null
  const dataUrl = toDataUrl(filePath)
  if (!dataUrl) console.warn(`[壁纸] 文件超出大小或类型不受支持，已忽略: ${fileName}`)
  return dataUrl
}

/** 删除受管壁纸文件；设置项由调用方负责清理 */
export function deleteWallpaperFile(fileName: string | undefined): void {
  if (!fileName) return
  const filePath = resolveManagedWallpaperPath(fileName)
  if (!filePath) return
  try {
    rmSync(filePath, { force: true })
  } catch (error) {
    console.warn(`[壁纸] 删除失败，已跳过: ${fileName}`, error)
  }
}
