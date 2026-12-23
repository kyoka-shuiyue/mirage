import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { getAgentWorkspaceBySlug } from './agent-workspace-manager'
import { getConfigDirName, getProjectMemoryDir } from './config-paths'
import { isUsableProjectRoot } from './config-layer-resolver'
import { writeTextFileAtomic } from './safe-file'
import type { KnowledgeScope, ScopedKnowledgeFile, ScopedKnowledgeGroup } from '@proma/shared'

const MAX_FILE_SIZE = 1024 * 1024
const MAX_FILES = 200
const MAX_DEPTH = 4

function roots(workspaceSlug: string): Array<{ scope: KnowledgeScope; root: string; agents: string; memory: string }> {
  const workspace = getAgentWorkspaceBySlug(workspaceSlug)
  if (!workspace) throw new Error('当前项目不存在')
  const config = join(homedir(), getConfigDirName())
  const result: Array<{ scope: KnowledgeScope; root: string; agents: string; memory: string }> = [{
    scope: 'global', root: config, agents: join(config, 'AGENTS.md'), memory: join(config, 'memory'),
  }]
  if (isUsableProjectRoot(workspace.projectRootPath)) {
    const root = workspace.projectRootPath
    result.push({ scope: 'project', root, agents: join(root, 'AGENTS.md'), memory: getProjectMemoryDir(root) })
  }
  // 旧工作区仅供只读查找，不迁移、不删除，也不再作为新文件的落点。
  const legacyRoot = join(config, 'agent-workspaces', workspace.slug)
  if (existsSync(legacyRoot)) result.push({ scope: 'legacy', root: legacyRoot, agents: join(legacyRoot, 'AGENTS.md'), memory: join(legacyRoot, 'memory') })
  return result
}

function scanMemory(root: string, dir: string): ScopedKnowledgeFile[] {
  const files: ScopedKnowledgeFile[] = []
  if (existsSync(dir)) {
    const realRoot = realpathSync(root)
    const realDir = realpathSync(dir)
    const rel = relative(realRoot, realDir)
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return files
  }
  const visit = (current: string, depth: number): void => {
    if (depth > MAX_DEPTH || files.length >= MAX_FILES) return
    let entries: import('node:fs').Dirent[]
    try { entries = readdirSync(current, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (files.length >= MAX_FILES) break
      if (entry.name.startsWith('.')) continue
      const path = join(current, entry.name)
      if (entry.isDirectory()) visit(path, depth + 1)
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        try {
          const size = statSync(path).size
          files.push({ kind: 'memory', relativePath: relative(dir, path).split(sep).join('/'), name: entry.name, exists: true, size })
        } catch { /* disappearing file: skip */ }
      }
    }
  }
  visit(dir, 0)
  files.sort((a, b) => a.relativePath === 'MEMORY.md' ? -1 : b.relativePath === 'MEMORY.md' ? 1 : a.relativePath.localeCompare(b.relativePath))
  if (!files.some((item) => item.relativePath === 'MEMORY.md')) files.unshift({ kind: 'memory', relativePath: 'MEMORY.md', name: 'MEMORY.md', exists: false, size: 0 })
  return files
}

export function listScopedKnowledge(workspaceSlug: string): ScopedKnowledgeGroup[] {
  return roots(workspaceSlug).map(({ scope, root, agents, memory }) => {
    const agentsExists = existsSync(agents) && lstatSync(agents).isFile()
    const files: ScopedKnowledgeFile[] = [
      { kind: 'agents', relativePath: 'AGENTS.md', name: 'AGENTS.md', exists: agentsExists, size: agentsExists ? statSync(agents).size : 0 },
      ...scanMemory(root, memory),
    ]
    return { scope, files }
  }).filter((group) => group.scope !== 'legacy' || group.files.some((file) => file.exists))
}

function resolveFile(workspaceSlug: string, scope: KnowledgeScope, kind: 'agents' | 'memory', relativePath: string): { path: string; root: string } {
  if (scope !== 'global' && scope !== 'project' && scope !== 'legacy') throw new Error('不支持的记忆来源')
  const group = roots(workspaceSlug).find((item) => item.scope === scope)
  if (!group) throw new Error('当前项目未绑定本地文件夹')
  if (!listScopedKnowledge(workspaceSlug).find((item) => item.scope === scope)?.files.some((file) => file.kind === kind && file.relativePath === relativePath)) {
    throw new Error('当前来源没有这个记忆文件')
  }
  const path = kind === 'agents' ? group.agents : resolve(group.memory, relativePath)
  // 全新安装时全局配置目录可能尚不存在。只读浏览不能为此创建目录；
  // 首次显式保存 MEMORY.md 时才按需创建。
  const root = existsSync(group.root) ? realpathSync(group.root) : resolve(group.root)
  const rel = relative(root, path)
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('记忆文件不在当前来源内')
  // 拒绝经符号链接逃逸到其他项目或配置根之外。
  let cursor = group.root
  for (const part of rel.split(sep)) {
    cursor = join(cursor, part)
    if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) throw new Error('不允许通过链接访问记忆文件')
  }
  return { path, root }
}

export function readScopedKnowledge(workspaceSlug: string, scope: KnowledgeScope, kind: 'agents' | 'memory', relativePath: string): string {
  const { path } = resolveFile(workspaceSlug, scope, kind, relativePath)
  if (!existsSync(path)) return ''
  const stat = statSync(path)
  if (!stat.isFile() || stat.size > MAX_FILE_SIZE) throw new Error('记忆文件不是文本文件或体积过大')
  return readFileSync(path, 'utf8')
}

/** 文件管理器入口仍由主进程解析当前作用域，渲染进程不能提供绝对路径。 */
export function resolveScopedKnowledgeForReveal(workspaceSlug: string, scope: KnowledgeScope, kind: 'agents' | 'memory', relativePath: string): string {
  const { path } = resolveFile(workspaceSlug, scope, kind, relativePath)
  if (!existsSync(path) || !lstatSync(path).isFile()) throw new Error('文件不存在')
  return path
}

export function writeScopedKnowledge(workspaceSlug: string, scope: KnowledgeScope, kind: 'agents' | 'memory', relativePath: string, content: string, expectedContent: string): void {
  if (scope === 'legacy') throw new Error('旧工作区记忆只读，不再作为新建位置')
  if (scope === 'global' && kind === 'agents') throw new Error('全局规则文件只读；如需修改请单独确认')
  if (typeof expectedContent !== 'string' || typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > MAX_FILE_SIZE) throw new Error('无效或过大的记忆内容')
  const { path, root } = resolveFile(workspaceSlug, scope, kind, relativePath)
  if (existsSync(path) && lstatSync(path).nlink > 1) throw new Error('此文件有硬链接，不能在这里覆盖保存')
  const current = existsSync(path) ? readScopedKnowledge(workspaceSlug, scope, kind, relativePath) : ''
  if (current !== expectedContent) throw new Error('文件已被外部更新，请刷新后再保存')
  // 检查到项目根的全部父目录后再创建；不因仅打开记忆页而创建任何目录。
  if (!relative(root, dirname(path)).startsWith('..')) mkdirSync(dirname(path), { recursive: true })
  writeTextFileAtomic(path, content)
}
