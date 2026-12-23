/**
 * Skills / MCP 的来源分层与优先级（本地改版：配置分层）
 *
 * 三档来源，优先级从高到低：**全局 > 项目 > 工作区**。
 * - 全局：~/.proma/skills、~/.proma/mcp.json —— 跨所有项目生效，用户自己的。
 * - 项目：&lt;项目根&gt;/.proma/… —— 只读取当前工作区选中的项目，不扫描其它目录。
 * - 工作区：~/.proma/agent-workspaces/{slug}/… —— 既有位置，保留为兜底档，
 *   这样老配置不会因为改版而突然消失。
 *
 * 同名冲突：全局赢。这里只负责"谁赢"的判定与去重；把多个目录交给 Pi 时的
 * 内部解析顺序未实测，因此 Mirage 侧的展示、提示词注入与激活归属都以本模块的
 * 判定为准，避免出现"界面说用的是全局那份、实际加载了项目那份"。
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { LayeredMcpResult, McpLayerGroup, McpServerEntry, SkillSourceScope } from '@proma/shared'
import {
  getGlobalAgentsMdPath,
  getGlobalMcpPath,
  getGlobalMemoryDir,
  getProjectMemoryDir,
  getGlobalSkillsDir,
  getProjectMcpPath,
  getProjectSkillsDir,
  getWorkspaceMcpPath,
  getWorkspaceSkillsDir,
} from './config-paths'
import { readJsonFileSafe } from './safe-file'
import { getDisabledSkillSlugs } from './skill-enabled-state'
import { getBuiltinMcpDefinitions, getFirstPartyRuntimeServerNames } from './builtin-mcp/baseline'
import { normalizeWorkspaceMcpConfig } from './agent-workspace-manager'

/** 优先级顺序，越靠前越优先 */
export const SKILL_SCOPE_PRIORITY: SkillSourceScope[] = ['global', 'project', 'workspace']

export interface SkillRoot {
  scope: SkillSourceScope
  dir: string
  /** 该目录下的 skill slug 列表（一级子目录名） */
  slugs: string[]
}

export interface ResolveSkillRootsInput {
  workspaceSlug?: string
  /** 项目根；路径无效时忽略，不沿 cwd 或父目录寻找其它项目 */
  projectRoot?: string
}

function listImmediateDirs(dir: string): string[] {
  if (!existsSync(dir)) return []
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .filter((name) => existsSync(join(dir, name, 'SKILL.md')))
      .sort()
  } catch (error) {
    console.warn(`[配置分层] Skills 目录扫描失败，已跳过: ${dir}`, error)
    return []
  }
}

/**
 * 解析本次该用哪些 Skills 目录
 *
 * 低优先级档里与高优先级档重名的 skill 会被剔除出结果，因此调用方可以直接把
 * 返回的 dir + slugs 展开成精确 SKILL.md 清单。不能把父目录整体交给 Pi，
 * 否则被关闭或遮蔽的同目录技能仍可能被重新扫描。
 *
 * 项目档在这里二次校验路径：上游禁止隐式规则发现，只有显式选中的有效项目根参与，
 * 不沿 cwd 或父目录自动寻找项目。
 */
export function resolveSkillRoots(input: ResolveSkillRootsInput): SkillRoot[] {
  const candidates: Array<{ scope: SkillSourceScope; dir: string }> = [
    { scope: 'global', dir: getGlobalSkillsDir() },
  ]
  if (isUsableProjectRoot(input.projectRoot)) {
    candidates.push({ scope: 'project', dir: getProjectSkillsDir(input.projectRoot) })
  }
  if (input.workspaceSlug) {
    candidates.push({ scope: 'workspace', dir: getWorkspaceSkillsDir(input.workspaceSlug) })
  }

  const claimed = new Set<string>()
  const roots: SkillRoot[] = []
  for (const candidate of candidates) {
    const disabled = candidate.scope === 'workspace' ? new Set<string>() : getDisabledSkillSlugs(candidate.dir)
    const available = listImmediateDirs(candidate.dir).filter((slug) => !claimed.has(slug) && !disabled.has(slug))
    for (const slug of available) claimed.add(slug)
    if (available.length > 0) roots.push({ scope: candidate.scope, dir: candidate.dir, slugs: available })
  }
  return roots
}

/**
 * 「禁用全部外部配置」时只保留 Mirage 内置 Skills：全局、项目档整体丢弃，
 * 工作区档只留内置 slug（内置 Skills 会同步到工作区目录）。
 */
export function keepBuiltinSkillRoots(roots: SkillRoot[], builtinSlugs: readonly string[]): SkillRoot[] {
  const builtin = new Set(builtinSlugs)
  return roots
    .filter((root) => root.scope === 'workspace')
    .map((root) => ({ ...root, slugs: root.slugs.filter((slug) => builtin.has(slug)) }))
    .filter((root) => root.slugs.length > 0)
}

/** 各档实际存在的 skill slug（不做优先级剔除），供界面分档展示 */
export function listSkillRootsByScope(input: ResolveSkillRootsInput): SkillRoot[] {
  const candidates: Array<{ scope: SkillSourceScope; dir: string }> = [
    { scope: 'global', dir: getGlobalSkillsDir() },
  ]
  if (isUsableProjectRoot(input.projectRoot)) {
    candidates.push({ scope: 'project', dir: getProjectSkillsDir(input.projectRoot) })
  }
  if (input.workspaceSlug) {
    candidates.push({ scope: 'workspace', dir: getWorkspaceSkillsDir(input.workspaceSlug) })
  }
  return candidates
    .map((candidate) => ({ scope: candidate.scope, dir: candidate.dir, slugs: listImmediateDirs(candidate.dir) }))
    .filter((root) => root.slugs.length > 0)
}

/**
 * 该档里被更高优先级档遮蔽的 skill slug
 *
 * 只返回**本档自己真的有**的那些，用于界面标注"已被全局覆盖"。
 */
export function findShadowedSlugs(input: ResolveSkillRootsInput, scope: SkillSourceScope): Set<string> {
  const own = new Set(listSkillRootsByScope(input).find((root) => root.scope === scope)?.slugs ?? [])
  const higherPriority = SKILL_SCOPE_PRIORITY.slice(0, SKILL_SCOPE_PRIORITY.indexOf(scope))
  const claimed = new Set<string>()
  for (const root of resolveSkillRoots(input)) {
    if (!higherPriority.includes(root.scope)) continue
    for (const slug of root.slugs) claimed.add(slug)
  }
  for (const slug of claimed) {
    if (!own.has(slug)) claimed.delete(slug)
  }
  return claimed
}

// ===== MCP 合并 =====

interface McpFileShape {
  servers?: Record<string, McpServerEntry>
}

function readMcpServers(filePath: string): Record<string, McpServerEntry> {
  if (!existsSync(filePath)) return {}
  const parsed = readJsonFileSafe<McpFileShape>(filePath)
  // 必须过上游同一份归一化：它会剔除与内置 MCP 冲突的保留名，并在缺失 type 时
  // 推断 transport。少这一步，全局/项目里没写 type 的条目会被当成"配置不完整"跳过。
  return normalizeWorkspaceMcpConfig(parsed ?? {}).servers
}

export interface ResolvedMcpServers {
  servers: Record<string, McpServerEntry>
  /** server key → 实际生效的来源档 */
  origin: Record<string, SkillSourceScope>
  /** 被更高优先级档覆盖的 key */
  shadowed: string[]
}

/**
 * 合并三档 MCP 配置
 *
 * 同名 server 全局赢；被覆盖的 key 记进 shadowed，界面要能看出来。
 */
export function resolveMcpServers(input: ResolveSkillRootsInput): ResolvedMcpServers {
  const layers: Array<{ scope: SkillSourceScope; servers: Record<string, McpServerEntry> }> = [
    { scope: 'global', servers: readMcpServers(getGlobalMcpPath()) },
  ]
  if (isUsableProjectRoot(input.projectRoot)) {
    layers.push({ scope: 'project', servers: readMcpServers(getProjectMcpPath(input.projectRoot)) })
  }
  if (input.workspaceSlug) {
    layers.push({ scope: 'workspace', servers: readMcpServers(getWorkspaceMcpPath(input.workspaceSlug)) })
  }

  const servers: Record<string, McpServerEntry> = {}
  const origin: Record<string, SkillSourceScope> = {}
  const shadowed: string[] = []

  for (const layer of layers) {
    for (const [key, config] of Object.entries(layer.servers)) {
      const existing = origin[key]
      if (existing) {
        // 已有更高优先级档提供同名 server：保留高优先级那份，只记录被覆盖
        if (SKILL_SCOPE_PRIORITY.indexOf(existing) <= SKILL_SCOPE_PRIORITY.indexOf(layer.scope)) {
          if (!shadowed.includes(key)) shadowed.push(key)
          continue
        }
      }
      servers[key] = config
      origin[key] = layer.scope
    }
  }

  return { servers, origin, shadowed }
}

/**
 * MCP 三档来源视图，供 MCP 管理页显示「Mirage 内置 / 全局 / 项目」
 *
 * 运行时合并早就按三档走了，但界面只读工作区那一份：用户看不见某个 server 来自哪一档，
 * 也看不出全局/项目里的条目被谁覆盖。这里只做展示用的逐档清单与归属标注，
 * 不改 `resolveMcpServers` 的生效判定，避免出现"界面一套、运行一套"。
 */
export function getLayeredMcp(input: ResolveSkillRootsInput): LayeredMcpResult {
  const files: Array<{ scope: SkillSourceScope; file: string; authorized?: boolean }> = [
    { scope: 'global', file: getGlobalMcpPath() },
  ]
  if (isUsableProjectRoot(input.projectRoot)) {
    files.push({ scope: 'project', file: getProjectMcpPath(input.projectRoot), authorized: true })
  }
  if (input.workspaceSlug) {
    files.push({ scope: 'workspace', file: getWorkspaceMcpPath(input.workspaceSlug) })
  }

  const merged = resolveMcpServers(input)
  const layers: McpLayerGroup[] = files.map((entry) => ({
    scope: entry.scope,
    file: entry.file,
    authorized: entry.authorized,
    servers: Object.keys(readMcpServers(entry.file)).sort().map((key) => ({
      key,
      ...(merged.origin[key] && merged.origin[key] !== entry.scope ? { shadowedBy: merged.origin[key] } : {}),
    })),
  })).filter((layer) => layer.servers.length > 0 || layer.authorized === false)

  return {
    // 声明式内置 MCP 加上第一方 runtime server：这一档都不写在任何 mcp.json 里
    builtin: [
      ...getBuiltinMcpDefinitions().map((item) => ({ key: item.id, name: item.name })),
      ...getFirstPartyRuntimeServerNames().map((name) => ({ key: name, name })),
    ],
    layers,
    effective: merged.origin,
  }
}

/**
 * 把本次实际生效的配置来源拼成给模型看的清单
 *
 * 只列真正参与运行的档与目录，避免模型凭猜测去读一个本轮没生效的配置。
 */
export function buildConfigLayersText(
  skillRoots: SkillRoot[],
  currentProjectRoot?: string,
): string {
  const labelOf: Record<SkillSourceScope, string> = {
    global: '全局',
    project: '项目',
    workspace: '工作区',
  }
  const lines = skillRoots.map((root) => {
    const items = root.slugs.length > 0 ? root.slugs.join(', ') : '无'
    return `- ${labelOf[root.scope]} Skills：\`${root.dir}\`（生效项：${items}）`
  })
  lines.push(`- 全局规则文件：\`${getGlobalAgentsMdPath()}\``)
  lines.push(`- 全局记忆索引：\`${join(getGlobalMemoryDir(), 'MEMORY.md')}\``)
  lines.push('  分工：AGENTS.md 只放跨所有 Agent 宿主通用的规则；memory/ 只放该层专属的增量事实。全局 memory/ = 仅 Mirage 宿主成立的知识；项目 memory/ = 仅该仓库成立的结论。跨宿主通用的内容两边都不放，进 AGENTS.md。')
  if (currentProjectRoot) {
    lines.push(`- 项目记忆索引：\`${join(getProjectMemoryDir(currentProjectRoot), 'MEMORY.md')}\``)
  }
  lines.push(`- 全局 MCP：\`${getGlobalMcpPath()}\``)
  if (currentProjectRoot) {
    lines.push(`- 当前项目根：\`${currentProjectRoot}\`（其 .proma/ 配置参与，同名时被全局覆盖）`)
  }
  return `${lines.join('\n')}\n`
}

/**
 * 读取全局层的规则文件内容，供编排层注入
 *
 * 只读 `~/.proma/AGENTS.md` 这一个显式路径，不做任何目录上溯（上游禁止环境式规则发现）。
 * 上限 1MB：这是给模型读的规则文件，超过这个量级说明放错了东西，宁可不注入也不撑爆上下文。
 * 文件不存在或读失败都返回 undefined，让"没有全局规则"成为正常状态而不是错误。
 */
const GLOBAL_INSTRUCTION_SIZE_LIMIT = 1024 * 1024

export function readGlobalInstructionFile(): { path: string; content: string } | undefined {
  const path = getGlobalAgentsMdPath()
  try {
    if (!existsSync(path) || !statSync(path).isFile()) return undefined
    if (statSync(path).size > GLOBAL_INSTRUCTION_SIZE_LIMIT) {
      console.warn(`[配置分层] 全局 AGENTS.md 超过 1MB，已跳过注入: ${path}`)
      return undefined
    }
    const content = readFileSync(path, 'utf-8').trim()
    return content.length > 0 ? { path, content } : undefined
  } catch (error) {
    console.warn('[配置分层] 读取全局 AGENTS.md 失败，已跳过本轮注入:', error)
    return undefined
  }
}

/** 判断一个目录是否可作为当前项目根（必须是真实存在的目录） */
export function isUsableProjectRoot(projectRoot: string | undefined): projectRoot is string {
  if (!projectRoot) return false
  try {
    return resolve(projectRoot) === projectRoot && statSync(projectRoot).isDirectory()
  } catch {
    return false
  }
}

/** 项目内是否真的放了 .proma 配置（决定要不要弹授权） */
export function projectHasPromaConfig(projectRoot: string): boolean {
  const dir = getProjectSkillsDir(projectRoot)
  const mcp = getProjectMcpPath(projectRoot)
  if (existsSync(mcp) && readFileSync(mcp, 'utf-8').trim().length > 0) return true
  return listImmediateDirs(dir).length > 0
}
