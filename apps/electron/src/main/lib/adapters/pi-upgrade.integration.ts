import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Type } from 'typebox'
import type { Model } from '@earendil-works/pi-ai/compat'
import type { SDKAssistantMessage, SDKMessage, SDKResultMessage } from '@proma/shared'
import type { PiAgentQueryOptions } from './pi-agent-adapter'
import { resolveProjectInstructions } from '../project-instruction-resolver'
import { writeTextFileAtomic } from '../safe-file'

let respondToCodexFixture: ((request: Request) => Promise<Response>) | undefined
const localFetch = globalThis.fetch
const fixtureFetch: typeof globalThis.fetch = Object.assign(async (...args: Parameters<typeof globalThis.fetch>) => {
  const [input, options] = args
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.origin === 'https://chatgpt.com' && url.pathname === '/backend-api/codex/responses' && respondToCodexFixture) {
    return respondToCodexFixture(new Request(input, options))
  }
  if (url.hostname !== '127.0.0.1') throw new Error('集成验收只允许本机请求')
  return localFetch(...args)
}, { preconnect: localFetch.preconnect })
globalThis.fetch = fixtureFetch

describe('Pi Mirage 适配集成（独立进程）', () => {
  test('给定隔离本地渠道，工具循环、原生重试、会话恢复与压缩保持可用，环境指令不自动进入请求', async () => {
    const { PiAgentAdapter } = await import('./pi-agent-adapter')
    const root = mkdtempSync(join(tmpdir(), 'mirage-pi-upgrade-'))
    writeFileSync(join(root, 'AGENTS.md'), 'AMBIENT_INSTRUCTION_MUST_NOT_LEAK')
    let requests = 0
    let executed = 0
    let failOnce = true
    const bodies: string[] = []
    const server = Bun.serve({
      hostname: '127.0.0.1', port: 0,
      async fetch(request) {
        const body = await request.text()
        bodies.push(body)
        requests += 1
        if (failOnce) { failOnce = false; return new Response('temporarily unavailable', { status: 503 }) }
        const hasResult = body.includes('fixture tool result')
        const scoped = body.includes('SCOPED_FIXTURE_START')
        const scopeReady = body.includes('CHILD_SCOPE_MARKER')
        const callRead = scoped && !scopeReady
        const delta = callRead
          ? { role: 'assistant', tool_calls: [{ index: 0, id: 'scope-read', type: 'function', function: { name: 'read', arguments: JSON.stringify({ path: join(root, 'nested/file.txt') }) } }] }
          : scoped ? { role: 'assistant', content: 'Scoped instructions activated.' }
          : !hasResult
          ? { role: 'assistant', tool_calls: [{ index: 0, id: 'fixture-call', type: 'function', function: { name: 'fixture_echo', arguments: '{"text":"fixture"}' } }] }
          : { role: 'assistant', content: 'Fixture completed.' }
        const encoder = new TextEncoder()
        return new Response(new ReadableStream({ async start(controller) {
          const chunk = (value: object) => controller.enqueue(encoder.encode(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: 'fixture-model', ...value })}\n\n`))
          chunk({ choices: [{ index: 0, delta, finish_reason: null }] })
          await new Promise(resolve => setTimeout(resolve, 15))
          chunk({ choices: [{ index: 0, delta: {}, finish_reason: callRead || !scoped && !hasResult ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_tokens_details: { cached_tokens: 80 } } })
          controller.enqueue(encoder.encode('data: [DONE]\n\n'))
          controller.close()
        } }), { headers: { 'content-type': 'text/event-stream' } })
      },
    })
    let sdkId: string | undefined
    const adapter = new PiAgentAdapter()
    const input: PiAgentQueryOptions = {
      sessionId: 'fixture-upgrade', provider: 'custom', model: 'fixture-model', apiKey: 'fixture-key',
      baseUrl: `http://127.0.0.1:${server.port}/v1`, prompt: 'Run fixture_echo once.', cwd: root,
      piAgentDir: join(root, 'agent'), piSessionDir: join(root, 'sessions'),
      systemPrompt: 'EXPLICIT_MIRAGE_INSTRUCTION', permissionMode: 'bypassPermissions', maxTurns: 5,
      canUseTool: async () => ({ behavior: 'allow' }),
      onSessionId: id => { sdkId = id },
      customTools: [{ name: 'fixture_echo', label: 'fixture', description: 'fixture', parameters: Type.Object({ text: Type.String() }),
        async execute() { executed += 1; return { content: [{ type: 'text', text: 'fixture tool result' }], details: {} } },
      }],
    }
    const collect = async (options: PiAgentQueryOptions): Promise<SDKMessage[]> => {
      const messages: SDKMessage[] = []
      for await (const message of adapter.query(options)) messages.push(message)
      return messages
    }
    try {
      const messages = await collect(input)
      expect(executed).toBe(1)
      expect(requests).toBeGreaterThanOrEqual(3)
      expect(bodies.every(body => !body.includes('AMBIENT_INSTRUCTION_MUST_NOT_LEAK'))).toBe(true)
      expect(bodies.some(body => body.includes('EXPLICIT_MIRAGE_INSTRUCTION'))).toBe(true)
      expect((messages.findLast(message => message.type === 'result') as SDKResultMessage).subtype).toBe('success')
      const assistants = messages.filter(message => message.type === 'assistant') as SDKAssistantMessage[]
      expect(assistants.some(message => (message._generationDurationMs ?? 0) > 0)).toBe(true)
      expect(sdkId).toBeTruthy()
      const resumed = await collect({ ...input, resumeSessionId: sdkId, prompt: 'Continue from the completed fixture.' })
      expect(executed).toBe(1)
      expect((resumed.findLast(message => message.type === 'result') as SDKResultMessage).subtype).toBe('success')
      const compacted = await collect({ ...input, resumeSessionId: sdkId, compactRequest: true })
      expect(compacted.some(message => message.type === 'result' && message.isSyntheticCompactionResult === true)).toBe(true)

      // 旧版 Pi v3 artifact 没有 transcript system message，仍须可以继续。
      const oldId = 'legacy-v3-fixture'
      const timestamp = new Date().toISOString()
      writeTextFileAtomic(join(root, 'sessions', `${oldId}.jsonl`), [
        { type: 'session', version: 3, id: oldId, cwd: root, timestamp },
        { type: 'message', id: 'legacy-user', parentId: null, timestamp, message: { role: 'user', content: 'fixture tool result', timestamp: Date.now() } },
      ].map(entry => JSON.stringify(entry)).join('\n') + '\n')
      const legacy = await collect({ ...input, resumeSessionId: oldId, prompt: 'Continue legacy fixture.' })
      expect((legacy.findLast(message => message.type === 'result') as SDKResultMessage).subtype).toBe('success')

      mkdirSync(join(root, 'nested'))
      writeFileSync(join(root, 'nested', 'AGENTS.md'), 'CHILD_SCOPE_MARKER')
      writeFileSync(join(root, 'nested', 'file.txt'), 'fixture file')
      const scoped = await collect({ ...input, prompt: 'SCOPED_FIXTURE_START', projectInstructionScope: {
        projectRoot: root, initialSources: resolveProjectInstructions({ projectRoot: root }).sources,
      } })
      expect((scoped.findLast(message => message.type === 'result') as SDKResultMessage).subtype).toBe('success')
      expect(bodies.some(body => body.includes('CHILD_SCOPE_MARKER'))).toBe(true)
      expect(bodies.every(body => !body.includes('AMBIENT_INSTRUCTION_MUST_NOT_LEAK'))).toBe(true)
    } finally {
      server.stop(true)
      // 保留隔离 artifact 便于排查 SDK 会话；不读取或修改用户的真实会话。
    }
  }, 60_000)

  test('给定 Codex 订阅，Agent 发送普通与快速请求时保留原始模型、实际档位和稳定的顶层 effort', async () => {
    const { PiAgentAdapter } = await import('./pi-agent-adapter')
    const adapter = new PiAgentAdapter()
    const root = mkdtempSync(join(tmpdir(), 'mirage-codex-protocol-'))
    const access = ['fixture', Buffer.from(JSON.stringify({
      'https://api.openai.com/auth': { chatgpt_account_id: 'test-account' },
    })).toString('base64'), 'fixture'].join('.')
    const credentials = { access, refresh: 'fixture', expires: Date.now() + 3600_000, accountId: 'test-account' }
    interface CodexRequest {
      model: string
      reasoning?: { effort: string }
      input: Array<{ type?: string; reasoning?: { effort: string } }>
      service_tier?: string
      tool_choice?: string
      prompt_cache_key?: string
    }
    const requests: CodexRequest[] = []
    respondToCodexFixture = async request => {
      expect(request.headers.get('chatgpt-account-id')).toBe('test-account')
      expect(request.headers.get('authorization')).toBe(`Bearer ${access}`)
      const bytes = Buffer.from(await request.arrayBuffer())
      const json = request.headers.get('content-encoding') === 'zstd' ? Bun.zstdDecompressSync(bytes) : bytes
      requests.push(JSON.parse(json.toString('utf8')))
      const item = { id: 'fixture-message', type: 'message', role: 'assistant', status: 'completed',
        content: [{ type: 'output_text', text: 'Codex fixture completed.', annotations: [] }],
      }
      const events = [
        { type: 'response.output_item.added', output_index: 0, item: { ...item, content: [] } },
        { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response: { id: 'fixture-response', status: 'completed', output: [item],
          usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
        } },
      ]
      return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''), {
        headers: { 'content-type': 'text/event-stream' },
      })
    }
    const send = async (options: PiAgentQueryOptions): Promise<CodexRequest> => {
      const previous = requests.length
      const messages: SDKMessage[] = []
      for await (const message of adapter.query(options)) messages.push(message)
      expect((messages.findLast(message => message.type === 'result') as SDKResultMessage).subtype).toBe('success')
      expect(requests).toHaveLength(previous + 1)
      const request = requests[previous]!
      expect(options.model).toBe(request.model)
      expect(request.service_tier === 'priority').toBe(options.codexFastMode === true)
      return request
    }
    const updates = (request: CodexRequest) => request.input.filter(item => item.type === 'configuration_update')
    try {
      const cases = [
        ['gpt-6.2-sol', 'low', false], ['gpt-6.2-astra', 'max', false], ['gpt-6-astra', 'xhigh', true],
        ['gpt-6.3-astra', 'max', false], ['gpt-6.3-astra', 'low', true], ['gpt-6.2-sol', 'high', true],
        ['gpt-6.2-astra', 'xhigh', true], ['gpt-6.1-sol', 'high', true], ['gpt-6.1-terra', 'high', true],
        ['gpt-6-sol', 'low', true], ['gpt-6-luna', 'xhigh', true],
      ] as const
      for (const [model, thinkingLevel, codexFastMode] of cases) {
        let sessionId: string | undefined
        const options: PiAgentQueryOptions = {
          sessionId: model, provider: 'openai-codex', model, baseUrl: 'https://chatgpt.com/backend-api',
          apiKey: access, codexOAuthCredentials: credentials,
          transport: 'sse', prompt: 'Reply with a short test message.', cwd: root,
          piAgentDir: join(root, 'agent'), piSessionDir: join(root, 'sessions'),
          systemPrompt: 'FIXTURE_SYSTEM_PROMPT', permissionMode: 'bypassPermissions',
          thinkingLevel, codexFastMode, maxTurns: 2, canUseTool: async () => ({ behavior: 'allow' }),
          onSessionId: id => { sessionId = id },
        }
        const first = await send(options)
        expect(first.reasoning?.effort).toBe(thinkingLevel)
        expect(updates(first)).toEqual([])
        if (model === 'gpt-6.3-astra') {
          // Pi 1.10 固定首次请求中的真实档位。恢复后改档一次，同档续聊时不重复插入。
          expect(sessionId).toBeTruthy()
          const next = { ...options, resumeSessionId: sessionId, thinkingLevel: 'xhigh' as const, prompt: 'Continue.' }
          for (let turn = 0; turn < 2; turn++) {
            const request = await send(next)
            expect(request.reasoning?.effort).toBe(thinkingLevel)
            expect(updates(request)).toEqual([{ type: 'configuration_update', reasoning: { effort: 'xhigh' } }])
          }
        }
      }

      // 辅助标题也经真实 Pi 发送，Astra 不允许 none，标题不能沿用前台会话缓存或快速模式。
      const { buildCodexModel } = await import('./pi-model-registry')
      const { completeCodexTitleRequest } = await import('./pi-codex-title-generator')
      const sdk = await import('@earendil-works/pi-coding-agent')
      const { model, modelRuntime } = await buildCodexModel(sdk, { model: 'gpt-6.3-astra', codexOAuthCredentials: credentials })
      const agentKeys = new Set(requests.map(request => request.prompt_cache_key))
      const title = await completeCodexTitleRequest(modelRuntime, model as Model<'openai-codex-responses'>, 'Fixture title', {
        installRequestProxyFetch: () => {}, runWithRequestProxy: (_dispatcher, operation) => operation(),
        closeRequestProxyDispatcher: async () => {},
      }, undefined, 'sse')
      expect(title).toBe('Codex fixture completed.')
      const titleRequest = requests.at(-1)!
      expect(titleRequest).toMatchObject({ model: 'gpt-6.3-astra', reasoning: { effort: 'low' }, tool_choice: 'none' })
      expect(titleRequest.service_tier).toBeUndefined()
      expect(titleRequest.prompt_cache_key).toBeTruthy()
      expect(agentKeys.has(titleRequest.prompt_cache_key)).toBe(false)
    } finally {
      respondToCodexFixture = undefined
    }
  }, 30_000)
})
