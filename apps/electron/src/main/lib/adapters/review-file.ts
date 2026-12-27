import { lstatSync, realpathSync } from 'node:fs'
import { basename, isAbsolute, relative } from 'node:path'
import { evidencePath } from './pi-artifact-check'

export interface ReviewFileIdentity {
  stamp: string
  /** 本机核实的原文件名。只供界面过滤后使用，不作路径键。 */
  displayName: string
}

/** 只核对本轮已获准的工具目标的元数据，不打开正文或扫描目录。别名、目录外和链接均不可用。 */
export function reviewFileIdentity(root: string, file: string): ReviewFileIdentity | undefined {
  const local = relative(root, file)
  if (!local || isAbsolute(local) || local.includes(':') || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(local)
    || file.startsWith('\\\\') || root.startsWith('\\\\')) return
  try {
    const meta = lstatSync(file, { bigint: true })
    if (!meta.isFile() || meta.nlink !== 1n) return
    const path = realpathSync.native(file)
    if (evidencePath(root, path) !== file
      || evidencePath(root, realpathSync.native(root)) !== evidencePath(root, '.')) return
    return { stamp: [meta.dev, meta.ino, meta.size, meta.mtimeNs, meta.ctimeNs].join(':'), displayName: basename(path) }
  } catch { return }
}

export function reviewFileStamp(root: string, file: string): string | undefined {
  return reviewFileIdentity(root, file)?.stamp
}
