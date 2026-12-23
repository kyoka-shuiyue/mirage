/** 全局与已绑定项目的资源只读浏览、独立启用状态管理。 */
import { existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync, closeSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { SkillFileContent, SkillFileNode } from '@proma/shared'
import { getLayeredSkills } from './agent-workspace-manager'
import { setSkillEnabledInDirectory } from './skill-enabled-state'

export function setLayeredSkillEnabled(workspaceSlug: string, scope: Scope, skillSlug: string, enabled: boolean, expectedEnabled: boolean): void {
  const root = resolveLayeredSkillRoot(workspaceSlug, scope, skillSlug)
  setSkillEnabledInDirectory(dirname(root), skillSlug, enabled, expectedEnabled)
}

type Scope = 'global' | 'project'
const MAX_BYTES = 10 * 1024 * 1024
const MAX_ENTRIES = 500
const MAX_DEPTH = 8

function inside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

export function resolveLayeredSkillRoot(workspaceSlug: string, scope: Scope, skillSlug: string): string {
  if (scope !== 'global' && scope !== 'project' || typeof skillSlug !== 'string') throw new Error('不支持的技能来源')
  const group = getLayeredSkills(workspaceSlug).find((item) => item.scope === scope)
  if (!group?.skills.some((item) => item.slug === skillSlug)) throw new Error('当前来源没有这个技能')
  if (lstatSync(group.dir).isSymbolicLink()
    || (scope === 'global' && lstatSync(dirname(group.dir)).isSymbolicLink())) {
    throw new Error('不能通过链接读取技能来源')
  }
  const sourceRoot = realpathSync(group.dir)
  if (scope === 'project') {
    if (!group.projectRoot || !inside(realpathSync(group.projectRoot), sourceRoot)) throw new Error('技能目录不在当前项目内')
  }
  const raw = join(group.dir, skillSlug)
  if (lstatSync(raw).isSymbolicLink()) throw new Error('不能通过链接读取技能')
  const skillRoot = realpathSync(raw)
  if (!inside(sourceRoot, skillRoot)) throw new Error('技能不在当前来源内')
  return skillRoot
}

function child(root: string, path: string, allowSkillMd = false): string {
  if (typeof path !== 'string' || !path || isAbsolute(path) || path.includes('\\')) throw new Error('无效资源路径')
  const segments = path.split('/')
  if (segments.some((part) => !part || part === '.' || part === '..' || part.startsWith('.'))
    || (!allowSkillMd && path.toLowerCase() === 'skill.md')) throw new Error('无效资源路径')
  const target = resolve(root, ...segments)
  if (!inside(root, target)) throw new Error('资源不在技能目录内')
  let cursor = root
  for (const part of segments) {
    cursor = join(cursor, part)
    if (!existsSync(cursor) || lstatSync(cursor).isSymbolicLink()) throw new Error('资源不存在或是链接')
  }
  if (!inside(root, realpathSync(target))) throw new Error('资源不在技能目录内')
  return target
}

function isBinary(file: string, size: number): boolean {
  if (!size) return false
  const fd = openSync(file, 'r')
  try {
    const head = Buffer.alloc(Math.min(8192, size))
    return head.subarray(0, readSync(fd, head, 0, head.length, 0)).includes(0)
  } finally { closeSync(fd) }
}

export function readLayeredSkillContent(workspaceSlug: string, scope: Scope, skillSlug: string): string {
  const root = resolveLayeredSkillRoot(workspaceSlug, scope, skillSlug)
  const path = child(root, 'SKILL.md', true)
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error('技能文件过大或不是普通文件')
  return readFileSync(path, 'utf8')
}

export function listLayeredSkillFiles(workspaceSlug: string, scope: Scope, skillSlug: string): SkillFileNode[] {
  const root = resolveLayeredSkillRoot(workspaceSlug, scope, skillSlug)
  let count = 0
  const visit = (current: string, depth: number): SkillFileNode[] => {
    if (depth > MAX_DEPTH) return []
    const result: SkillFileNode[] = []
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (count >= MAX_ENTRIES) break
      if (entry.name.startsWith('.') || (current === root && entry.name.toLowerCase() === 'skill.md')) continue
      // Do not traverse links/junctions, even when the pointed-to file appears safe.
      if (!entry.isDirectory() && !entry.isFile()) continue
      const absolute = join(current, entry.name)
      const rel = relative(root, absolute).split(sep).join('/')
      if (entry.isDirectory()) {
        count++
        result.push({ name: entry.name, relativePath: rel, type: 'directory', children: visit(absolute, depth + 1) })
      } else {
        try {
          const stat = lstatSync(absolute)
          if (!stat.isFile()) continue
          count++
          result.push({ name: entry.name, relativePath: rel, type: 'file', size: stat.size, isText: stat.size <= MAX_BYTES && !isBinary(absolute, stat.size) })
        } catch { /* file removed while scanning */ }
      }
    }
    return result.sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'directory' ? -1 : 1)
  }
  return visit(root, 0)
}

export function readLayeredSkillFile(workspaceSlug: string, scope: Scope, skillSlug: string, relativePath: string): SkillFileContent {
  const root = resolveLayeredSkillRoot(workspaceSlug, scope, skillSlug)
  const path = child(root, relativePath)
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('资源不是普通文件或体积过大')
  const isText = !isBinary(path, stat.size)
  return { relativePath, size: stat.size, isText, content: isText ? readFileSync(path, 'utf8') : undefined }
}
