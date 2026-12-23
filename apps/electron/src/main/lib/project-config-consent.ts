/**
 * 项目内配置的读取授权（本地改版：配置分层）
 *
 * 旧版授权记录兼容模块。当前项目根由用户在工作区显式绑定；Skills/MCP
 * 不再依赖此记录才参与运行。保留记录接口供旧版 IPC 兼容，不扫描 cwd 或祖先目录。
 *
 * 授权按项目真实路径记录，不按工作区记录：否则同一个仓库换个分组就要再问一遍。
 */

import { existsSync, statSync } from 'node:fs'
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { getConfigDir } from './config-paths'
import { readJsonFileSafe, writeJsonFileAtomic } from './safe-file'

const FILE_VERSION = 1

interface ConsentFile {
  version: number
  /** 项目真实路径 → 授权时间 */
  granted: Record<string, number>
}

function getConsentPath(): string {
  return join(getConfigDir(), 'project-config-consents.json')
}

function readFile(): ConsentFile {
  const stored = readJsonFileSafe<ConsentFile>(getConsentPath())
  if (!stored || stored.version !== FILE_VERSION || typeof stored.granted !== 'object') {
    return { version: FILE_VERSION, granted: {} }
  }
  return stored
}

/** 规范化成真实路径作为键，避免软链与大小写盘符造成同一项目重复授权 */
function normalizeRoot(projectRoot: string): string | null {
  if (!existsSync(projectRoot)) return null
  try {
    if (!statSync(projectRoot).isDirectory()) return null
    return realpathSync(projectRoot)
  } catch {
    return null
  }
}

/** 该项目根下的 .proma 配置是否已被授权读取 */
export function isProjectConfigAuthorized(projectRoot: string | undefined): boolean {
  if (!projectRoot) return false
  const key = normalizeRoot(projectRoot)
  if (!key) return false
  return Object.prototype.hasOwnProperty.call(readFile().granted, key)
}

/** 记录一次授权；重复调用只更新时间 */
export function authorizeProjectConfig(projectRoot: string): boolean {
  const key = normalizeRoot(projectRoot)
  if (!key) {
    console.warn(`[配置分层] 项目根不可用，未记录授权: ${projectRoot}`)
    return false
  }
  const data = readFile()
  data.granted[key] = Date.now()
  writeJsonFileAtomic(getConsentPath(), { ...data, version: FILE_VERSION }, true)
  return true
}

/** 撤销授权 */
export function revokeProjectConfigAuthorization(projectRoot: string): void {
  const key = normalizeRoot(projectRoot)
  if (!key) return
  const data = readFile()
  if (!(key in data.granted)) return
  delete data.granted[key]
  writeJsonFileAtomic(getConsentPath(), { ...data, version: FILE_VERSION }, true)
}
