import { expect, test } from 'bun:test'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createServer } from 'node:http'
import { DesktopControlRun, DesktopControlCoordinator } from '../desktop-control'
import { startPiMcpTools } from './pi-mcp-tools'

test('Given 隔离 MCP 后端 When 握手发现并调用 Then 只暴露桌面白名单且正常传回结果', async () => {
  // 只用本机协议替身；不加载 Windows-MCP，不读屏幕或发送系统输入。
  const mcp = new McpServer({ name: 'desktop-fixture', version: '1.0.0' })
  let calls = 0
  mcp.registerTool('Snapshot', { description: '隔离快照', inputSchema: {} }, async () => {
    calls++
    return { content: [{ type: 'text', text: 'synthetic window' }] }
  })
  mcp.registerTool('PowerShell', { inputSchema: {} }, async () => ({ content: [] }))
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => crypto.randomUUID() })
  await mcp.connect(transport)
  const server = createServer((req, res) => { void transport.handleRequest(req, res) })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('missing fixture address')
  const config = { 'windows-desktop': { type: 'http', url: `http://127.0.0.1:${address.port}/mcp` } }
  const run = new DesktopControlRun(true, new DesktopControlCoordinator())
  try {
    expect(startPiMcpTools(config)).toBeUndefined()
    const source = startPiMcpTools(config, run)!
    const tools = (await source.read(source.servers, 'windows-desktop'))[0]!.tools
    expect(tools.map((tool) => tool.name)).toEqual(['mcp__windows_desktop__Snapshot'])
    const result = await tools[0]!.execute('fixture', {}, new AbortController().signal, undefined, {} as Parameters<(typeof tools)[number]['execute']>[4])
    expect(result.content).toEqual([{ type: 'text', text: 'synthetic window' }])
    expect(calls).toBe(1)
  } finally {
    await run.close()
    await mcp.close()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
