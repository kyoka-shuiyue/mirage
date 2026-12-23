/**
 * Agent 已成功读取的图片：允许在本会话的执行过程里显示缩略图。
 *
 * 模型常把临时裁切图写到授权目录之外（如 /tmp），Read 工具已把图片内容交给模型，
 * 但预览授权会拒绝显示，界面只剩「图片无法读取」。这里只放行「同一会话里
 * Read 成功返回图片」的那几个文件，其他越界路径仍按原规则拒绝。
 */

import { statSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { normalizePathForCompare } from '@proma/shared'
import type { SDKMessage } from '@proma/shared'

const IMAGE_PATH_RE = /\.(png|jpe?g|gif|webp|bmp)$/i
const MAX_IMAGES_PER_SESSION = 500

interface ToolUseLike { type?: string; id?: string; name?: string; input?: Record<string, unknown> }
interface ToolResultLike { type?: string; tool_use_id?: string; is_error?: boolean; content?: unknown }

function contentBlocks(message: SDKMessage): unknown[] {
  const content = (message as { message?: { content?: unknown } }).message?.content
  return Array.isArray(content) ? content : []
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((item) => (item && typeof item === 'object' && 'text' in item && typeof item.text === 'string' ? item.text : '')).join('\n')
}

/**
 * 从会话消息中找出 Read 成功返回图片的路径（按 cwd 解析为绝对路径）。
 * 只认 Pi Read 的图片结果文案，避免把读取失败或文本文件算进来。
 */
export function collectAgentReadImagePaths(messages: SDKMessage[], cwd: string | undefined): string[] {
  const readPaths = new Map<string, string>()
  for (const message of messages) {
    if (message.type !== 'assistant') continue
    for (const block of contentBlocks(message) as ToolUseLike[]) {
      if (block?.type !== 'tool_use' || block.name !== 'Read' || !block.id) continue
      const path = block.input?.file_path ?? block.input?.path
      if (typeof path === 'string' && IMAGE_PATH_RE.test(path.trim())) readPaths.set(block.id, path.trim())
    }
  }
  const images: string[] = []
  for (const message of messages) {
    if (message.type !== 'user') continue
    for (const block of contentBlocks(message) as ToolResultLike[]) {
      if (block?.type !== 'tool_result' || block.is_error || !block.tool_use_id) continue
      const path = readPaths.get(block.tool_use_id)
      if (!path || !/^Read image file \[/m.test(resultText(block.content))) continue
      images.push(isAbsolute(path) || !cwd ? resolve(path) : resolve(cwd, path))
      if (images.length >= MAX_IMAGES_PER_SESSION) return images
    }
  }
  return images
}

interface CacheEntry { mtimeMs: number; size: number; paths: Set<string> }
const cache = new Map<string, CacheEntry>()

/**
 * 判断 path 是否为本会话 Agent 读取过的图片。按会话消息文件的修改时间缓存，
 * 新的 Read 写入后自动重新扫描。
 */
export function isAgentReadImage(input: {
  sessionId: string
  path: string
  messagesPath: string
  cwd: string | undefined
  loadMessages: () => SDKMessage[]
}): boolean {
  if (!IMAGE_PATH_RE.test(input.path)) return false
  let stats
  try { stats = statSync(input.messagesPath) } catch { return false }
  let entry = cache.get(input.sessionId)
  if (!entry || entry.mtimeMs !== stats.mtimeMs || entry.size !== stats.size) {
    const paths = new Set(collectAgentReadImagePaths(input.loadMessages(), input.cwd).map(normalizePathForCompare))
    entry = { mtimeMs: stats.mtimeMs, size: stats.size, paths }
    cache.set(input.sessionId, entry)
  }
  return entry.paths.has(normalizePathForCompare(resolve(input.path)))
}
