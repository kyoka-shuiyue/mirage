import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SDKMessage } from '@proma/shared'
import { PiAgentAdapter, type PiAgentQueryOptions } from './pi-agent-adapter'

const model = 'mirage-local-tab'
const prompt = '请在本地生成通过解析检查的 data.json 示例文件。'
interface RequestBody { messages: Array<{ role: string; content: unknown }> }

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

const writeAndRead = (content: string): Call[] => [
  { name: 'write', args: { path: 'data.json', content } },
  { name: 'read', args: { path: 'data.json' } },
]

// 仅把模型端替换成固定 SSE 回执。实际执行 Pi 会话、权限、写入、回读、finishTurn 和结果转换。
describe('Agent 手动 Tab 与 Persistent 在真实工具循环中相互独立', () => {
  test.each(['manual', 'manual-consult', 'persist', 'supervisor', 'decline', 'disabled', 'fixed', 'limit', 'no-progress', 'abort', 'chain', 'switched'] as const)(
    '当场景是 %s 时不伪造用户输入，只有可验证的缺口才能触发额外请求', async scenario => {
      const root = mkdtempSync(join(tmpdir(), 'mirage-tab-loop-'))
      const requests: RequestBody[] = []
      const events: SDKMessage[] = []
      const advisor: string[] = []
      const adapter = new PiAgentAdapter()
      const id = 'tab-' + scenario
      let sessionFile: string | undefined
      const invalid = '{"for-local-only":1,}'
      const valid = '{"for-local-only":1}'
      const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
        if (req.method === 'GET') return Response.json({ data: [{ id: model, max_output_tokens: 10000, context_length: 64000 }] })
        const step = requests.push(await req.json() as RequestBody)
        if (scenario === 'chain') {
          if (step === 1) return reply(step, [{ name: 'write', args: { path: 'data.json', content: invalid } }])
          if (step === 3) return reply(step, [{ name: 'read', args: { path: 'data.json' } }])
          if (step === 5) return reply(step, [...writeAndRead(valid),
            { name: 'write', args: { path: 'plan.md', content: '<<<<<<< a\n初稿\n=======\n修订稿\n>>>>>>> b' } },
            { name: 'read', args: { path: 'plan.md' } }])
          if (step === 7) return reply(step, [
            { name: 'write', args: { path: 'plan.md', content: '修订稿' } }, { name: 'read', args: { path: 'plan.md' } },
          ])
          return reply(step, '示例和交付说明已更新。')
        }
        if (step === 1) return reply(step, writeAndRead(scenario === 'fixed' ? valid : invalid))
        if (step === 2) return reply(step, '示例文件已经生成。')
        if (step === 3 && scenario !== 'no-progress') return reply(step, writeAndRead(valid))
        return reply(step, '已复核文件。')
      } })
      try {
        mkdirSync(join(root, 'agent'))
        mkdirSync(join(root, 'sessions'))
        const before = scenario === 'manual' || scenario === 'manual-consult'
        const consult = ['supervisor', 'manual-consult', 'decline', 'abort'].includes(scenario)
        const input: PiAgentQueryOptions = {
          sessionId: id, model, provider: 'custom', baseUrl: 'http://127.0.0.1:' + server.port + '/v1',
          apiKey: 'local-fixture', cwd: root, piAgentDir: join(root, 'agent'), piSessionDir: join(root, 'sessions'),
          prompt: scenario === 'chain' ? prompt + ' 同时核对交付说明文档。' : prompt,
          systemPrompt: '只处理临时目录的数据文件和说明。INTERNAL_CONTROL_ONLY',
          canContinueTab: () => scenario !== 'switched',
          permissionMode: 'bypassPermissions', maxTurns: scenario === 'limit' ? 2 : 12,
          workMode: before ? undefined : { persistent: true, enhanced: true, collaboration: false, fusion: false },
          tabCompletion: { task: scenario === 'chain' ? prompt + ' 同时核对交付说明文档。' : prompt, suggest: true, auto: !before && scenario !== 'disabled', consult },
          consultTab: async (request, signal) => {
            advisor.push(request)
            if (scenario === 'abort') {
              void adapter.abort(id)
              if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
            }
            if (scenario === 'decline' || advisor.length > 1) return '{"action":"stop"}'
            return '{"action":"invalidJson","suggestion":"请再检查结尾多出来的逗号。"}'
          },
          onSessionId: (_, file) => { sessionFile = file },
          canUseTool: async (name, args) => {
            const targets = scenario === 'chain' ? ['data.json', 'plan.md'] : ['data.json']
            if (!['Write', 'Read'].includes(name) || !targets.includes(String(args.file_path))) return { behavior: 'deny', message: '只能操作测试文件' }
            return { behavior: 'allow', updatedInput: args }
          },
        }
        try { for await (const event of adapter.query(input)) events.push(event) } catch (e) {
          if (scenario !== 'abort') throw e
        }
        const continued = ['persist', 'supervisor'].includes(scenario)
        expect(requests.length).toBe(scenario === 'chain' ? 8 : continued ? 4 : scenario === 'no-progress' ? 3 : 2)
        expect(readFileSync(join(root, 'data.json'), 'utf8')).toBe(continued || scenario === 'fixed' || scenario === 'chain' ? valid : invalid)
        expect(sessionFile).toBeTruthy()
        const history = readFileSync(sessionFile!, 'utf8')
        expect(history).not.toContain('Persistent 自动接续')
        expect(history).not.toContain('请再检查结尾多出来的逗号')
        expect(history.split(prompt)).toHaveLength(2)
        for (const req of requests) {
          expect(req.messages.filter(m => m.role === 'user')).toHaveLength(1)
        }
        const suggestions = events.filter(m => m.type === 'prompt_suggestion')
        if (before || scenario === 'disabled') {
          expect(suggestions).toHaveLength(1)
          expect(suggestions[0]).toMatchObject({ session_id: id, suggestion: expect.stringContaining(scenario === 'manual-consult' ? '逗号' : '解析') })
          expect(events.at(-1)).toMatchObject({ type: 'result', subtype: 'success' })
        } else {
          expect(suggestions).toHaveLength(0)
        }
        if (continued) {
          expect(JSON.stringify(requests[2]?.messages)).toContain('Persistent 自动接续')
          expect(JSON.stringify(requests[2]?.messages)).not.toContain('请再检查结尾多出来的逗号')
          expect(JSON.stringify(requests[3]?.messages)).not.toContain('Persistent 自动接续')
          expect(events.at(-1)).toMatchObject({ type: 'result', subtype: 'success' })
        }
        if (scenario === 'chain') {
          expect(events.at(-1)).toMatchObject({ _tabContinuations: ['file', 'json', 'conflict'] })
          expect(readFileSync(join(root, 'plan.md'), 'utf8')).toBe('修订稿')
          expect(requests.flatMap((r, i) => JSON.stringify(r.messages).includes('Persistent 自动接续') ? [i + 1] : [])).toEqual([3, 5, 7])
        } else if (continued || scenario === 'no-progress') expect(events.at(-1)).toMatchObject({ _tabContinuations: ['json'] })
        else expect(events.some(m => '_tabContinuations' in m)).toBe(false)
        expect(advisor.length > 0).toBe(consult)
        expect(advisor.join(' ')).not.toMatch(/INTERNAL_CONTROL_ONLY|for-local-only|mirage-tab-loop-/)
      } finally {
        adapter.dispose()
        server.stop(true)
        rmSync(root, { recursive: true, force: true })
      }
    }, 20000)
})

describe('Persistent 的自动复核上限贯穿规划、工具回执和短期接续', () => {
  test.each([
    { from: 'TaskCreate', rounds: 7, count: 8 },
    { from: 'TaskCreate', rounds: 5, count: 6 },
    { from: 'TaskCreate', rounds: 20, count: 21 },
    { from: 'TaskUpdate', rounds: 20, count: 2 },
    { from: 'advisor', rounds: 9, count: 10 },
  ] as const)('$from 选择 $rounds 轮时只追踪仍未回读的文件', async ({ from, rounds, count }) => {
    const root = mkdtempSync(join(tmpdir(), 'mirage-persistent-budget-'))
    const deliverables = Array.from({ length: count }, (_, i) => 'part-' + (i + 1) + '.txt')
    const adapter = new PiAgentAdapter()
    const task = '逐一核对已整理好的各份说明，逐份读取最终交付的副本。'
    const requests: RequestBody[] = []
    const events: SDKMessage[] = []
    const readPaths: string[] = []
    let advice = 0
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
      if (req.method === 'GET') return Response.json({ data: [{ id: model, max_output_tokens: 8192, context_length: 64000 }] })
      const step = requests.push(await req.json() as RequestBody)
      const batches = [deliverables.slice(0, 16), deliverables.slice(16)].filter(batch => batch.length)
      if (step === 1) return reply(step, batches.map((batch, i) => ({ name: 'TaskCreate', args: {
        subject: '回读交付说明 ' + (i + 1), deliverables: batch, ...(i === 0 && from === 'TaskCreate' && { reviewRounds: rounds }),
      } })))
      if (step === 2) return reply(step, batches.map((_, i) => ({ name: 'TaskUpdate', args: {
        taskId: String(i + 1), status: 'completed', ...(i === 0 && from === 'TaskUpdate' && { reviewRounds: rounds }),
      } })))
      const path = deliverables[(step - 4) / 2]
      if (path) return reply(step, [{ name: 'read', args: { path } }])
      return reply(step, '已登记各份说明。')
    } })
    try {
      mkdirSync(join(root, 'agent'))
      mkdirSync(join(root, 'sessions'))
      for (const path of deliverables) await Bun.write(join(root, path), '隔离用例中的说明副本。')
      const input: PiAgentQueryOptions = {
        sessionId: 'budget-' + from, model, provider: 'custom', baseUrl: 'http://127.0.0.1:' + server.port + '/v1',
        apiKey: 'local-fixture', cwd: root, piAgentDir: join(root, 'agent'), piSessionDir: join(root, 'sessions'),
        prompt: task, systemPrompt: '只核对本轮登记的文件。', permissionMode: 'bypassPermissions', maxTurns: 64,
        workMode: { persistent: true, enhanced: true, collaboration: false, fusion: false },
        tabCompletion: { task, suggest: true, auto: true, consult: from === 'advisor' },
        consultTab: async () => {
          advice++
          return JSON.stringify({ action: 'file', reviewRounds: advice === 1 ? rounds : 20 })
        },
        canUseTool: async (name, args) => {
          if (name === 'Read' && deliverables.includes(String(args.file_path))) readPaths.push(String(args.file_path))
          else if (name !== 'TaskCreate' && name !== 'TaskUpdate') return { behavior: 'deny', message: '仅允许核对已登记的副本' }
          return { behavior: 'allow', updatedInput: args }
        },
      }
      for await (const event of adapter.query(input)) events.push(event)
      const expected = Math.min(rounds, count)
      expect(readPaths).toEqual(deliverables.slice(0, expected))
      expect(requests).toHaveLength(3 + expected * 2)
      expect(advice).toBe(from === 'advisor' ? expected : 0)
      for (const [index, request] of requests.entries()) {
        expect(request.messages.filter(m => m.role === 'user')).toHaveLength(1)
        const context = JSON.stringify(request.messages)
        if (index >= 3 && index % 2 === 1) {
          expect(context).toContain('这是第 ' + ((index - 1) / 2) + ' 轮复核，本次上限 ' + rounds + ' 轮')
        } else expect(context).not.toContain('Persistent 自动接续')
      }
      expect(events.at(-1)).toMatchObject({ type: 'result', subtype: 'success', _tabContinuations: Array(expected).fill('file') })
    } finally {
      adapter.dispose()
      server.stop(true)
      rmSync(root, { recursive: true, force: true })
    }
  }, 30000)
})

describe('同一 Pi 会话中的用户插话', () => {
  test.each(['steer', 'pause'] as const)('运行中 %s 只对新任务继续，咨询只看到前台输入', async scenario => {
    const root = mkdtempSync(join(tmpdir(), 'mirage-tab-user-'))
    const requests: RequestBody[] = []
    const adapter = new PiAgentAdapter()
    const id = 'queue-' + scenario
    const advice: string[] = []
    const events: SDKMessage[] = []
    const task = scenario === 'steer' ? '改成写新的报告，检查文件。' : '暂时不要继续核对了。'
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
      if (req.method === 'GET') return Response.json({ data: [{ id: model, max_output_tokens: 10000, context_length: 64000 }] })
      const step = requests.push(await req.json() as RequestBody)
      if (step === 1) return reply(step, writeAndRead('{"obsolete":true,}'))
      if (step === 2) {
        await adapter.sendQueuedMessage(id, {
          type: 'user', priority: 'now', parent_tool_use_id: null, session_id: id,
          message: { role: 'user', content: 'INTERNAL_EXPANDED_CONTEXT\n\n' + task },
        }, { tabTask: task })
        return reply(step, '旧任务初稿。')
      }
      if (scenario === 'pause') return reply(step, '已停止。')
      if (step === 3) return reply(step, [{ name: 'write', args: { path: 'new.txt', content: '新报告' } }])
      if (step === 5) return reply(step, [{ name: 'read', args: { path: 'new.txt' } }])
      return reply(step, '新报告已处理。')
    } })
    try {
      for (const name of ['agent', 'sessions']) mkdirSync(join(root, name))
      const input: PiAgentQueryOptions = {
        sessionId: id, model, provider: 'custom', baseUrl: 'http://127.0.0.1:' + server.port + '/v1',
        apiKey: 'local-fixture', cwd: root, piAgentDir: join(root, 'agent'), piSessionDir: join(root, 'sessions'),
        prompt, systemPrompt: '只核对用户最后指定的文件。', permissionMode: 'bypassPermissions', maxTurns: 10,
        workMode: { persistent: true, enhanced: true, collaboration: false, fusion: false },
        tabCompletion: { task: prompt, suggest: true, auto: true, consult: true },
        consultTab: async request => {
          advice.push(request)
          return request.includes('"key":"file"') ? '{"action":"file"}' : '{"action":"stop"}'
        },
        canContinueTab: () => true,
        canUseTool: async (name, args) =>
          ['Write', 'Read'].includes(name) && ['data.json', 'new.txt'].includes(String(args.file_path))
            ? { behavior: 'allow', updatedInput: args } : { behavior: 'deny', message: '仅限测试文件' },
      }
      for await (const message of adapter.query(input)) events.push(message)
      expect(events.at(-1)).toMatchObject({ type: 'result', subtype: 'success' })
      expect(events.some(m => m.type === 'prompt_suggestion')).toBe(false)
      expect(requests).toHaveLength(scenario === 'steer' ? 6 : 3)
      expect(requests.at(-1)?.messages.filter(m => m.role === 'user')).toHaveLength(2)
      expect(requests.flatMap((v, i) => JSON.stringify(v.messages).includes('Persistent 自动接续') ? [i + 1] : []))
        .toEqual(scenario === 'steer' ? [5] : [])
      expect(advice.join('\n')).not.toMatch(/INTERNAL_EXPANDED_CONTEXT|invalidJson|obsolete|data\.json/)
      expect(advice).toHaveLength(scenario === 'steer' ? 2 : 0)
      if (scenario === 'steer') {
        expect(advice[0]).toContain('新的报告')
        expect(events.at(-1)).toMatchObject({ _tabContinuations: ['file'] })
        expect(readFileSync(join(root, 'new.txt'), 'utf8')).toBe('新报告')
      }
    } finally {
      adapter.dispose()
      server.stop(true)
      rmSync(root, { recursive: true, force: true })
    }
  }, 20000)
})
