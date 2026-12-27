import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Type } from 'typebox'
import type { SDKAssistantMessage, SDKMessage } from '@proma/shared'
import { resolvePiThinkingLevel } from '../agent-thinking-level'
import { PiAgentAdapter, type PiAgentQueryOptions } from './pi-agent-adapter'
import { resolvePiReasoningCapability } from './pi-model-registry'

const model = 'raccoon/sn-deepseek-v4-1-flash-1214'
const prompt = '本机案例：制作一段有记忆点的作品。'
const baseInstruction = '本机隔离验收，只修改目录内的作品，不访问外部服务。'
const draft = '一盏灯亮着。'
const alternative = '整座岛只剩一扇窗，照着一封退回的信。'
const selected = '整座岛只剩一扇窗还亮着。窗下，那封信又退了回来。'

interface RequestBody {
  max_tokens?: number
  max_completion_tokens?: number
  model: string
  thinking?: { type?: string }
  reasoning_effort?: string
  messages: Array<{ role: string; content: unknown }>
  tools: Array<{ function: { name: string; parameters: { properties: Record<string, unknown> } } }>
}
interface Call {
  name: string
  args: Record<string, unknown>
}

function reply(step: number, result: string | Call[], output = 100): Response {
  const delta = typeof result === 'string' ? { content: result } : {
    tool_calls: result.map(({ name, args }, index) => ({
      index, id: 'call-' + step + '-' + index, type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    })),
  }
  const chunks = [
    { choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: typeof result === 'string' ? 'stop' : 'tool_calls' }],
      usage: { prompt_tokens: 400, completion_tokens: output, total_tokens: 400 + output, prompt_tokens_details: { cached_tokens: 300 } } },
  ]
  return new Response(chunks.map(chunk => 'data: ' + JSON.stringify({
    id: 'fixture-' + step, model, object: 'chat.completion.chunk', ...chunk,
  }) + '\n\n').join('') + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
}

function produce(content: string, creativeStage?: string): Call[] {
  return [
    { name: 'write', args: { path: 'scene.md', content } },
    { name: 'read', args: { path: 'scene.md' } },
    { name: 'TaskUpdate', args: { taskId: '1', status: 'completed', ...(creativeStage && { creativeStage }) } },
  ]
}

// 本机脚本化回包只验证策略能走通真实 Pi、工具和渠道编码，不用它评价模型的创作品质。
describe('DeepSeek 1214 的多轮实际请求与临时创作提示', () => {
  test.each(['resume', 'stream', 'steer', 'partial', 'twice', 'ultra', 'plain', 'budget', 'limit', 'other', 'plan', 'length', 'text-cut', 'empty-cut', 'length-budget', 'no-usage', 'length-twice'] as const)(
    '输出额度完全耗在推理时，%s 仅在原会话按剩余轮次尝试分步恢复一次',
    async scenario => {
      const root = mkdtempSync(join(tmpdir(), 'mirage-empty-output-'))
      const requests: RequestBody[] = []
      let catalogReads = 0
      let sessionFile: string | undefined
      let sdkId: string | undefined
      const adapter = new PiAgentAdapter()
      const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
        if (req.method === 'GET') {
          catalogReads++
          return Response.json({ data: [{ id: model, max_output_tokens: 100_000, context_length: 512_000 }] })
        }
        const step = requests.push(await req.json() as RequestBody)
        if (step === 1) return reply(step, [{ name: 'read', args: { path: 'source.txt' } }])
        if (step === 2 || scenario === 'twice' || scenario === 'length-twice') {
          if (['length', 'text-cut', 'empty-cut', 'length-budget', 'no-usage', 'length-twice'].includes(scenario)) {
            const delta = scenario === 'text-cut' ? { content: '先保留这段' }
              : scenario === 'empty-cut' ? {} : { reasoning_content: 'synthetic reasoning sample' }
            const usage = scenario === 'no-usage' ? undefined : { prompt_tokens: 400, completion_tokens: 80, total_tokens: 480 }
            const chunks = [
              { choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] },
              { choices: [{ index: 0, delta: {}, finish_reason: 'length' }], usage },
            ]
            return new Response(chunks.map(chunk => 'data: ' + JSON.stringify({
              id: 'cut-' + step, model, object: 'chat.completion.chunk', ...chunk,
            }) + '\n\n').join('') + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
          }
          const message = scenario === 'other' ? 'A provider rejected the input' :
            'an empty reply (the model answered nothing) — cut at its length, the whole output spent on reasoning'
          if (scenario === 'stream' || scenario === 'steer' || scenario === 'partial') {
            const delta = scenario === 'partial' ? { content: '已给出一段正文' } : { reasoning_content: 'test' }
            const lines = [
              { id: 'streamed', model, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] },
              { id: 'streamed', model, object: 'chat.completion.chunk', choices: [], usage: { prompt_tokens: 400, completion_tokens: 80, total_tokens: 480 } },
              { error: { message, type: 'invalid_request_error' } },
            ]
            return new Response(lines.map(line => 'data: ' + JSON.stringify(line) + '\n\n').join('') + 'data: [DONE]\n\n',
              { headers: { 'Content-Type': 'text/event-stream' } })
          }
          return Response.json({ error: { message, type: 'invalid_request_error' } }, { status: 400 })
        }
        if (step === 3 && scenario === 'steer') {
          await adapter.sendQueuedMessage('empty-steer', {
            type: 'user', priority: 'now', parent_tool_use_id: null, session_id: 'empty-steer',
            message: { role: 'user', content: '不用查看第二份，简单收尾。' },
          })
          return reply(step, '第一份确认。')
        }
        if (step === 3) return reply(step, [{ name: 'read', args: { path: 'next.txt' } }])
        return reply(step, '两份核对完成。')
      } })
      try {
        mkdirSync(join(root, 'agent'))
        mkdirSync(join(root, 'sessions'))
        await Bun.write(join(root, 'source.txt'), 'first-item')
        await Bun.write(join(root, 'next.txt'), 'next-item')
        const messages: SDKMessage[] = []
        const calls: string[] = []
        const options: PiAgentQueryOptions = {
          sessionId: 'empty-' + scenario, model, provider: 'custom', baseUrl: 'http://127.0.0.1:' + server.port + '/v1',
          apiKey: 'local-fixture', cwd: root, piAgentDir: join(root, 'agent'), piSessionDir: join(root, 'sessions'),
          prompt: '只核对两份材料。', systemPrompt: baseInstruction,
          permissionMode: scenario === 'plan' ? 'plan' : 'bypassPermissions',
          maxTurns: scenario === 'limit' ? 2 : 6, maxBudgetUsd: scenario === 'budget' || scenario === 'length-budget' ? 2 : undefined,
          reasoningCapability: await resolvePiReasoningCapability('custom', model), thinkingLevel: 'max',
          workMode: scenario === 'plain' ? undefined
            : { enhanced: true, collaboration: false, fusion: false, persistent: scenario !== 'ultra' },
          onSessionId: (id, path) => { sdkId = id; sessionFile = path },
          canUseTool: async (name, args) => {
            if (name !== 'Read' || !['source.txt', 'next.txt'].includes(String(args.file_path))) return { behavior: 'deny', message: '只读两份材料' }
            calls.push(String(args.file_path))
            return { behavior: 'allow', updatedInput: args }
          },
        }
        for await (const message of adapter.query(options)) messages.push(message)
        const succeeded = scenario === 'resume' || scenario === 'stream' || scenario === 'steer' || scenario === 'length'
        const attempted = succeeded || scenario === 'twice' || scenario === 'length-twice'
        const truncated = ['text-cut', 'empty-cut', 'length-budget', 'no-usage', 'length-twice'].includes(scenario)
        const expanded = !['plain', 'ultra', 'plan', 'budget', 'length-budget'].includes(scenario)
        expect(catalogReads).toBe(expanded ? 1 : 0)
        for (const request of requests) expect(request.max_tokens ?? request.max_completion_tokens).toBe(expanded ? 100_000 : 64_000)
        expect(requests).toHaveLength(succeeded ? 4 : attempted ? 3 : 2)
        expect(calls).toEqual(succeeded && scenario !== 'steer' ? ['source.txt', 'next.txt'] : ['source.txt'])
        const results = messages.filter(m => m.type === 'result')
        expect(results).toHaveLength(1)
        expect(results[0]).toMatchObject({ type: 'result', subtype: succeeded ? 'success' : scenario === 'limit' ? 'error_max_turns' : truncated ? 'max_tokens' : 'error_during_execution' })
        if (succeeded) {
          expect(results[0]).toMatchObject({ usage: { output_tokens: scenario === 'resume' ? 300 : 380 } })
          const callsWithUsage = messages.filter((m): m is SDKAssistantMessage => m.type === 'assistant')
          const usage = callsWithUsage.map(m => m.message.usage)
          expect(usage.map(u => u?.output_tokens)).toEqual(scenario === 'resume' ? [100, 100, 100] : [100, 80, 100, 100])
          expect(new Set(callsWithUsage.map(m => m.uuid)).size).toBe(callsWithUsage.length)
          expect(callsWithUsage.some(m => m.error)).toBe(false)
          const total = usage.reduce((sum, u) => sum + (u?.input_tokens ?? 0) + (u?.output_tokens ?? 0)
            + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0), 0)
          expect(total).toBe(scenario === 'resume' ? 1500 : 1980)
          if (scenario !== 'resume') expect(callsWithUsage[1]?.message.content).toEqual([])
        }
        if (scenario === 'text-cut') expect(JSON.stringify(messages)).toContain('先保留这段')
        for (const [i, request] of requests.entries()) {
          expect(request.messages.filter(m => m.role === 'user')).toHaveLength(scenario === 'steer' && i === 3 ? 2 : 1)
          const wire = JSON.stringify(request.messages)
          expect(wire).not.toContain('mirageOutputRecovery')
          expect(wire).not.toContain('whole output spent')
          expect(wire.includes('这次先完成一个很小')).toBe(i === 2)
          if (i >= 2) {
            expect(wire).toContain('first-item')
            expect(wire).not.toContain('synthetic reasoning sample')
          }
          expect(request.reasoning_effort).toBe('max')
        }
        expect(sessionFile).toBeTruthy()
        const history = readFileSync(sessionFile!, 'utf8')
        expect(history).not.toContain('mirageOutputRecovery')
        expect(history).not.toContain('这次先完成一个很小')
        expect(history).toContain('first-item')
        if (succeeded) expect(history).toContain('"type":"context_edit"')
        if (scenario === 'resume') {
          expect(sdkId).toBeTruthy()
          const resumed: SDKMessage[] = []
          for await (const item of new PiAgentAdapter().query({ ...options, resumeSessionId: sdkId, prompt: '核对后续情况。' })) resumed.push(item)
          expect(resumed.at(-1)).toMatchObject({ type: 'result', subtype: 'success' })
          expect(requests).toHaveLength(5)
          const next = JSON.stringify(requests[4]?.messages)
          expect(next).toContain('first-item')
          expect(next).toContain('next-item')
          expect(next).toContain('核对后续情况')
          expect(next).not.toContain('这次先完成一个很小')
          expect(next).not.toContain('whole output spent')
          expect(calls).toEqual(['source.txt', 'next.txt'])
        }
        expect(JSON.stringify(messages)).not.toContain('这次先完成一个很小')
      } finally {
        server.stop(true)
        rmSync(root, { recursive: true, force: true })
      }
    }, 30_000,
  )

  test('同一个用户委托中连续八次尝试提前交付，逐批实读后可继续，全部完成就停止', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mirage-long-progress-'))
    const file = (i: number) => 'day-' + i + '.csv'
    const requests: RequestBody[] = []
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
      if (req.method === 'GET') return Response.json({ data: [] })
      const step = requests.push(await req.json() as RequestBody)
      if (step === 1) return reply(step, [{ name: 'TaskCreate', args: { subject: '核验所有批次' } }])
      if (step % 2 || step > 18) return reply(step, step === 19 ? '全部已核对。' : '本批已写入。')
      const batch = step / 2
      const calls: Call[] = []
      if (batch > 1) calls.push({ name: 'read', args: { path: file(batch - 1) } })
      if (batch < 9) calls.push({ name: 'write', args: { path: file(batch), content: 'id\n' + batch } })
      else calls.push({ name: 'TaskUpdate', args: { taskId: '1', status: 'completed' } })
      return reply(step, calls)
    } })
    try {
      mkdirSync(join(root, 'agent'))
      mkdirSync(join(root, 'sessions'))
      const messages: SDKMessage[] = []
      const capability = await resolvePiReasoningCapability('custom', model)
      for await (const message of new PiAgentAdapter().query({
        sessionId: 'progress-batches', model, provider: 'custom', baseUrl: 'http://127.0.0.1:' + server.port + '/v1',
        apiKey: 'local-fixture', cwd: root, piAgentDir: join(root, 'agent'), piSessionDir: join(root, 'sessions'),
        permissionMode: 'bypassPermissions', maxTurns: 24, reasoningCapability: capability, thinkingLevel: 'max',
        workMode: { enhanced: true, collaboration: false, fusion: false, persistent: true },
        systemPrompt: baseInstruction, prompt: '交付八批结果并回读。',
        canUseTool: async (name, args) => ['TaskCreate', 'TaskUpdate'].includes(name)
          || (['Read', 'Write'].includes(name) && /^day-[1-8]\.csv$/.test(String(args.file_path)))
          ? { behavior: 'allow', updatedInput: args } : { behavior: 'deny', message: '仅允许批次文件。' },
      })) messages.push(message)
      expect(requests).toHaveLength(19)
      expect(messages.filter(message => message.type === 'result')).toHaveLength(1)
      expect(messages.at(-1)).toMatchObject({ type: 'result', subtype: 'success' })
      expect(JSON.stringify(messages)).not.toContain('持久模式检查')
      for (const [index, body] of requests.entries()) {
        expect(body.messages.filter(m => m.role === 'user')).toHaveLength(1)
        const systems = body.messages.filter(m => m.role === 'system' || m.role === 'developer')
        expect(JSON.stringify(systems).includes('持久模式检查')).toBe(index >= 3 && index % 2 === 1)
      }
      for (let i = 1; i <= 8; i++) expect(readFileSync(join(root, file(i)), 'utf8')).toBe('id\n' + i)
    } finally {
      server.stop(true)
      rmSync(root, { recursive: true, force: true })
    }
  }, 30_000)

  test.each(['fallback', 'natural', 'switch-plan', 'ultra'] as const)(
    '%s 不用任务标记也能从实物反馈决定续做，首次可见版本之后的改动计入投入', async scenario => {
      const root = mkdtempSync(join(tmpdir(), 'mirage-creative-web-'))
      const url = 'http://127.0.0.1:4242/index.html'
      const sessionId = 'web-' + scenario
      const adapter = new PiAgentAdapter()
      const requests: RequestBody[] = []
      const page = (title: string) => '<!doctype html><title>' + title + '</title><main>' + '海面'.repeat(2200) + '</main>'
      const publish = (title: string): Call[] => [
        { name: 'write', args: { path: 'index.html', content: page(title) } },
        { name: 'BrowserNavigate', args: {} },
        { name: 'BrowserScreenshot', args: {} },
      ]
      const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
        if (req.method === 'GET') return Response.json({ data: [] })
        const body = await req.json() as RequestBody
        const step = requests.push(body)
        if (step === 1) return reply(step, [{ name: 'TaskList', args: {} }])
        if (step === 2) return reply(step, publish(draft))
        if (step === 3 && scenario === 'switch-plan') await adapter.setPermissionMode(sessionId, 'plan')
        if (step === 4 && scenario === 'fallback') return reply(step, publish(alternative))
        if (scenario === 'natural' && step >= 3 && step <= 6) return reply(step, publish('自然修订' + step))
        return reply(step, '本机检查完成。')
      } })
      try {
        mkdirSync(join(root, 'agent'))
        mkdirSync(join(root, 'sessions'))
        const capability = await resolvePiReasoningCapability('custom', model)
        const results: SDKMessage[] = []
        for await (const message of adapter.query({
          sessionId, model, provider: 'custom', baseUrl: 'http://127.0.0.1:' + server.port + '/v1',
          apiKey: 'local-fixture', cwd: root, piAgentDir: join(root, 'agent'), piSessionDir: join(root, 'sessions'),
          permissionMode: 'bypassPermissions', maxTurns: 9, reasoningCapability: capability, thinkingLevel: 'max',
          workMode: { enhanced: true, collaboration: false, fusion: false, persistent: scenario !== 'ultra' },
          systemPrompt: baseInstruction, prompt,
          canUseTool: async (name, args) => ['TaskList', 'BrowserNavigate', 'BrowserScreenshot'].includes(name)
            || (name === 'Write' && args.file_path === 'index.html')
            ? { behavior: 'allow', updatedInput: args } : { behavior: 'deny', message: '仅限隔离样例。' },
          customTools: [
            { name: 'BrowserNavigate', label: '导航', description: '本机测试导航', parameters: Type.Object({}),
              async execute() { return { content: [{ type: 'text', text: '加载完成' }], details: { url } } } },
            { name: 'BrowserScreenshot', label: '截图', description: '本机测试截图', parameters: Type.Object({}),
              async execute() { return { content: [{ type: 'image', mimeType: 'image/png',
                data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }],
                details: { url, bytes: 68 } } } },
          ],
        })) results.push(message)
        const systems = requests.map(r => JSON.stringify(r.messages.filter(m => ['system', 'developer'].includes(m.role))))
        expect(results.at(-1)).toMatchObject({ type: 'result', subtype: 'success' })
        expect(results.filter(e => e.type === 'result')).toHaveLength(1)
        expect(systems[2]).toContain('默认视角')
        expect(systems[2]).toContain('实际显示大小')
        expect(systems[2]!.includes('第一眼')).toBe(scenario !== 'ultra')
        expect(systems[2]).not.toContain('role=review')
        expect(requests).toHaveLength(scenario === 'fallback' ? 5 : scenario === 'natural' ? 7 : 3)
        if (scenario === 'fallback') {
          expect(systems[3]).toContain('首版已经可以作为参照')
          expect(systems[4]).toContain('初稿更好')
        } else {
          expect(systems.join()).not.toContain('首版已经可以作为参照')
        }
        if (scenario === 'natural') expect(systems.join()).not.toContain('估计目标')
        expect(JSON.stringify(results)).not.toContain('默认视角')
        expect(readFileSync(join(root, 'index.html'), 'utf8')).toBe(page(
          scenario === 'fallback' ? alternative : scenario === 'natural' ? '自然修订6' : draft))
      } finally {
        server.stop(true)
        rmSync(root, { recursive: true, force: true })
      }
    }, 30_000,
  )

  test.each(['max', 'ultra', 'persistent', 'early', 'plan', 'unavailable', 'limit', 'simple', 'reader', 'revision'] as const)(
    '%s 保留路由和最高档，只有符合条件的持久创作接受阶段标记并继续择优', async scenario => {
      const root = mkdtempSync(join(tmpdir(), 'mirage-creative-'))
      mkdirSync(join(root, 'agent'))
      mkdirSync(join(root, 'sessions'))
      const requests: RequestBody[] = []
      const persistent = scenario !== 'max' && scenario !== 'ultra'
      const annotation = persistent && scenario !== 'plan' && scenario !== 'unavailable'
      const simple = scenario === 'plan' || scenario === 'unavailable' || scenario === 'simple'
      const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
        if (req.method === 'GET') return Response.json({ data: [] })
        const body = await req.json() as RequestBody
        const step = requests.push(body)
        const hints = JSON.stringify(body.messages.filter(m => m.role === 'system' || m.role === 'developer'))
        if (simple) return reply(step, '直接回答')
        if (scenario === 'reader' || scenario === 'revision') {
          if (step === 1) return reply(step, [{ name: 'write', args: { path: 'scene.md', content: selected.repeat(18) } }], 2400)
          if (step === 2) return reply(step, [{ name: 'read', args: { path: 'scene.md' } }])
          if (scenario === 'revision' && step === 3) return reply(step, [{ name: 'write', args: { path: 'scene.md', content: selected.repeat(19) } }])
          if (scenario === 'revision' && step === 4) return reply(step, [{ name: 'read', args: { path: 'scene.md' } }])
          return reply(step, '成稿已核对。')
        }
        if (step === 1) return reply(step, [{ name: 'TaskCreate', args: { subject: '制作主成果' } }])
        if (step === 2) return reply(step, produce(draft, annotation ? scenario === 'early' ? 'selected' : 'draft' : undefined))
        if (step === 3 && hints.includes('首版已经可以作为参照')) return reply(step, produce(alternative, 'candidate'))
        if (step === 4 && hints.includes('初稿更好')) return reply(step, produce(selected, 'selected'))
        return reply(step, '已核对交付版。')
      } })
      try {
        const capability = await resolvePiReasoningCapability('custom', model)
        const thinkingLevel = resolvePiThinkingLevel({}, {
          reasoningLevel: scenario === 'max' ? 'max' : 'low', ultraMode: scenario === 'ultra', persistentMode: persistent,
        }, 'custom', model, capability)
        const options: PiAgentQueryOptions = {
          sessionId: 'scene-' + scenario, model, provider: 'custom', baseUrl: 'http://127.0.0.1:' + server.port + '/v1',
          apiKey: 'local-fixture', cwd: root, piAgentDir: join(root, 'agent'), piSessionDir: join(root, 'sessions'),
          permissionMode: scenario === 'plan' ? 'plan' : 'bypassPermissions',
          thinkingLevel, reasoningCapability: capability, systemPrompt: baseInstruction, prompt,
          maxTurns: scenario === 'limit' ? 3 : 9,
          workMode: scenario === 'max' ? undefined : {
            enhanced: true, collaboration: false, fusion: scenario === 'unavailable', persistent,
          },
          canUseTool: async (name, args) => {
            if (['TaskCreate', 'TaskUpdate'].includes(name)
                || (['Read', 'Write'].includes(name) && args.file_path === 'scene.md')) return { behavior: 'allow', updatedInput: args }
            return { behavior: 'deny', message: '仅限本机单个样例。' }
          },
        }
        const results: SDKMessage[] = []
        for await (const event of new PiAgentAdapter().query(options)) results.push(event)
        expect(results.filter(e => e.type === 'result')).toHaveLength(1)
        expect(results.at(-1)).toMatchObject({ type: 'result', subtype: scenario === 'limit' ? 'error_max_turns' : 'success' })
        expect(requests).toHaveLength(simple ? 1 : scenario === 'persistent' || scenario === 'revision' ? 5 : 3)
        for (const [index, request] of requests.entries()) {
          expect(request).toMatchObject({ model, thinking: { type: 'enabled' }, reasoning_effort: 'max' })
          const tool = request.tools.find(item => item.function.name === 'TaskUpdate')
          expect(tool).toBeDefined()
          expect(Boolean(tool?.function.parameters.properties.creativeStage)).toBe(annotation)
          const system = JSON.stringify(request.messages.filter(m => m.role === 'system' || m.role === 'developer'))
          expect(system.split(baseInstruction)).toHaveLength(2)
          const reviewing = (scenario === 'reader' || scenario === 'revision') && index === 2
          expect(system.includes('刚回读的成稿')).toBe(reviewing)
          expect(system.includes('改稿已回读')).toBe(scenario === 'revision' && index === 4)
          if (scenario === 'revision' && index === 4) expect(request.messages.filter(m => m.role === 'tool')).toHaveLength(4)
          if (reviewing) {
            expect(request.messages.filter(m => m.role === 'tool')).toHaveLength(1)
            expect(JSON.stringify(request.messages.find(m => m.role === 'tool'))).toContain(selected.repeat(18))
          }
          expect(system.includes('首版已经可以作为参照')).toBe(index === 2 && (scenario === 'persistent' || scenario === 'limit'))
          expect(system.includes('初稿更好')).toBe(index === 3 && scenario === 'persistent')
          const user = request.messages.filter(m => m.role === 'user')
          expect(user).toHaveLength(1)
          expect(JSON.stringify(user)).toContain(prompt)
        }
        expect(JSON.stringify(results)).not.toContain('首版已经可以作为参照')
        expect(JSON.stringify(results)).not.toContain('刚回读的成稿')
        expect(JSON.stringify(results)).not.toContain('改稿已回读')
        if (!simple) expect(readFileSync(join(root, 'scene.md'), 'utf8')).toBe(
          scenario === 'reader' ? selected.repeat(18) : scenario === 'revision' ? selected.repeat(19)
            : scenario === 'persistent' ? selected : scenario === 'limit' ? alternative : draft)
      } finally {
        server.stop(true)
        rmSync(root, { recursive: true, force: true })
      }
    }, 30_000,
  )
})

test.each(['max', 'ultra', 'persistent', 'raw'] as const)(
  '%s 在有限轮次的尾段收到真实剩余轮数，保留回执并直接收尾，不发起额外探索',
  async scenario => {
    const mode = scenario === 'raw' ? 'max' : scenario
    const root = mkdtempSync(join(tmpdir(), 'mirage-limited-task-'))
    const requests: RequestBody[] = []
    let file: string | undefined
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
      if (req.method === 'GET') return Response.json({ data: [] })
      const step = requests.push(await req.json() as RequestBody)
      if (step === 1) return reply(step, [{ name: 'TaskCreate', args: { subject: '实际交付' } }])
      if (step < 6) return reply(step, [{ name: 'read', args: { path: 'source.txt' } }])
      if (step === 6) return reply(step, produce(draft, mode === 'persistent' ? 'draft' : undefined))
      // 另有一个未观察到独立回读的文件，不能仅凭这条提醒把正常答复标为超限。
      if (step === 7) return reply(step, [{ name: 'write', args: { path: 'summary.tsv', content: 'scene.md' } }])
      if (step === 8) return reply(step, [{ name: 'read', args: { path: 'scene.md' } }])
      if (scenario === 'raw') return reply(step, '<｜DSML｜ calls><｜DSML｜ invoke name="TaskUpdate"></｜DSML｜ invoke></｜DSML｜ calls>')
      return reply(step, '交付已核对。')
    } })
    try {
      mkdirSync(join(root, 'agent'))
      mkdirSync(join(root, 'sessions'))
      await Bun.write(join(root, 'source.txt'), 'source')
      const events: SDKMessage[] = []
      for await (const event of new PiAgentAdapter().query({
        sessionId: 'limit-' + mode, model, provider: 'custom', baseUrl: 'http://127.0.0.1:' + server.port + '/v1',
        apiKey: 'local-fixture', cwd: root, piAgentDir: join(root, 'agent'), piSessionDir: join(root, 'sessions'),
        permissionMode: 'bypassPermissions', maxTurns: 9, systemPrompt: baseInstruction, prompt,
        thinkingLevel: 'max', reasoningCapability: await resolvePiReasoningCapability('custom', model),
        workMode: mode === 'max' ? undefined : { enhanced: true, persistent: mode === 'persistent', collaboration: false, fusion: false },
        onSessionId: (_, path) => { file = path },
        canUseTool: async (name, args) => ['TaskCreate', 'TaskUpdate', 'Read', 'Write'].includes(name)
          ? { behavior: 'allow', updatedInput: args } : { behavior: 'deny', message: '本机测试' },
      })) events.push(event)
      expect(events.at(-1)).toMatchObject({ type: 'result', subtype: scenario === 'raw' ? 'error_max_turns' : 'success' })
      if (scenario === 'raw') expect(JSON.stringify(events.at(-1))).toContain('未执行该操作')
      expect(requests).toHaveLength(9)
      for (const [i, body] of requests.entries()) {
        const instructions = JSON.stringify(body.messages.filter(m => m.role === 'system' || m.role === 'developer'))
        expect(instructions.includes('还剩 3 轮')).toBe(i === 6)
        expect(instructions.includes('还剩 2 轮')).toBe(i === 7)
        expect(instructions.includes('现在根据已有结果直接答复')).toBe(i === 8)
        expect((body.tools ?? []).length > 0).toBe(i !== 8)
        expect(instructions).not.toContain('首版已经可以作为参照')
        expect(body.messages.filter(m => m.role === 'user')).toHaveLength(1)
        expect(body.reasoning_effort).toBe('max')
      }
      expect(JSON.stringify(requests[8]!.messages)).toContain(draft)
      expect(JSON.stringify(events)).not.toContain('还剩 3 轮')
      expect(readFileSync(file!, 'utf8')).not.toContain('现在根据已有结果直接答复')
    } finally {
      server.stop(true)
      rmSync(root, { recursive: true, force: true })
    }
  }, 30_000,
)
