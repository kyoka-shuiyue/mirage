/**
 * 记录各生图模型实际接受/拒绝过的尺寸。
 *
 * /images/generations 没有能力查询接口；对未识别的模型，这份记录是下次提示 Agent 的唯一依据。
 * 只保存模型 ID 与尺寸字符串，不含凭据或图片内容。
 */

import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { getConfigDir } from './config-paths'
import { readJsonFileSafe, writeJsonFileAtomic } from './safe-file'

const MAX_SIZES_PER_LIST = 12

export interface ModelSizeMemory {
  /** 生成成功过的尺寸（最近的在前） */
  verified: string[]
  /** 接口明确拒绝过的尺寸 */
  rejected: string[]
  /** 从接口报错中解析出的可用尺寸 */
  allowedFromError?: string[]
}

interface SizeMemoryFile {
  models: Record<string, ModelSizeMemory>
}

function memoryPath(): string {
  return join(getConfigDir(), 'image-generation-sizes.json')
}

function readMemory(path = memoryPath()): SizeMemoryFile {
  const stored = readJsonFileSafe<Partial<SizeMemoryFile>>(path)
  return { models: stored?.models && typeof stored.models === 'object' ? stored.models : {} }
}

function pushUnique(list: string[], value: string): string[] {
  return [value, ...list.filter((item) => item !== value)].slice(0, MAX_SIZES_PER_LIST)
}

export function getModelSizeMemory(model: string, path = memoryPath()): ModelSizeMemory {
  const entry = readMemory(path).models[model]
  return {
    verified: Array.isArray(entry?.verified) ? entry.verified : [],
    rejected: Array.isArray(entry?.rejected) ? entry.rejected : [],
    ...(Array.isArray(entry?.allowedFromError) && entry.allowedFromError.length > 0 ? { allowedFromError: entry.allowedFromError } : {}),
  }
}

function update(model: string, path: string, change: (entry: ModelSizeMemory) => ModelSizeMemory): void {
  const memory = readMemory(path)
  memory.models[model] = change(getModelSizeMemory(model, path))
  mkdirSync(join(path, '..'), { recursive: true })
  writeJsonFileAtomic(path, memory)
}

export function recordImageSizeAccepted(model: string, size: string, path = memoryPath()): void {
  update(model, path, (entry) => ({
    ...entry,
    verified: pushUnique(entry.verified, size),
    rejected: entry.rejected.filter((item) => item !== size),
  }))
}

/** 报错里像是尺寸问题时返回 true；同时尝试解析报错中列出的可用尺寸。 */
export function recordImageSizeRejectedIfRelevant(model: string, size: string, errorMessage: string, path = memoryPath()): boolean {
  if (!/size|尺寸|resolution|dimension|分辨率|width|height/i.test(errorMessage)) return false
  const allowed = [...new Set([...errorMessage.matchAll(/\b(\d{3,5})\s*[x×]\s*(\d{3,5})\b/gi)].map((m) => `${m[1]}x${m[2]}`))]
    .filter((item) => item !== size)
  update(model, path, (entry) => ({
    ...entry,
    rejected: pushUnique(entry.rejected, size),
    ...(allowed.length > 0 ? { allowedFromError: allowed.slice(0, MAX_SIZES_PER_LIST) } : {}),
  }))
  return true
}

/** 给 Agent 的实测补充说明；没有记录时返回空字符串。 */
export function describeModelSizeMemory(memory: ModelSizeMemory): string {
  const parts: string[] = []
  if (memory.verified.length) parts.push(`实测可用：${memory.verified.join('、')}`)
  if (memory.allowedFromError?.length) parts.push(`接口报错提示可用：${memory.allowedFromError.join('、')}`)
  if (memory.rejected.length) parts.push(`接口拒绝过：${memory.rejected.join('、')}`)
  return parts.join('；')
}
