import { get } from 'node:http'
import type { PiAgentQueryOptions } from './pi-agent-adapter'

const maxCatalogBytes = 2 * 1024 * 1024

interface LocalLimits {
  maxTokens: number
  contextWindow: number
}

/** 只认精确、唯一的模型 ID 和明确的单次输出上限。上下文大小本身不代表可输出的长度。 */
export function declaredLimits(payload: unknown, id: string, fallback: number, window: number): LocalLimits | undefined {
  if (!payload || typeof payload !== 'object' || !('data' in payload) || !Array.isArray(payload.data)) return
  const rows = (payload.data as unknown[]).filter((item): item is Record<string, unknown> =>
    !!item && typeof item === 'object' && 'id' in item && item.id === id)
  if (rows.length !== 1) return
  const row = rows[0]!
  const limit = row.max_output_tokens
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit <= 0 || limit > window) return
  let contextWindow = window
  for (const field of ['context_window', 'context_length']) {
    const size = row[field]
    if (size == null) continue
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < limit) return
    // 路由的实际窗口可能小于型号推断值。不能把较大的新输出上限套在较大的推断窗口上。
    contextWindow = Math.min(contextWindow, size)
  }
  // 单次输出和窗口都未改变时沿用原值。网关给出的较低上限也必须遵守。
  if (limit === fallback && contextWindow === window) return
  // 上调最多两倍，实际请求仍由 Pi 按输入长度和上下文剩余空间裁定。
  return { maxTokens: Math.min(limit, fallback * 2), contextWindow }
}

/** 只探测当前自定义回环网关同一端口的公开目录。无凭据、代理、跳转、会话信息或后台刷新。 */
export async function localPersistentLimits(
  input: PiAgentQueryOptions, fallback: number, contextWindow: number,
): Promise<LocalLimits | undefined> {
  if (input.provider !== 'custom' || !input.workMode?.persistent || !input.workMode.enhanced
    || input.permissionMode === 'plan' || input.compactRequest || input.outputFormat || input.maxBudgetUsd != null
    || input.workMode.allowCreative === false || !input.model || !input.baseUrl) return
  let url: URL
  try { url = new URL(input.baseUrl) } catch { return }
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
    || !Number(url.port) || url.username || url.password || url.search || url.hash
    || !/^\/v1\/?$/.test(url.pathname)) return
  const modelId = input.model
  return new Promise<LocalLimits | undefined>(resolve => {
    const signal = AbortSignal.timeout(600)
    // 兼容有些运行时中止 HTTP 后只关闭连接、没有触发 request.error 的情况。
    signal.addEventListener('abort', () => resolve(undefined), { once: true })
    const request = get({
      hostname: url.hostname === '[::1]' ? '::1' : '127.0.0.1',
      port: Number(url.port), path: '/v1/models', agent: false,
      headers: { Accept: 'application/json' }, signal,
    }, response => {
      if (response.statusCode !== 200 || Number(response.headers['content-length']) > maxCatalogBytes) {
        response.destroy()
        return resolve(undefined)
      }
      const parts: Buffer[] = []
      let bytes = 0
      response.on('error', () => resolve(undefined))
      response.on('aborted', () => resolve(undefined))
      response.on('data', (chunk: Buffer) => {
        bytes += chunk.length
        if (bytes > maxCatalogBytes) {
          response.destroy()
          return resolve(undefined)
        }
        parts.push(chunk)
      })
      response.on('end', () => {
        try { resolve(declaredLimits(JSON.parse(Buffer.concat(parts).toString('utf8')), modelId, fallback, contextWindow)) }
        catch { resolve(undefined) }
      })
    })
    request.on('error', () => resolve(undefined))
  }).catch(() => undefined)
}
