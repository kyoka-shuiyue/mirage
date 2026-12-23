/**
 * Skill 调用统计（本地改版）
 *
 * 数据源是已经存在的持久化记录：每条 user / result 消息上都带 skill_activations
 * （显式 /skill: 与隐式读 SKILL.md 两条路径都会写），所以历史调用不用重新采集。
 *
 * 计数按「会话文件 → 各 Skill 次数」存明细，总数由明细汇总得出。这样某个会话被
 * 追加后重新扫描是**替换**它那一格的贡献，不会把老行再算一遍；也因此不需要在
 * 写盘路径上挂增量钩子。
 *
 * 已知限制：消息记录本身没有单条时间戳（只有会话级 updatedAt），所以做不了
 * 精确的"最近 N 天"口径，这里只提供全部累计排名。
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { SkillActivation, SkillUsageEntry } from '@proma/shared'
import { getAgentSessionsDir, getConfigDir } from './config-paths'
import { readJsonFileSafe, writeJsonFileAtomic } from './safe-file'

const FILE_VERSION = 1

/**
 * 单次调用的扫描时间预算（毫秒）
 *
 * 实测本机 279 个会话文件全扫约 1 秒，因此一次调用基本能扫完；预算只是给
 * 会话数量继续增长留出退路，避免排行榜把主进程长时间卡住。
 */
const SCAN_TIME_BUDGET_MS = 1200

/** ~/.proma/skill-usage.json 的形状 */
interface SkillUsageFile {
  version: number
  /**
   * 会话文件名 → { 指纹, 该文件内各 Skill 的调用次数 }。
   * 指纹是 `字节数:mtime`，变了才重扫该文件。
   */
  files: Record<string, SkillUsageFileEntry>
  updatedAt: number
}

interface SkillUsageFileEntry {
  fingerprint: string
  counts: Record<string, number>
}

function getSkillUsagePath(): string {
  return join(getConfigDir(), 'skill-usage.json')
}

function readUsageFile(): SkillUsageFile {
  const stored = readJsonFileSafe<SkillUsageFile>(getSkillUsagePath())
  if (!stored || stored.version !== FILE_VERSION || typeof stored.files !== 'object') {
    return { version: FILE_VERSION, files: {}, updatedAt: Date.now() }
  }
  return stored
}

function writeUsageFile(data: SkillUsageFile): void {
  writeJsonFileAtomic(getSkillUsagePath(), { ...data, version: FILE_VERSION, updatedAt: Date.now() }, true)
}

/** 从一行 JSONL 里取出该轮激活的 Skill slug；一轮内同一 Skill 只算一次 */
function slugsFromLine(line: string): string[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return []
  }
  const record = parsed as { type?: unknown; skill_activations?: unknown }
  if (record.type !== 'user' && record.type !== 'result') return []
  const activations = record.skill_activations
  if (!Array.isArray(activations)) return []
  const slugs = new Set<string>()
  for (const activation of activations as SkillActivation[]) {
    if (typeof activation?.slug === 'string' && activation.slug) slugs.add(activation.slug)
  }
  return [...slugs]
}

/** 统计单个会话文件内各 Skill 的调用次数 */
function countFile(filePath: string): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const line of readFileSync(filePath, 'utf-8').split('\n')) {
    if (!line.trim()) continue
    for (const slug of slugsFromLine(line)) {
      counts[slug] = (counts[slug] ?? 0) + 1
    }
  }
  return counts
}

/**
 * 只重扫指纹变了的会话文件
 *
 * 在时间预算内尽量一次扫完，超预算就留给下一次调用，避免排行榜长时间卡住主进程。
 * 已被删除的会话从其明细里剔除。
 */
function rescanChangedFiles(): SkillUsageFile {
  const data = readUsageFile()
  const dir = getAgentSessionsDir()
  if (!existsSync(dir)) return data

  const startedAt = Date.now()
  const present = new Set(readdirSync(dir).filter((name) => name.endsWith('.jsonl')))
  for (const name of Object.keys(data.files)) {
    if (!present.has(name)) delete data.files[name]
  }

  for (const name of present) {
    if (Date.now() - startedAt > SCAN_TIME_BUDGET_MS) break
    const filePath = join(dir, name)
    let stat
    try {
      stat = statSync(filePath)
    } catch {
      continue
    }
    const fingerprint = `${stat.size}:${Math.round(stat.mtimeMs)}`
    if (data.files[name]?.fingerprint === fingerprint) continue

    try {
      data.files[name] = { fingerprint, counts: countFile(filePath) }
    } catch (error) {
      // 单个会话读失败只影响它自己的计数，不让整个排行榜失败
      console.warn(`[Skill 统计] 会话读取失败，本次跳过: ${name}`, error)
    }
  }

  writeUsageFile(data)
  return data
}

/** 把按文件存的明细汇总成 slug → 总次数 */
function aggregate(data: SkillUsageFile): Record<string, number> {
  const totals: Record<string, number> = {}
  for (const entry of Object.values(data.files)) {
    for (const [slug, count] of Object.entries(entry.counts)) {
      totals[slug] = (totals[slug] ?? 0) + count
    }
  }
  return totals
}

/**
 * 取调用次数排名前 N 的 Skill
 *
 * 每次调用先就地补扫变化的会话，因此刚跑完的那一轮也会算进来。
 */
export function getSkillUsageRanking(limit = 10): SkillUsageEntry[] {
  const totals = aggregate(rescanChangedFiles())
  const total = Object.values(totals).reduce((sum, value) => sum + value, 0)
  return Object.entries(totals)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(0, limit))
    .map(([slug, count], index) => ({
      rank: index + 1,
      slug,
      count,
      /** 占全部已统计调用的比例，0–100 */
      sharePercent: total > 0 ? Number(((count / total) * 100).toFixed(1)) : 0,
    }))
}

/**
 * 全部已统计的调用次数，用于排行榜副标题
 *
 * 与排行一样先就地补扫：两个函数都给同一个界面用，若只有一个会补扫，调用顺序
 * 就决定了数字对不对——会话删掉后总数会停在旧值。指纹没变时补扫只是 stat 一下。
 */
export function getSkillUsageTotal(): number {
  return Object.values(aggregate(rescanChangedFiles())).reduce((sum, value) => sum + value, 0)
}
