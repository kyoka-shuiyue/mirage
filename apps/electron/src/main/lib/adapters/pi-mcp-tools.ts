/**
 * Pi Runtime 用户 MCP 工具桥接层
 *
 * Pi SDK 没有等价的 mcpServers 参数，因此 Mirage 在主进程连接用户配置的 MCP server，并把 MCP tools
 * 映射成 Pi customTools。
 */

import { createHash } from 'node:crypto'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { ToolDefinition } from '@earendil-works/pi-coding-agent'
import type { AgentToolResult } from '@earendil-works/pi-agent-core'
import type { TextContent, ImageContent } from '@earendil-works/pi-ai'
import type { TSchema } from 'typebox'
import { Type } from 'typebox'
import { createManagedProxyFetch, type ManagedProxyFetch } from '../proxy-fetch'
import { sanitizeToolResultImageContent } from '../image-content-validation'
import { DESKTOP_SERVER_NAME, DESKTOP_TOOL_NAMES, type DesktopControlRun } from '../desktop-control'
import type { PiMcpBatch, PiMcpToolSource } from './pi-mcp-loadout'

const DEFAULT_MCP_REQUEST_TIMEOUT_MS = 60_000
const DEFAULT_MCP_STARTUP_TIMEOUT_MS = 30_000
const HTTP_SESSION_REJECTION_PATTERN = /missing session id|no valid session id provided|mcp-session-id header is required/i
const transportProxyFetches = new WeakMap<Transport, ManagedProxyFetch>()

interface PiMcpServerConfig {
  type?: unknown
  command?: unknown
  args?: unknown
  env?: unknown
  url?: unknown
  headers?: unknown
  startup_timeout_sec?: unknown
  timeout?: unknown
  proxyUrl?: unknown
  required?: unknown
}

/** 异步来源用于单独刷新远程服务的授权。 */
export type PiMcpServers = Record<string, PiMcpServerConfig | (() => Promise<PiMcpServerConfig>)>

type McpToolInfo = Awaited<ReturnType<Client['listTools']>>['tools'][number]

type McpCallToolResult = Awaited<ReturnType<Client['callTool']>>

interface McpConnection {
  client: Client
  transport: Transport
  close: () => Promise<void>
  proxyFetch?: ManagedProxyFetch
  tools?: McpToolInfo[]
  toolsPromise?: Promise<McpToolInfo[]>
}

interface McpConnectionEntry {
  promise: Promise<McpConnection>
  activeLeases: number
  stale: boolean
  closed: boolean
}

interface McpConnectionLease {
  key: string
  entry: McpConnectionEntry
  connection: McpConnection
}

interface McpToolBinding {
  serverName: string
  namespace: string
  originalToolName: string
  tool: McpToolInfo
  manager: PiMcpClientManager
  managerConfig: PiMcpServerConfig
  desktopRun?: DesktopControlRun
}

function stableStringify(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const obj = value as Record<string, unknown>
  return `{${Object.keys(obj).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`).join(',')}}`
}

function configHash(config: unknown): string {
  return createHash('sha256').update(stableStringify(config)).digest('hex').slice(0, 16)
}

function normalizeToolSegment(segment: string): string {
  const normalized = segment.replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '')
  if (!normalized) return 'unnamed'
  return /^[A-Za-z_]/.test(normalized) ? normalized : `_${normalized}`
}

function mcpToolName(serverName: string, toolName: string): string {
  return `mcp__${normalizeToolSegment(serverName)}__${normalizeToolSegment(toolName)}`
}

function getHeaders(config: PiMcpServerConfig): Record<string, string> | undefined {
  if (!config.headers || typeof config.headers !== 'object') return undefined
  const headers: Record<string, string> = {}
  for (const [key, value] of Object.entries(config.headers as Record<string, unknown>)) {
    if (typeof value === 'string') headers[key] = value
  }
  return Object.keys(headers).length > 0 ? headers : undefined
}

function getTimeoutMs(config: PiMcpServerConfig): number {
  const timeoutSec = typeof config.startup_timeout_sec === 'number'
    ? config.startup_timeout_sec
    : typeof config.timeout === 'number'
      ? config.timeout
      : undefined
  if (!timeoutSec || !Number.isFinite(timeoutSec) || timeoutSec <= 0) return DEFAULT_MCP_STARTUP_TIMEOUT_MS
  return Math.max(1, Math.min(2_147_483_647, Math.round(timeoutSec * 1000)))
}

function getProxyFetch(config: PiMcpServerConfig): ManagedProxyFetch | undefined {
  return typeof config.proxyUrl === 'string' && config.proxyUrl.trim()
    ? createManagedProxyFetch(config.proxyUrl)
    : undefined
}

function createTransport(name: string, config: PiMcpServerConfig): Transport | undefined {
  const type = config.type
  if (type === 'stdio') {
    if (typeof config.command !== 'string' || !config.command.trim()) {
      console.warn(`[Pi MCP] MCP 服务器 ${name} 缺少 command，已跳过`)
      return undefined
    }
    const env = typeof config.env === 'object' && config.env
      ? Object.fromEntries(Object.entries(config.env as Record<string, unknown>).filter(([, value]) => typeof value === 'string')) as Record<string, string>
      : undefined
    return new StdioClientTransport({
      command: config.command,
      args: Array.isArray(config.args) ? config.args.filter((arg): arg is string => typeof arg === 'string') : undefined,
      env,
      stderr: 'inherit',
    })
  }

  if (type === 'http') {
    if (typeof config.url !== 'string' || !config.url.trim()) {
      console.warn(`[Pi MCP] MCP 服务器 ${name} 缺少 url，已跳过`)
      return undefined
    }
    const headers = getHeaders(config)
    const proxyFetch = getProxyFetch(config)
    const transport = new StreamableHTTPClientTransport(new URL(config.url), {
      requestInit: headers ? { headers } : undefined,
      fetch: proxyFetch?.fetch,
    })
    if (proxyFetch) transportProxyFetches.set(transport, proxyFetch)
    return transport
  }

  if (type === 'sse') {
    if (typeof config.url !== 'string' || !config.url.trim()) {
      console.warn(`[Pi MCP] MCP 服务器 ${name} 缺少 url，已跳过`)
      return undefined
    }
    const headers = getHeaders(config)
    const proxyFetch = getProxyFetch(config)
    const transport = new SSEClientTransport(new URL(config.url), {
      requestInit: headers ? { headers } : undefined,
      fetch: proxyFetch?.fetch,
      eventSourceInit: headers || proxyFetch
        ? ({
          fetch: (input: RequestInfo | URL, init?: RequestInit) => {
            const mergedHeaders = new Headers(init?.headers)
            for (const [key, value] of Object.entries(headers ?? {})) mergedHeaders.set(key, value)
            return (proxyFetch?.fetch ?? fetch)(input, { ...init, headers: mergedHeaders })
          },
        })
        : undefined,
    })
    if (proxyFetch) transportProxyFetches.set(transport, proxyFetch)
    return transport
  }

  console.warn(`[Pi MCP] MCP 服务器 ${name} 使用暂不支持的类型 ${String(type)}，已跳过`)
  return undefined
}

function isObjectSchema(schema: unknown): schema is Record<string, unknown> {
  return !!schema && typeof schema === 'object' && !Array.isArray(schema)
}

function toTypeBoxSchema(schema: unknown): TSchema {
  if (!isObjectSchema(schema)) return Type.Object({})
  if (schema.type !== 'object') return Type.Object({})
  return Type.Unsafe(schema)
}

function stringifyForTool(content: unknown): string {
  if (typeof content === 'string') return content
  try {
    return JSON.stringify(content, null, 2)
  } catch {
    return String(content)
  }
}

function convertMcpResult(result: McpCallToolResult): AgentToolResult<unknown> {
  const content: Array<TextContent | ImageContent> = []

  if ('content' in result && Array.isArray(result.content)) {
    for (const block of result.content) {
      if (block.type === 'text') {
        content.push({ type: 'text', text: block.text })
      } else if (block.type === 'image') {
        content.push({ type: 'image', data: block.data, mimeType: block.mimeType })
      } else {
        content.push({ type: 'text', text: stringifyForTool(block) })
      }
    }
  } else if ('toolResult' in result) {
    content.push({ type: 'text', text: stringifyForTool(result.toolResult) })
  }

  if ('structuredContent' in result && result.structuredContent !== undefined) {
    content.push({ type: 'text', text: `structuredContent:\n${stringifyForTool(result.structuredContent)}` })
  }

  if (content.length === 0) {
    content.push({ type: 'text', text: stringifyForTool(result) })
  }

  if ('isError' in result && result.isError) {
    content.unshift({ type: 'text', text: 'MCP tool returned isError=true.' })
  }

  return {
    content: sanitizeToolResultImageContent(content),
    details: result,
  } as AgentToolResult<unknown>
}

class PiMcpClientManager {
  private lifetime = new AbortController()
  get signal(): AbortSignal { return this.lifetime.signal }

  private readonly connections = new Map<string, McpConnectionEntry>()
  private lifecycleGeneration = 0

  /**
   * 关闭所有活跃的 MCP 连接，释放 stdio 子进程和网络资源。
   * 应在 app quit 或 agent session 结束时调用。
   */
  async dispose(): Promise<void> {
    this.lifecycleGeneration += 1
    const entries = [...this.connections.values()]
    this.connections.clear()
    this.lifetime.abort()
    this.lifetime = new AbortController()
    await Promise.allSettled(
      entries.map(async (entry) => {
        try {
          const conn = await entry.promise
          await conn.close()
        } catch {
          // 连接本身就失败了，忽略
        }
      }),
    )
  }

  async listTools(serverName: string, config: PiMcpServerConfig): Promise<McpToolInfo[]> {
    return this.executeWithSessionRecovery(serverName, config, undefined, async (connection) => {
      if (connection.tools) return connection.tools
      if (!connection.toolsPromise) {
        connection.toolsPromise = connection.client.listTools(undefined, { timeout: DEFAULT_MCP_REQUEST_TIMEOUT_MS })
          .then((result) => {
            connection.tools = result.tools
            return result.tools
          })
          .catch((error) => {
            connection.toolsPromise = undefined
            throw error
          })
      }
      return connection.toolsPromise
    })
  }

  async callTool(serverName: string, config: PiMcpServerConfig, toolName: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpCallToolResult> {
    return this.executeWithSessionRecovery(serverName, config, signal, (connection) =>
      connection.client.callTool(
        { name: toolName, arguments: args },
        undefined,
        { signal, timeout: DEFAULT_MCP_REQUEST_TIMEOUT_MS, resetTimeoutOnProgress: true },
      ))
  }

  private async executeWithSessionRecovery<T>(
    serverName: string,
    config: PiMcpServerConfig,
    signal: AbortSignal | undefined,
    operation: (connection: McpConnection) => Promise<T>,
  ): Promise<T> {
    const lifecycleGeneration = this.lifecycleGeneration
    const lease = await this.acquireConnection(serverName, config)
    let leaseReleased = false
    try {
      try {
        return await operation(lease.connection)
      } catch (error) {
        if (!this.isRejectedHttpSession(error, lease.connection)) {
          throw error
        }

        this.markConnectionStale(lease)
        await this.releaseConnection(lease)
        leaseReleased = true
        if (signal?.aborted || this.lifecycleGeneration !== lifecycleGeneration) throw error

        console.info(`[Pi MCP] MCP 服务器 ${serverName} Session 已失效，正在重新握手`)

        const replacement = await this.acquireConnection(serverName, config)
        try {
          try {
            return await operation(replacement.connection)
          } catch (retryError) {
            if (this.isRejectedHttpSession(retryError, replacement.connection)) {
              this.markConnectionStale(replacement)
            }
            throw retryError
          }
        } finally {
          await this.releaseConnection(replacement)
        }
      }
    } finally {
      if (!leaseReleased) {
        await this.releaseConnection(lease)
      }
    }
  }

  private isRejectedHttpSession(error: unknown, connection: McpConnection): boolean {
    if (!(connection.transport instanceof StreamableHTTPClientTransport)) return false
    if (connection.transport.sessionId === undefined) return false
    if (!(error instanceof StreamableHTTPError)) return false
    if (error.code === 404) return true
    return error.code === 400 && HTTP_SESSION_REJECTION_PATTERN.test(error.message)
  }

  private async acquireConnection(serverName: string, config: PiMcpServerConfig): Promise<McpConnectionLease> {
    const key = `${serverName}:${configHash(config)}`
    let entry = this.connections.get(key)

    if (!entry) {
      let createdEntry!: McpConnectionEntry
      const promise = this.createConnection(serverName, config, () => {
        createdEntry.stale = true
        createdEntry.closed = true
        if (this.connections.get(key) === createdEntry) {
          this.connections.delete(key)
        }
      }).catch((error) => {
        createdEntry.stale = true
        if (this.connections.get(key) === createdEntry) {
          this.connections.delete(key)
        }
        throw error
      })
      createdEntry = {
        promise,
        activeLeases: 0,
        stale: false,
        closed: false,
      }
      entry = createdEntry
      this.connections.set(key, entry)
    }

    entry.activeLeases += 1
    try {
      return {
        key,
        entry,
        connection: await entry.promise,
      }
    } catch (error) {
      entry.activeLeases -= 1
      throw error
    }
  }

  private markConnectionStale(lease: McpConnectionLease): void {
    lease.entry.stale = true
    if (this.connections.get(lease.key) === lease.entry) {
      this.connections.delete(lease.key)
    }
  }

  private async releaseConnection(lease: McpConnectionLease): Promise<void> {
    lease.entry.activeLeases -= 1
    if (!lease.entry.stale || lease.entry.closed || lease.entry.activeLeases > 0) return
    try {
      await lease.connection.close()
    } catch {
      // Session 已由服务端终止，关闭旧 transport 失败不影响重新握手。
    }
  }

  private async createConnection(
    serverName: string,
    config: PiMcpServerConfig,
    onClose: () => void,
  ): Promise<McpConnection> {
    const transport = createTransport(serverName, config)
    if (!transport) throw new Error(`无法创建 MCP transport: ${serverName}`)
    const proxyFetch = transportProxyFetches.get(transport)

    const client = new Client({ name: 'proma-pi-agent-mcp-bridge', version: '0.1.0' }, { capabilities: {} })
    try {
      // SDK 的请求超时不含 transport.start()，SSE 端点未响应时也要及时结束。
      const timeout = getTimeoutMs(config)
      const signal = AbortSignal.any([this.signal, AbortSignal.timeout(timeout)])
      await waitForMcp(client.connect(transport, { timeout, signal }), signal)
    } catch (error) {
      try { await transport.close() } catch { /* connection setup already failed */ }
      await proxyFetch?.close()
      throw error
    }

    let closing = false

    const previousOnError = transport.onerror
    transport.onerror = (error) => {
      previousOnError?.(error)
      if (!closing) {
        console.warn(`[Pi MCP] MCP 服务器 ${serverName} 传输错误`)
      }
    }
    const previousOnClose = transport.onclose
    transport.onclose = () => {
      closing = true
      previousOnClose?.()
      onClose()
    }

    return {
      client,
      transport,
      close: async () => {
        closing = true
        try {
          await transport.close()
        } finally {
          await proxyFetch?.close()
        }
      },
    }
  }
}

const manager = new PiMcpClientManager()

function createPiMcpToolDefinition(binding: McpToolBinding): ToolDefinition {
  const toolName = mcpToolName(binding.namespace, binding.originalToolName)
  const description = binding.tool.description || `Call MCP tool ${binding.originalToolName} from server ${binding.serverName}`

  return {
    name: toolName,
    label: toolName,
    description,
    promptSnippet: `${toolName}: ${description}`,
    parameters: toTypeBoxSchema(binding.tool.inputSchema),
    async execute(_toolCallId, params, signal) {
      const args = isObjectSchema(params) ? params as Record<string, unknown> : {}
      const call = () => binding.manager.callTool(binding.serverName, binding.managerConfig, binding.originalToolName, args, signal)
      const result = binding.desktopRun ? await binding.desktopRun.execute(call, signal) : await call()
      return convertMcpResult(result)
    },
  } as ToolDefinition
}

/** 每轮拥有独立的工具清单。共享连接只缓存 MCP 原始定义，不缓存任何会话的权限或回调。 */
export function startPiMcpTools(servers: PiMcpServers, desktopRun?: DesktopControlRun): PiMcpToolSource | undefined {
  const pending = new Map<string, Promise<PiMcpBatch>>()
  const ready = new Map<string, PiMcpBatch>()
  const desktopManager = new PiMcpClientManager()
  const desktopNamespace = normalizeToolSegment(DESKTOP_SERVER_NAME)
  const reserved = new Set(Object.keys(servers).map(normalizeToolSegment))
  const claimed = new Set<string>()

  for (const [server, prepare] of Object.entries(servers)) {
    const desktop = server === DESKTOP_SERVER_NAME
    if (desktop && !desktopRun?.allowed) continue
    const base = normalizeToolSegment(server)
    if (!desktop && base === desktopNamespace) continue
    // 先按配置顺序确定名称。归一化同名（如 docs-a 与 docs_a）不能因握手快慢而切换操作对象。
    let namespace = base
    if (claimed.has(base)) {
      namespace = `${base}_${configHash(server).slice(0, 8)}`
      while (claimed.has(namespace) || reserved.has(namespace)) namespace += '_2'
    }
    claimed.add(namespace)
    const target = desktop ? desktopManager : manager
    if (desktop) desktopRun?.setCleanup(() => desktopManager.dispose())
    const lifetime = target.signal
    // 每个服务独立准备凭据、握手、列工具。即使没有模型调用等待，也消费所有失败。
    const discover = async (): Promise<PiMcpBatch> => {
      try {
        const config = typeof prepare === 'function'
          ? await waitForMcp(prepare(), AbortSignal.any([lifetime, AbortSignal.timeout(DEFAULT_MCP_STARTUP_TIMEOUT_MS)]))
          : prepare
        lifetime.throwIfAborted()
        const listed = await target.listTools(server, config)
        lifetime.throwIfAborted()
        const tools = listed.filter((tool) => !desktop || DESKTOP_TOOL_NAMES.has(tool.name))
          .map((tool) => createPiMcpToolDefinition({
            serverName: server,
            namespace,
            originalToolName: tool.name,
            tool,
            manager: target,
            managerConfig: config,
            desktopRun: desktop ? desktopRun : undefined,
          }))
        return { server, tools }
      } catch {
        if (!lifetime.aborted) console.warn(`[Pi MCP] ${server} 未能连接或获取工具，其他服务可继续使用`)
        return { server, tools: [], failed: true }
      }
    }
    pending.set(server, discover().then((batch) => {
      ready.set(server, batch)
      return batch
    }))
  }
  if (pending.size === 0) return undefined

  return {
    servers: [...pending.keys()],
    async read(names, waitFor, signal) {
      signal?.throwIfAborted()
      if (waitFor !== undefined) {
        const target = pending.get(waitFor)
        if (!target || !names.includes(waitFor)) throw new Error('当前会话未启用此 MCP 服务')
        // 取消只解除本轮等待；其他会话可能共用同一个握手。
        return [await waitForMcp(target, signal)]
      }
      return names.flatMap((name) => ready.get(name) ?? [])
    },
  }
}

/** 信号仅取消当前等待，不中断底层共享 Promise。 */
async function waitForMcp<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  signal.throwIfAborted()
  const cancelled = Promise.withResolvers<never>()
  const abort = (): void => cancelled.reject(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  try {
    return await Promise.race([promise, cancelled.promise])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

/**
 * 关闭所有 MCP 连接。应在 app quit 时调用以清理 stdio 子进程。
 */
export async function disposePiMcpConnections(): Promise<void> {
  await manager.dispose()
}
