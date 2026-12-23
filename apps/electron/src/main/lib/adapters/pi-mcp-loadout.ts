import type { ExtensionAPI, ExtensionFactory, ToolDefinition } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'

/** 只有工具定义跨进程。连接配置、客户端和凭据始终留在主进程。 */
export interface PiMcpBatch {
  server: string
  tools: ToolDefinition[]
  failed?: boolean
}

export interface PiMcpToolSource {
  servers: string[]
  /** 未指定 waitFor 时只取已经就绪的服务，不等网络。 */
  read(names: string[], waitFor?: string, signal?: AbortSignal): Promise<PiMcpBatch[]>
}

const CONNECT = 'ConnectMcp'

/**
 * 只挂载本次查询显式传入的服务。先声明就绪工具，后到的由 Pi 在下个模型请求前补入。
 * ConnectMcp 只等工具目录，实际操作始终经独立的原名工具和原有的权限包装。
 */
export async function createPiMcpLoadout(
  source: PiMcpToolSource,
  reserved: string[],
  wrap: (tool: ToolDefinition) => ToolDefinition,
) {
  const pending = new Set(source.servers)
  const failed = new Set<string>()
  const taken = new Set(reserved)
  const activated = new Set<string>()
  const counts = new Map<string, number>()
  const initial: ToolDefinition[] = []
  let api: ExtensionAPI
  let declaredServers: string[] = []

  function syncActive(): void {
    // 从旧对话恢复时，Pi 可能沿用上次已移除连接入口的工具清单。
    const servers = source.servers.filter((name) => pending.has(name) || failed.has(name))
    // 只保留尚未取到目录的服务，避免模型反复连接已就绪的服务。
    if (servers.length && servers.length !== declaredServers.length) {
      api.registerTool(connector(servers))
      declaredServers = servers
    }
    const current = api.getActiveTools()
    const next = new Set(current)
    for (const name of activated) next.add(name)
    if (servers.length) next.add(CONNECT)
    else next.delete(CONNECT)
    if (next.size !== current.length || current.some((name) => !next.has(name))) {
      api.setActiveTools([...next])
    }
  }

  async function collect(register: (tool: ToolDefinition) => void, signal?: AbortSignal, waitFor?: string): Promise<void> {
    if (!pending.size) return
    const batches = await source.read([...pending], waitFor, signal)
    signal?.throwIfAborted()
    for (const batch of batches) {
      if (!pending.delete(batch.server)) continue
      if (batch.failed) {
        failed.add(batch.server)
        continue
      }
      let count = 0
      for (const tool of batch.tools) {
        if (!tool.name.startsWith('mcp__') || taken.has(tool.name)) continue
        register(wrap(tool))
        taken.add(tool.name)
        activated.add(tool.name)
        count++
      }
      counts.set(batch.server, count)
    }
  }

  // 预热好的工具随首批 customTools 一次注册，避免逐个重建完整的 Pi 工具清单。
  await collect((tool) => initial.push(tool))

  function connector(servers: string[]): ToolDefinition {
    return wrap({
      name: CONNECT,
      label: '连接 MCP 服务',
      description: '仅当任务需要某个 MCP 服务且它的工具尚未列出时，等待该服务连接。成功后直接调用新出现的工具。不要预先等待无关服务。',
      parameters: Type.Object({ server: Type.String({ enum: servers, description: '需要的 MCP 服务名称' }) }),
      async execute(_id, input, signal) {
        const server = (input as { server: string }).server
        if (!servers.includes(server)) throw new Error('当前会话未启用此 MCP 服务')
        if (pending.has(server)) await collect((tool) => api.registerTool(tool), signal, server)
        const unavailable = failed.delete(server)
        syncActive()
        if (unavailable || !counts.has(server)) throw new Error(`MCP 服务「${server}」连接失败，请检查该服务的配置或授权。其他工具仍可使用。`)
        const count = counts.get(server)
        const text = count ? `已连接「${server}」，可直接调用该服务的 ${count} 个工具。` : `「${server}」没有可用工具。`
        return { content: [{ type: 'text', text }], details: { server, count } }
      },
    })
  }

  // 展开 Skill 也会 reload 资源，只有当前会话实际运行的扩展可以接管工具注册。
  const extension: ExtensionFactory = (pi) => {
    pi.on('before_agent_start', async () => {
      api = pi
      if (pending.size) await collect((tool) => api.registerTool(tool))
      syncActive()
    })
  }
  return {
    initial,
    extension,
    async refresh(signal?: AbortSignal) {
      if (!pending.size) return
      await collect((tool) => api.registerTool(tool), signal)
      syncActive()
    },
  }
}
