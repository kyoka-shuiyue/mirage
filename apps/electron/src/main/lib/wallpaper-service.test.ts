/**
 * 壁纸服务的读写删与路径校验测试（本地改版）
 *
 * settings.json 可被外部进程改写，因此文件名解析是唯一的安全边界；
 * 换图时还会删受管目录里的旧文件，删除范围必须关在目录内。
 */

import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'
import { getConfigDirName } from './config-paths'

type Wallpaper = typeof import('./wallpaper-service')

let wallpaper: Wallpaper
let tempHome: string
let outsideDir: string
const originalHome = process.env.HOME
const originalPromaDev = process.env.PROMA_DEV
// 配置目录名由改版身份决定（见 config-paths），测试从代码派生而不是写死 .proma
const configDirName = getConfigDirName()

/** 每次调用换一个返回值的假对话框，用来模拟选图与取消 */
let nextDialogResult: { canceled: boolean; filePaths: string[] } = { canceled: true, filePaths: [] }

mock.module('electron', () => ({
  app: {
    isPackaged: true,
    getPath: () => join(process.env.HOME ?? tempHome, 'AppData'),
  },
  BrowserWindow: class {},
  clipboard: {},
  dialog: {
    showOpenDialog: async () => nextDialogResult,
  },
  nativeImage: { createFromPath: () => ({}) },
  nativeTheme: {},
  powerMonitor: {},
  powerSaveBlocker: {},
  screen: {},
  shell: {},
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString('utf-8'),
  },
}))

mock.module('node:os', () => ({
  ...os,
  homedir: () => tempHome,
}))

const managedDir = (): string => join(tempHome, configDirName, 'wallpaper')

/** 一张"够小但是合法命名"的假 PNG：内容不需要能被解码，服务只看扩展名与字节 */
function writeFakePng(path: string, marker: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from(marker, 'utf-8')]))
}

beforeAll(async () => {
  tempHome = mkdtempSync(join(os.tmpdir(), 'proma-wallpaper-'))
  outsideDir = mkdtempSync(join(os.tmpdir(), 'proma-wallpaper-outside-'))
  process.env.HOME = tempHome
  process.env.PROMA_DEV = '0'
  wallpaper = await import('./wallpaper-service')
})

afterAll(() => {
  rmSync(tempHome, { recursive: true, force: true })
  rmSync(outsideDir, { recursive: true, force: true })
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  if (originalPromaDev === undefined) delete process.env.PROMA_DEV
  else process.env.PROMA_DEV = originalPromaDev
})

describe('读取壁纸文件名的安全边界', () => {
  test('Given 没有配置壁纸 When 读取 Then 返回 null', () => {
    expect(wallpaper.readWallpaperDataUrl(undefined)).toBeNull()
    expect(wallpaper.readWallpaperDataUrl('')).toBeNull()
  })

  test('Given 目录穿越的路径 When 读取 Then 拒绝，且不读出目录外的文件', () => {
    writeFakePng(join(tempHome, configDirName, 'sneaky.png'), 'outside-the-managed-dir')
    for (const evil of ['..\\sneaky.png', '../sneaky.png', '..%2Fsneaky.png', '..\\..\\settings.json']) {
      expect(wallpaper.readWallpaperDataUrl(evil), evil).toBeNull()
    }
  })

  test('Given 绝对路径 When 读取 Then 拒绝', () => {
    const target = join(outsideDir, 'elsewhere.png')
    writeFakePng(target, 'anywhere-on-disk')
    expect(wallpaper.readWallpaperDataUrl(target)).toBeNull()
  })

  test('Given 指向不存在文件的合法文件名 When 读取 Then 返回 null 不抛错', () => {
    expect(wallpaper.readWallpaperDataUrl('missing.png')).toBeNull()
  })

  test('Given 受管目录里的真实图片 When 读取 Then 得到带正确 MIME 的 data URL', () => {
    const dir = managedDir()
    mkdirSync(dir, { recursive: true })
    writeFakePng(join(dir, 'real.png'), 'content-A')
    const dataUrl = wallpaper.readWallpaperDataUrl('real.png')
    expect(dataUrl?.startsWith('data:image/png;base64,')).toBe(true)
    const decoded = Buffer.from(dataUrl!.split(',')[1] ?? '', 'base64').toString('utf-8')
    expect(decoded).toContain('content-A')
  })

  test('Given 扩展名不受支持 When 读取 Then 拒绝而不是塞给渲染层', () => {
    mkdirSync(managedDir(), { recursive: true })
    writeFileSync(join(managedDir(), 'notes.txt'), '不是图片', 'utf-8')
    expect(wallpaper.readWallpaperDataUrl('notes.txt')).toBeNull()
  })

  test('Given 超过 24MB 的文件 When 读取 Then 拒绝且不读进内存', () => {
    mkdirSync(managedDir(), { recursive: true })
    const huge = join(managedDir(), 'huge.png')
    writeFakePng(huge, 'head')
    truncateSync(huge, 25 * 1024 * 1024)
    expect(wallpaper.readWallpaperDataUrl('huge.png')).toBeNull()
    rmSync(huge, { force: true })
  })
})

describe('选图落盘', () => {
  test('Given 用户取消选择 When 选图 Then 返回 null 且不动已有壁纸', () => {
    mkdirSync(managedDir(), { recursive: true })
    writeFakePng(join(managedDir(), 'keep.png'), 'keep-me')
    nextDialogResult = { canceled: true, filePaths: [] }
    return wallpaper.pickAndSaveWallpaper().then((result) => {
      expect(result).toBeNull()
      expect(existsSync(join(managedDir(), 'keep.png'))).toBe(true)
    })
  })

  test('Given 选了目录外的图片 When 选图 Then 按内容摘要复制进受管目录并返回 data URL', async () => {
    const source = join(outsideDir, 'picked.png')
    writeFakePng(source, 'fresh-content')
    nextDialogResult = { canceled: false, filePaths: [source] }
    const result = await wallpaper.pickAndSaveWallpaper()
    const expectedName = `${createHash('sha256').update(readFileSync(source)).digest('hex').slice(0, 16)}.png`
    expect(result?.fileName).toBe(expectedName)
    expect(result?.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    expect(existsSync(join(managedDir(), expectedName))).toBe(true)
  })

  test('Given 受管目录里还有别的文件 When 换成新图 Then 只清理壁纸目录内的旧文件', async () => {
    const sibling = join(tempHome, configDirName, 'not-a-wallpaper.png')
    const staleOutside = join(managedDir(), 'stale.png')
    writeFakePng(join(outsideDir, 'second.png'), 'second-content')
    writeFakePng(sibling, 'must-survive')
    writeFakePng(staleOutside, 'stale')
    nextDialogResult = { canceled: false, filePaths: [join(outsideDir, 'second.png')] }

    const result = await wallpaper.pickAndSaveWallpaper()
    expect(result).not.toBeNull()
    expect(existsSync(staleOutside)).toBe(false)
    expect(existsSync(sibling), '目录外的同名结构文件被误删').toBe(true)
    expect(readdirSync(managedDir())).toEqual([result!.fileName])
  })

  test('Given 配置尚未更新 When 选择新图 Then 当前设置引用的旧图保持可用', async () => {
    const source = join(outsideDir, 'replacement.png')
    writeFakePng(source, 'replacement')
    writeFakePng(join(managedDir(), 'original.png'), 'current')
    nextDialogResult = { canceled: false, filePaths: [source] }
    const next = await wallpaper.pickAndSaveWallpaper('original.png')
    expect(next).not.toBeNull()
    expect(wallpaper.readWallpaperDataUrl('original.png')).toStartWith('data:image/png;base64,')
    expect(wallpaper.readWallpaperDataUrl(next?.fileName)).toBe(next?.dataUrl ?? null)
  })

  test('Given 重复选同一张图 When 选图 Then 不产生第二份副本', async () => {
    const source = join(outsideDir, 'third.png')
    writeFakePng(source, 'third-content')
    nextDialogResult = { canceled: false, filePaths: [source] }
    const first = await wallpaper.pickAndSaveWallpaper()
    const before = readdirSync(managedDir())
    const second = await wallpaper.pickAndSaveWallpaper()
    expect(second?.fileName).toBe(first?.fileName)
    expect(readdirSync(managedDir())).toEqual(before)
  })

  test('Given 选了非图片扩展名 When 选图 Then 拒绝', async () => {
    const source = join(outsideDir, 'data.exe')
    writeFileSync(source, Buffer.from('MZ'), 'utf-8')
    nextDialogResult = { canceled: false, filePaths: [source] }
    expect(await wallpaper.pickAndSaveWallpaper()).toBeNull()
  })
})

describe('删除壁纸', () => {
  test('Given 合法文件名 When 删除 Then 受管文件消失', () => {
    mkdirSync(managedDir(), { recursive: true })
    writeFakePng(join(managedDir(), 'doomed.png'), 'doomed')
    wallpaper.deleteWallpaperFile('doomed.png')
    expect(existsSync(join(managedDir(), 'doomed.png'))).toBe(false)
  })

  test('Given 穿越路径或空值 When 删除 Then 什么都不删', () => {
    const outside = join(tempHome, configDirName, 'keep-me.png')
    writeFakePng(outside, 'keep')
    const inManaged = join(managedDir(), 'untouched.png')
    writeFakePng(inManaged, 'keep')
    wallpaper.deleteWallpaperFile('../keep-me.png')
    wallpaper.deleteWallpaperFile(undefined)
    wallpaper.deleteWallpaperFile(outside)
    expect(existsSync(outside)).toBe(true)
    expect(existsSync(inManaged)).toBe(true)
    expect(statSync(outside).size).toBeGreaterThan(0)
  })
})
