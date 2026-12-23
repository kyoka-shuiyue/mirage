import { expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Type } from 'typebox'
import type { SDKMessage, AgentRuntimeFeedback } from '@proma/shared'
import { PiAgentAdapter, type PiAgentQueryOptions } from './pi-agent-adapter'
import { disposePiMcpConnections, startPiMcpTools } from './pi-mcp-tools'
import { DesktopControlRun } from '../desktop-control'

function gate() {
  let open!: () => void
  const promise = new Promise<void>((resolve) => { open = resolve })
  return { promise, open }
}

interface Step {
  name: string
  args?: Record<string, string>
}

interface ModelRequest {
  tools: Array<{ function: { name: string; parameters: unknown } }>
  messages: unknown[]
}

const echo = 'mcp__docs__Echo'
const access = 'PRIVATE_FIXTURE_TOKEN'
const connect = { name: 'ConnectMcp', args: { server: 'docs' } }
const call = { name: echo, args: { text: 'fixture' } }

/** 真实 HTTP 和模型串流，工具清单必须等测试显式放行。 */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'mirage-mcp-'))
  const started = gate()
  const list = gate()
  const requests: ModelRequest[] = []
  const actions: unknown[] = []
  const steps: Step[] = []
  const permissions: string[] = []
  const progress: AgentRuntimeFeedback[] = []
  let catalogs = 0
  let sdkId: string | undefined
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname === '/mcp') {
        if (request.method !== 'POST') return new Response(null, { status: 405 })
        if (request.headers.get('authorization') !== access) return new Response(null, { status: 401 })
        const rpc = await request.json() as { id?: number; method: string; params: Record<string, unknown> }
        if (rpc.id == null) return new Response(null, { status: 202 })
        const reply = (result: object) => Response.json({ jsonrpc: '2.0', id: rpc.id, result })
        if (rpc.method === 'initialize') {
          return reply({ protocolVersion: rpc.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } })
        }
        if (rpc.method === 'tools/list') {
          catalogs++
          started.open()
          await list.promise
          return reply({ tools: [{ name: 'Echo', description: '隔离测试', inputSchema: {
            type: 'object', properties: { text: { type: 'string' } }, required: ['text'],
          } }] })
        }
        if (rpc.method === 'tools/call') {
          actions.push(rpc.params.arguments)
          return reply({ content: [{ type: 'text', text: 'MCP_FIXTURE_RESULT' }] })
        }
        return new Response(null, { status: 400 })
      }
      requests.push(await request.json() as ModelRequest)
      const step = steps.shift()
      const delta = step
        ? { role: 'assistant', tool_calls: [{ index: 0, id: 'call-' + requests.length, type: 'function',
          function: { name: step.name, arguments: JSON.stringify(step.args ?? {}) } }] }
        : { role: 'assistant', content: '已完成' }
      const chunk = (item: object, end: string | null) => 'data: ' + JSON.stringify({
        id: 'mcp-fixture', object: 'chat.completion.chunk', model: 'fixture-model',
        choices: [{ index: 0, delta: item, finish_reason: end }],
      }) + '\n\n'
      return new Response(chunk(delta, null) + chunk({}, step ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  const config = { type: 'http', url: `http://127.0.0.1:${server.port}/mcp`, headers: { authorization: access } }
  const adapter = new PiAgentAdapter()
  async function run(options: Partial<PiAgentQueryOptions>) {
    const messages: SDKMessage[] = []
    const input: PiAgentQueryOptions = {
      sessionId: 'mcp-test', provider: 'custom', model: 'fixture-model', apiKey: 'loopback-only',
      baseUrl: `http://127.0.0.1:${server.port}/v1`, prompt: 'Test the specified tool.', cwd: root,
      piAgentDir: join(root, 'agent'), piSessionDir: join(root, 'sessions'),
      systemPrompt: 'Local fixture only', permissionMode: 'bypassPermissions', maxTurns: 6,
      canUseTool: async (name) => { permissions.push(name); return { behavior: 'allow' } },
      onSessionId: (id) => { sdkId = id },
      onRuntimeFeedback: (event) => progress.push(event),
      ...options,
    }
    for await (const message of adapter.query(input)) messages.push(message)
    return messages
  }
  return {
    run, adapter, config, list, started, steps, requests, actions, permissions, progress,
    tools: (index: number) => requests[index]?.tools.map((tool) => tool.function.name) ?? [],
    get catalogs() { return catalogs },
    get sdkId() { return sdkId },
    async close() { list.open(); await disposePiMcpConnections(); server.stop(true) },
  }
}

test('给定慢连接、无关服务阻塞及授权失败，首条消息照发，点名后同一轮可用且保留原权限', async () => {
  const f = fixture()
  const neverNeeded = gate()
  try {
    const source = startPiMcpTools({
      docs: f.config,
      unrelated: async () => { await neverNeeded.promise; throw new Error(access) },
      broken: async () => { throw new Error(access) },
    })!
    await f.started.promise
    expect((await source.read(source.servers)).map((batch) => batch.server)).toEqual(['broken'])
    f.steps.push(connect, call)
    const messages = await f.run({
      mcpSource: source,
      canUseTool: async (name, input) => {
        f.permissions.push(name)
        if (name === 'ConnectMcp') setTimeout(f.list.open, 60)
        return { behavior: 'allow', updatedInput: name === echo ? { text: 'approved' } : input }
      },
    })
    expect(f.tools(0)).toContain('ConnectMcp')
    expect(f.tools(0)).not.toContain(echo)
    expect(f.tools(1)).toContain(echo)
    expect(f.requests[1]?.tools.find((tool) => tool.function.name === echo)?.function.parameters).toMatchObject({ required: ['text'] })
    expect(f.permissions).toEqual(['ConnectMcp', echo])
    expect(f.actions).toEqual([{ text: 'approved' }])
    expect(JSON.stringify(f.requests[2]?.messages)).toContain('MCP_FIXTURE_RESULT')
    expect(JSON.stringify(f.progress)).toContain('正在连接 MCP 服务「docs」')
    expect(JSON.stringify([f.requests, f.progress, messages])).not.toContain(access)
    expect(messages.some((msg) => msg.type === 'result' && msg.subtype === 'success')).toBe(true)

    // 关闭外部配置后恢复，旧的工具声明不能使它继续可用。
    await f.run({ resumeSessionId: f.sdkId })
    expect(f.tools(3)).not.toContain(echo)
    expect(f.tools(3)).not.toContain('ConnectMcp')

    const warm = startPiMcpTools({ docs: f.config })!
    await warm.read(['docs'], 'docs')
    f.steps.push(call)
    await f.run({ mcpSource: warm, resumeSessionId: f.sdkId, canUseTool: async () => ({ behavior: 'deny', message: 'fixture denied' }) })
    expect(f.tools(4)).toContain(echo)
    expect(f.tools(4)).not.toContain('ConnectMcp')
    expect(f.actions).toHaveLength(1)
    expect(f.catalogs).toBe(1)
  } finally {
    neverNeeded.open()
    await f.close()
  }
}, 15_000)

test('给定正在执行的其他工具，后台目录就绪后自动补入下一次模型请求', async () => {
  const f = fixture()
  try {
    const source = startPiMcpTools({ docs: { ...f.config, required: false } })!
    f.steps.push({ name: 'Other' }, call)
    await f.run({ mcpSource: source, customTools: [{
      name: 'Other', label: 'Other', description: '其他工具', parameters: Type.Object({}),
      async execute() {
        f.list.open()
        await source.read(['docs'], 'docs')
        return { content: [{ type: 'text', text: 'OK' }], details: {} }
      },
    }] })
    expect(f.tools(0)).toContain('ConnectMcp')
    expect(f.tools(1)).not.toContain('ConnectMcp')
    expect(f.tools(1)).toContain(echo)
    expect(f.permissions).toEqual(['Other', echo])
    expect(f.actions).toHaveLength(1)
  } finally { await f.close() }
}, 15_000)

test('给定两个会话共用未完成的握手，停止其中一个不会中断另一个，也不能等待未授权服务', async () => {
  const f = fixture()
  try {
    const first = startPiMcpTools({ docs: f.config })!
    const second = startPiMcpTools({ docs: f.config })!
    await f.started.promise
    await expect(first.read(['other'], 'other')).rejects.toThrow('未启用')
    const waiting = gate()
    f.steps.push(connect)
    const task = f.run({ mcpSource: first, onRuntimeFeedback: (event) => {
      if (JSON.stringify(event).includes('正在连接 MCP 服务')) waiting.open()
    } })
    await waiting.promise
    f.adapter.abort('mcp-test')
    await task.catch(() => {})
    expect(f.actions).toHaveLength(0)
    f.list.open()
    const ready = await second.read(['docs'], 'docs')
    expect(ready[0]?.tools[0]?.name).toBe(echo)
    expect(f.catalogs).toBe(1)
  } finally { await f.close() }
}, 10_000)

test('给定 MCP 授权失败，点名时只报告服务名，不泄漏错误或中断对话', async () => {
  const f = fixture()
  try {
    const source = startPiMcpTools({ docs: async () => { throw new Error(access) } })!
    f.steps.push(connect)
    await f.run({ mcpSource: source })
    expect(JSON.stringify(f.requests)).not.toContain(access)
    expect(JSON.stringify(f.requests[1]?.messages)).toContain('「docs」连接失败')
    expect(f.tools(1)).not.toContain('ConnectMcp')
    expect(f.actions).toHaveLength(0)
  } finally { await f.close() }
}, 10_000)

test('给定受限或结束的桌面会话，不能启动或遗留桌面服务', async () => {
  const f = fixture()
  const run = new DesktopControlRun(true)
  const gateBeforeConnection = gate()
  try {
    expect(startPiMcpTools({ 'windows-desktop': f.config, windows_desktop: f.config })).toBeUndefined()
    const source = startPiMcpTools({ 'windows-desktop': async () => {
      await gateBeforeConnection.promise
      return f.config
    } }, run)!
    await run.close()
    gateBeforeConnection.open()
    expect((await source.read(source.servers, 'windows-desktop'))[0]?.failed).toBe(true)
    expect(f.catalogs).toBe(0)
  } finally { gateBeforeConnection.open(); await run.close(); await f.close() }
})

test('给定两个归一化后同名的服务，按配置确定操作对象，不随就绪顺序串用', async () => {
  const f = fixture()
  const slow = gate()
  try {
    f.list.open()
    const source = startPiMcpTools({ 'docs-a': async () => { await slow.promise; return f.config }, docs_a: f.config })!
    const fast = await source.read(source.servers, 'docs_a')
    slow.open()
    const original = await source.read(source.servers, 'docs-a')
    expect(original[0]?.tools[0]?.name).toBe('mcp__docs_a__Echo')
    expect(fast[0]?.tools[0]?.name).toMatch(/^mcp__docs_a_[a-f0-9]{8}__Echo$/)
  } finally { slow.open(); await f.close() }
}, 5_000)

test('给定一直不响应的 SSE 服务，到启动时限后返回单项失败', async () => {
  const stalled = gate()
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch() { await stalled.promise; return new Response(null, { status: 503 }) } })
  try {
    const source = startPiMcpTools({ demo: { type: 'sse', url: `http://127.0.0.1:${server.port}/events`, startup_timeout_sec: 0.2 } })!
    expect(await source.read(source.servers)).toEqual([])
    expect(await source.read(source.servers, 'demo')).toEqual([{ server: 'demo', tools: [], failed: true }])
  } finally {
    stalled.open()
    await disposePiMcpConnections()
    server.stop(true)
  }
}, 4_000)

test('给定本机 stdio 服务，能发现、正常调用并复用进程', async () => {
  // 仅启动同一 Bun 的内联测试进程，不使用用户配置中的命令。
  const script = `
    const { createInterface } = require('node:readline')
    createInterface({ input: process.stdin }).on('line', (line) => {
      const { method, id, params } = JSON.parse(line)
      if (id == null) return
      const result = method === 'initialize'
        ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'stdio', version: '1' } }
        : method === 'tools/list'
          ? { tools: [{ name: 'Identity', inputSchema: { type: 'object' } }] }
          : { content: [{ type: 'text', text: 'local-' + process.pid }] }
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n')
    })
  `
  const config = { local: { type: 'stdio', command: process.execPath, args: ['--eval', script] } }
  async function query() {
    const source = startPiMcpTools(config)!
    const tool = (await source.read(source.servers, 'local'))[0]!.tools[0]!
    expect(tool.name).toBe('mcp__local__Identity')
    return (await tool.execute('fixture', {}, undefined, undefined, {} as Parameters<typeof tool.execute>[4])).content
  }
  try {
    const result = await query()
    expect(result).toMatchObject([{ type: 'text', text: expect.stringMatching(/^local-\d+$/) }])
    expect(await query()).toEqual(result)
  } finally { await disposePiMcpConnections() }
}, 10_000)
