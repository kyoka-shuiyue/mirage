/**
 * 一键引入：把全局配置复制进当前项目（本地改版）
 *
 * 语义是**复制成独立副本**，不是链接也不是共享：引入后改项目里的副本不影响全局，
 * 改全局也不会回头改项目。这样每个项目可以自行演化，全局保持为基线。
 *
 * 写入目标是用户自己的仓库目录，因此：
 * - 只接受绝对路径且真实存在的目录，且不得位于 ~/.proma 之内（避免自己拷自己）；
 * - 默认不覆盖项目里已有的同名项，需要显式 replaceExisting 才覆盖；
 * - 顺手把 .proma/memory/ 写进项目 .gitignore：项目记忆是个人的，不该进公共历史。
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'
import { writeTextFileAtomic } from './safe-file'
import {
  getConfigDir,
  getGlobalAgentsMdPath,
  getGlobalMcpPath,
  getGlobalSkillsDir,
  getProjectConfigDir,
  getProjectMemoryDir,
  getProjectSkillsDir,
} from './config-paths'

export interface ImportGlobalConfigInput {
  projectRoot: string
  /** 要引入的 skill slug；省略表示引入全局目录下的全部 skill */
  skillSlugs?: string[]
  /** 是否覆盖项目里已存在的同名项 */
  replaceExisting?: boolean
}

export interface ImportGlobalConfigResult {
  projectConfigDir: string
  copiedSkills: string[]
  /** 因项目里已有同名项而跳过的项 */
  skippedSkills: string[]
  mcpCopied: boolean
  agentsMdCopied: boolean
  /** 项目根下没有 AGENTS.md 时，全局内容写到了哪里 */
  agentsMdTargetPath: string
  gitignoreUpdated: boolean
  notes: string[]
}

function assertWritableProjectRoot(projectRoot: string): string {
  if (!isAbsolute(projectRoot)) throw new Error('项目根必须是绝对路径')
  const resolved = resolve(projectRoot)
  if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
    throw new Error(`项目根不存在或不是目录: ${projectRoot}`)
  }
  const configDir = resolve(getConfigDir())
  if (resolved === configDir || resolved.startsWith(configDir + sep)) {
    throw new Error('不能把配置引入 Mirage 自己的目录')
  }
  return resolved
}

function listGlobalSkillSlugs(): string[] {
  const dir = getGlobalSkillsDir()
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .filter((name) => existsSync(join(dir, name, 'SKILL.md')))
    .sort()
}

/** 递归复制目录；已存在的目标文件按 replaceExisting 决定是否覆盖 */
function copyDirectory(source: string, target: string, replaceExisting: boolean, replaced: string[]): void {
  mkdirSync(target, { recursive: true })
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name)
    const to = join(target, entry.name)
    if (entry.isDirectory()) {
      copyDirectory(from, to, replaceExisting, replaced)
      continue
    }
    if (!entry.isFile()) continue
    if (existsSync(to) && !replaceExisting) continue
    copyFileSync(from, to)
    replaced.push(basename(to))
  }
}

/**
 * 把全局 Skills / mcp.json / AGENTS.md 引入项目
 *
 * AGENTS.md 优先写进项目已有的仓库根 AGENTS.md 之外：若项目自己已有该文件，
 * 全局内容改写到 .proma/AGENTS.md 并说明原因，**绝不覆盖用户仓库里的文件**。
 */
export function importGlobalConfigToProject(input: ImportGlobalConfigInput): ImportGlobalConfigResult {
  const projectRoot = assertWritableProjectRoot(input.projectRoot)
  const replaceExisting = input.replaceExisting === true
  const notes: string[] = []

  const projectSkillsDir = getProjectSkillsDir(projectRoot)
  mkdirSync(projectSkillsDir, { recursive: true })
  mkdirSync(getProjectMemoryDir(projectRoot), { recursive: true })

  const wanted = input.skillSlugs?.length ? input.skillSlugs : listGlobalSkillSlugs()
  const copiedSkills: string[] = []
  const skippedSkills: string[] = []
  const globalSkillsDir = getGlobalSkillsDir()

  for (const slug of wanted) {
    const source = join(globalSkillsDir, slug)
    if (!existsSync(join(source, 'SKILL.md'))) {
      notes.push(`全局没有 ${slug}，已跳过`)
      continue
    }
    const target = join(projectSkillsDir, slug)
    if (existsSync(target) && !replaceExisting) {
      skippedSkills.push(slug)
      continue
    }
    const replaced: string[] = []
    copyDirectory(source, target, replaceExisting, replaced)
    copiedSkills.push(slug)
  }

  // MCP：全局文件存在才引入；项目已有则按 replaceExisting 决定
  let mcpCopied = false
  const globalMcp = getGlobalMcpPath()
  const projectMcp = join(getProjectConfigDir(projectRoot), 'mcp.json')
  if (existsSync(globalMcp)) {
    if (!existsSync(projectMcp) || replaceExisting) {
      copyFileSync(globalMcp, projectMcp)
      mcpCopied = true
    } else {
      notes.push('项目已有 .proma/mcp.json，未覆盖（需要覆盖请勾选覆盖已有配置）')
    }
  } else {
    notes.push('全局没有 mcp.json，未引入 MCP 配置')
  }

  // AGENTS.md：绝不覆盖用户仓库根的文件
  let agentsMdCopied = false
  const globalAgents = getGlobalAgentsMdPath()
  const repoAgents = join(projectRoot, 'AGENTS.md')
  let agentsMdTargetPath = repoAgents
  if (existsSync(globalAgents)) {
    if (!existsSync(repoAgents)) {
      copyFileSync(globalAgents, repoAgents)
      agentsMdCopied = true
    } else {
      agentsMdTargetPath = join(getProjectConfigDir(projectRoot), 'AGENTS.md')
      copyFileSync(globalAgents, agentsMdTargetPath)
      agentsMdCopied = true
      notes.push('项目已有 AGENTS.md，全局内容写到了 .proma/AGENTS.md，未覆盖仓库根那份')
    }
  } else {
    notes.push('全局没有 AGENTS.md，未引入指令文件')
  }

  // 项目记忆不该进公共版本历史
  const gitignorePath = join(projectRoot, '.gitignore')
  let gitignoreUpdated = false
  const memoryIgnoreLine = join('.proma', 'memory').replace(/\\/g, '/')
  const existing = existsSync(gitignorePath) ? readFileSync(gitignorePath, 'utf-8') : ''
  if (!existing.split(/\r?\n/).some((line) => line.trim() === memoryIgnoreLine)) {
    const suffix = existing.length === 0 || existing.endsWith('\n') ? '' : '\n'
    const block = `${existing}${suffix}${existing.length > 0 ? '\n' : ''}# Mirage 项目记忆（个人内容，不入库）\n${memoryIgnoreLine}\n`
    writeTextFileAtomic(gitignorePath, block)
    gitignoreUpdated = true
  }

  if (skippedSkills.length > 0) {
    notes.push(`${skippedSkills.length} 个项目里已存在的同名 Skill 未覆盖：${skippedSkills.join('、')}`)
  }

  return {
    projectConfigDir: getProjectConfigDir(projectRoot),
    copiedSkills,
    skippedSkills,
    mcpCopied,
    agentsMdCopied,
    agentsMdTargetPath,
    gitignoreUpdated,
    notes,
  }
}
