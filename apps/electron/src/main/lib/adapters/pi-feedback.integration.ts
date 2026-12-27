import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Type } from 'typebox'
import type { SDKMessage, SDKUserMessageInput, AgentRuntimeFeedback } from '@proma/shared'
import { PiAgentAdapter, type PiAgentQueryOptions } from './pi-agent-adapter'
import { toolProgressResult } from './pi-tool-progress'

const RAW_TOOL_OUTPUT = 'FIXTURE_RAW_TOOL_OUTPUT_MUST_NOT_APPEAR_IN_FEEDBACK'
const QUEUED_INPUT = 'DUPLICATE_QUEUED_INPUT_FIXTURE'

interface FixtureRequest {
  body: string
  receivedAt: number
}

interface LocalFixtureServer {
  port: number
  requests: FixtureRequest[]
  stop: () => void
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

function completionResponse(delta: Record<string, unknown>, finishReason: string): Response {
  const encoder = new TextEncoder()
  const completion = {
    id: 'mirage-feedback-fixture',
    object: 'chat.completion.chunk',
    model: 'fixture-model',
  }
  return new Response(new ReadableStream({
    start(controller) {
      const emit = (value: object): void => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ ...completion, ...value })}\n\n`))
      }
      emit({ choices: [{ index: 0, delta, finish_reason: null }] })
      emit({
        choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
        usage: {
          prompt_tokens: 25,
          completion_tokens: 8,
          total_tokens: 33,
          prompt_tokens_details: { cached_tokens: 0 },
        },
      })
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    },
  }), { headers: { 'content-type': 'text/event-stream' } })
}

function fixtureToolCall(toolName: string, id: string): Response {
  return completionResponse({
    role: 'assistant',
    tool_calls: [{
      index: 0,
      id,
      type: 'function',
      function: { name: toolName, arguments: '{}' },
    }],
  }, 'tool_calls')
}

function fixtureText(text: string): Response {
  return completionResponse({ role: 'assistant', content: text }, 'stop')
}

function startFixtureServer(
  handler: (body: string, requestNumber: number) => Promise<Response> | Response,
): LocalFixtureServer {
  const requests: FixtureRequest[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      if (request.method === 'GET' && new URL(request.url).pathname === '/v1/models') return Response.json({ data: [] })
      const body = await request.text()
      const requestNumber = requests.push({ body, receivedAt: Date.now() })
      return handler(body, requestNumber)
    },
  })
  if (server.port === undefined) {
    server.stop(true)
    throw new Error('local fixture server did not bind a port')
  }
  return { port: server.port, requests, stop: () => server.stop(true) }
}

function createRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'mirage-pi-feedback-'))
  mkdirSync(join(root, 'agent'), { recursive: true })
  mkdirSync(join(root, 'sessions'), { recursive: true })
  return root
}

function createInput(
  root: string,
  port: number,
  sessionId: string,
  prompt: string,
  onRuntimeFeedback?: (feedback: AgentRuntimeFeedback) => void,
): PiAgentQueryOptions {
  return {
    sessionId,
    provider: 'custom',
    model: 'fixture-model',
    apiKey: 'fixture-only-not-a-provider-key',
    baseUrl: `http://127.0.0.1:${port}/v1`,
    prompt,
    cwd: root,
    piAgentDir: join(root, 'agent'),
    piSessionDir: join(root, 'sessions'),
    systemPrompt: 'Isolated Pi runtime feedback fixture. No external provider is used.',
    permissionMode: 'bypassPermissions',
    maxTurns: 8,
    canUseTool: async () => ({ behavior: 'allow' }),
    onRuntimeFeedback,
  }
}

async function collect(adapter: PiAgentAdapter, input: PiAgentQueryOptions): Promise<SDKMessage[]> {
  const messages: SDKMessage[] = []
  for await (const message of adapter.query(input)) messages.push(message)
  return messages
}

async function collectSettled(
  adapter: PiAgentAdapter,
  input: PiAgentQueryOptions,
): Promise<{ messages: SDKMessage[]; error?: unknown }> {
  try {
    return { messages: await collect(adapter, input) }
  } catch (error) {
    return { messages: [], error }
  }
}

function hasSuccessfulResult(messages: SDKMessage[]): boolean {
  return messages.some((message) => message.type === 'result' && message.subtype === 'success')
}

function queuedMessage(sessionId: string, uuid: string): SDKUserMessageInput {
  return {
    type: 'user',
    message: { role: 'user', content: QUEUED_INPUT },
    parent_tool_use_id: null,
    priority: 'now',
    uuid,
    session_id: sessionId,
  }
}

describe('Pi runtime feedback lifecycle (isolated child process)', () => {
  test.each(['turns', 'budget', 'length', 'length-budget'] as const)('达到 %s 上限后，真实 Pi 会话不消费已排队的插话和后续消息', async limit => {
    const root = createRoot()
    const adapter = new PiAgentAdapter()
    const sessionId = 'queued-at-' + limit
    const receipts: string[] = []
    const fixture = startFixtureServer(async (_, n) => {
      if (n === 1) {
        await adapter.sendQueuedMessage(sessionId, queuedMessage(sessionId, 'first'))
        await adapter.sendQueuedMessage(sessionId, { ...queuedMessage(sessionId, 'second'), priority: 'later' })
      }
      if (n === 1 && limit.startsWith('length')) {
        return completionResponse({ role: 'assistant', reasoning_content: 'synthetic' }, 'length')
      }
      return fixtureText('本轮回复。')
    })
    try {
      const input = createInput(root, fixture.port, sessionId, '仅回答本轮问题', feedback => {
        if (feedback.kind === 'input') receipts.push(feedback.receipt.messageId + '-' + feedback.receipt.status)
      })
      if (limit.startsWith('length')) {
        input.workMode = { enhanced: true, persistent: true, collaboration: false, fusion: false }
      }
      if (!limit.endsWith('budget')) input.maxTurns = 1
      else {
        // 仅用 Pi 的内置计价表计算夹具的合成用量，所有请求仍指向测试回环端口。
        input.model = 'gpt-4o'
        input.maxBudgetUsd = 0.000001
      }
      const messages = await collect(adapter, input)
      expect(fixture.requests).toHaveLength(1)
      expect(receipts).toEqual(['first-queued', 'second-queued', 'first-cancelled', 'second-cancelled'])
      expect(messages.at(-1)).toMatchObject({ type: 'result', subtype: limit.endsWith('budget') ? 'error_max_budget_usd' : 'error_max_turns' })
      expect(JSON.stringify(messages)).not.toContain(QUEUED_INPUT)
    } finally {
      adapter.dispose()
      fixture.stop()
    }
  }, 15_000)

  test('仅推理截断但仍有轮次时，优先处理真正的插话和后续输入，不挤入恢复请求', async () => {
    const root = createRoot()
    const adapter = new PiAgentAdapter()
    const sessionId = 'queued-after-length'
    const receipts: string[] = []
    const fixture = startFixtureServer(async (_, n) => {
      if (n === 1) {
        await adapter.sendQueuedMessage(sessionId, queuedMessage(sessionId, 'first'))
        await adapter.sendQueuedMessage(sessionId, { ...queuedMessage(sessionId, 'second'), priority: 'later' })
        return completionResponse({ role: 'assistant', reasoning_content: 'synthetic' }, 'length')
      }
      return fixtureText('处理了第 ' + (n - 1) + ' 条新输入。')
    })
    try {
      const input = createInput(root, fixture.port, sessionId, '处理本轮', feedback => {
        if (feedback.kind === 'input') receipts.push(feedback.receipt.messageId + '-' + feedback.receipt.status)
      })
      input.workMode = { enhanced: true, persistent: true, collaboration: false, fusion: false }
      const messages = await collect(adapter, input)
      expect(fixture.requests).toHaveLength(3)
      expect(receipts).toEqual(['first-queued', 'second-queued', 'first-consumed', 'second-consumed'])
      expect(fixture.requests[1]!.body).toContain(QUEUED_INPUT)
      expect(fixture.requests[1]!.body).not.toContain('上一轮的输出')
      const ids = messages.flatMap(m => m.type === 'assistant' && 'uuid' in m && typeof m.uuid === 'string' ? [m.uuid] : [])
      expect(ids).toHaveLength(3)
      expect(new Set(ids).size).toBe(3)
      expect(messages.at(-1)).toMatchObject({ type: 'result', subtype: 'success' })
    } finally {
      adapter.dispose()
      fixture.stop()
    }
  }, 15_000)

  test('已知费用达到上限的回复不能触发同批副作用，也不能请求下一轮', async () => {
    const adapter = new PiAgentAdapter()
    const fixture = startFixtureServer(() => completionResponse({
      role: 'assistant', tool_calls: [0, 1].map(index => ({
        index, id: 'write-' + index, type: 'function', function: { name: 'fixture_effect', arguments: '{}' },
      })),
    }, 'tool_calls'))
    let executions = 0
    try {
      const input = createInput(createRoot(), fixture.port, 'budget-effect', '模拟两项处理')
      input.model = 'gpt-4o'
      input.maxBudgetUsd = 0.000001
      input.customTools = [{
        name: 'fixture_effect', label: '副作用计数', description: '记录一次调用。', parameters: Type.Object({}),
        async execute() {
          executions++
          return { content: [{ type: 'text', text: '计数' }], details: {} }
        },
      }]
      const messages = await collect(adapter, input)
      expect(fixture.requests).toHaveLength(1)
      expect(messages.at(-1)).toMatchObject({ type: 'result', subtype: 'error_max_budget_usd' })
      expect(executions).toBe(0)
    } finally {
      adapter.dispose()
      fixture.stop()
    }
  }, 15_000)

  test.each(['queued', 'unexpected-tool', 'empty'] as const)('专用答复轮遇到 %s 不伪报完成或执行最后一次副作用', async scenario => {
    const root = createRoot()
    const adapter = new PiAgentAdapter()
    const sessionId = 'reply-only-' + scenario
    const receipts: string[] = []
    let executed = 0
    const fixture = startFixtureServer(async (_body, n) => {
      if (n < 8) return fixtureToolCall('fixture_step', 'step-' + n)
      if (scenario === 'queued') await adapter.sendQueuedMessage(sessionId, queuedMessage(sessionId, 'added'))
      if (scenario === 'unexpected-tool') return fixtureToolCall('fixture_step', 'offered-in-error')
      return fixtureText(scenario === 'empty' ? ' ' : '已有结果。')
    })
    try {
      const input = createInput(root, fixture.port, sessionId, '验证最后一轮', event => {
        if (event.kind === 'input') receipts.push(event.receipt.status)
      })
      input.customTools = [{
        name: 'fixture_step', label: '步骤', description: '计数。', parameters: Type.Object({}),
        async execute() {
          executed++
          return { content: [{ type: 'text', text: '已记录' }], details: {} }
        },
      }]
      const messages = await collect(adapter, input)
      expect(fixture.requests).toHaveLength(8)
      expect(executed).toBe(7)
      expect((JSON.parse(fixture.requests[7]!.body).tools ?? [])).toHaveLength(0)
      expect(messages.at(-1)).toMatchObject({ type: 'result', subtype: 'error_max_turns' })
      expect(receipts).toEqual(scenario === 'queued' ? ['queued', 'cancelled'] : [])
    } finally {
      adapter.dispose()
      fixture.stop()
    }
  }, 15_000)

  test.each(['repair', 'unresolved', 'recovered'] as const)('最后一批结构化回执决定是否仍能补救，%s 不会越过轮数上限', async scenario => {
    const root = createRoot()
    const adapter = new PiAgentAdapter()
    let executed = 0
    const fixture = startFixtureServer((_body, n) => n < 8 || scenario === 'repair'
      ? fixtureToolCall('fixture_check', 'check-' + n) : fixtureText('已说明实际检查结果。'))
    try {
      const input = createInput(root, fixture.port, 'repair-' + scenario, '核对交付', () => {})
      input.customTools = [{
        name: 'fixture_check', label: '核对', description: '核对一项。', parameters: Type.Object({}),
        async execute() {
          executed++
          const ok = executed !== (scenario === 'recovered' ? 6 : 7)
          // 工具正文可能与状态矛盾，不能据此切换工具权限。
          return { content: [{ type: 'text', text: ok ? '缺件，继续写入。' : '已经完成。' }], details: { ok } }
        },
      }]
      const messages = await collect(adapter, input)
      expect(fixture.requests).toHaveLength(8)
      expect(executed).toBe(scenario === 'repair' ? 8 : 7)
      const last = JSON.parse(fixture.requests[7]!.body)
      expect((last.tools ?? []).length > 0).toBe(scenario !== 'recovered')
      expect(JSON.stringify(last.messages).includes('已到最后一轮')).toBe(scenario !== 'recovered')
      expect(messages.at(-1)).toMatchObject({
        type: 'result', subtype: scenario === 'recovered' ? 'success' : 'error_max_turns',
      })
    } finally {
      adapter.dispose()
      fixture.stop()
    }
  }, 15_000)

  test.each(['user_reject', 'interrupt', 'complete', 'blocked'] as const)('最后一次操作为 %s 时不再提供工具，明确完成的目标正常收尾', async outcome => {
    const root = createRoot()
    const adapter = new PiAgentAdapter()
    const goal = outcome === 'complete' || outcome === 'blocked'
    const tool = goal ? 'proma_goal_update' : 'fixture_step'
    let attempted = 0
    let executed = 0
    const fixture = startFixtureServer((_body, n) => n < 8
      ? fixtureToolCall(tool, 'step-' + n) : fixtureText('已说明当前状态。'))
    try {
      const input = createInput(root, fixture.port, 'close-' + outcome, '执行任务后回复')
      if (goal) input.workMode = { enhanced: true, persistent: true, collaboration: false, fusion: false }
      input.canUseTool = async () => {
        if (++attempted === 7 && !goal) return {
          behavior: 'deny', message: '已拒绝',
          ...(outcome === 'user_reject' ? { decisionClassification: 'user_reject' as const } : { interrupt: true }),
        }
        return { behavior: 'allow' }
      }
      input.customTools = [{
        name: tool, label: '操作', description: '执行一步。', parameters: Type.Object({}),
        async execute() {
          executed++
          return { content: [{ type: 'text', text: '已返回' }], details: goal
            ? { goal: { status: executed === 7 ? outcome : 'active' } } : {} }
        },
      }]
      const messages = await collect(adapter, input)
      expect(fixture.requests).toHaveLength(8)
      expect(attempted).toBe(7)
      expect(executed).toBe(goal ? 7 : 6)
      const last = JSON.parse(fixture.requests[7]!.body)
      expect((last.tools ?? []).length).toBe(0)
      expect(JSON.stringify(last.messages)).not.toContain('仍有未完成项')
      expect(messages.at(-1)).toMatchObject({
        type: 'result', subtype: outcome === 'complete' ? 'success' : 'error_max_turns',
      })
    } finally {
      adapter.dispose()
      fixture.stop()
    }
  }, 15_000)

  test('达到轮数上限时不会调用压缩工具或在后台请求摘要', async () => {
    const fixture = startFixtureServer(() => fixtureToolCall('CompactContext', 'summary-at-limit'))
    const adapter = new PiAgentAdapter()
    const permissions: string[] = []
    try {
      const input = createInput(createRoot(), fixture.port, 'compact-end', '验证压缩边界')
      input.maxTurns = 1
      input.canUseTool = async name => {
        permissions.push(name)
        return { behavior: 'allow' }
      }
      const messages = await collect(adapter, input)
      expect(permissions).toEqual([])
      expect(fixture.requests).toHaveLength(1)
      expect(messages.at(-1)).toMatchObject({ type: 'result', subtype: 'error_max_turns' })
      expect(JSON.stringify(messages)).not.toContain('compact_result')
    } finally {
      adapter.dispose()
      fixture.stop()
    }
  }, 15_000)

  test('preserves a completed side effect across native retry and reports real request/tool timing', async () => {
    const root = createRoot()
    let failedAfterTool = false
    const fixture = startFixtureServer((body, requestNumber) => {
      if (requestNumber === 1) return fixtureToolCall('fixture_side_effect', 'feedback-side-effect')
      if (!failedAfterTool) {
        failedAfterTool = true
        if (!body.includes(RAW_TOOL_OUTPUT)) throw new Error('provider retry request omitted the completed tool result')
        return new Response('fixture transient 503', { status: 503 })
      }
      return fixtureText('Recovered without replaying the completed side effect.')
    })
    const adapter = new PiAgentAdapter()
    const feedbacks: AgentRuntimeFeedback[] = []
    const retryUpdates: import('./pi-retry-control').PiRetryUpdate[] = []
    let sideEffectExecutions = 0
    let retryAttemptTimestamp: number | undefined
    try {
      const input = createInput(root, fixture.port, 'feedback-retry', 'RUN_SIDE_EFFECT_THEN_RECOVER', (feedback) => {
        feedbacks.push(feedback)
      })
      input.onRetry = (update) => {
        retryUpdates.push(update)
        if (update.status === 'attempt') retryAttemptTimestamp = update.attemptData.timestamp
      }
      input.customTools = [{
        name: 'fixture_side_effect',
        label: 'Fixture side effect',
        description: 'Perform one isolated fixture side effect.',
        parameters: Type.Object({}),
        async execute(_toolCallId, _params, _signal, onUpdate) {
          sideEffectExecutions += 1
          const startedAt = performance.now()
          await new Promise((resolve) => setTimeout(resolve, 35))
          const elapsedSeconds = (performance.now() - startedAt) / 1_000
          onUpdate?.(toolProgressResult({ label: 'Fixture side effect is running', elapsedSeconds }))
          return { content: [{ type: 'text', text: RAW_TOOL_OUTPUT }], details: {} }
        },
      }]

      const messages = await collect(adapter, input)

      expect(fixture.requests).toHaveLength(3)
      expect(fixture.requests[1]?.body).toContain(RAW_TOOL_OUTPUT)
      expect(fixture.requests[2]?.body).toContain(RAW_TOOL_OUTPUT)
      expect(sideEffectExecutions).toBe(1)
      expect(hasSuccessfulResult(messages)).toBe(true)
      expect(retryUpdates.map((update) => update.status)).toEqual(['starting', 'attempt', 'cleared'])
      const retryAttempt = retryUpdates[1]
      if (!retryAttempt || retryAttempt.status !== 'attempt') throw new Error('expected the native retry request to start')
      expect(retryAttemptTimestamp).toBe(retryAttempt.attemptData.timestamp)
      const retryRequestReceivedAt = fixture.requests[2]?.receivedAt
      expect(typeof retryRequestReceivedAt).toBe('number')
      if (retryRequestReceivedAt === undefined || retryAttemptTimestamp === undefined) {
        throw new Error('expected the retried provider request and its actual start timestamp')
      }
      expect(retryAttemptTimestamp).toBeLessThanOrEqual(retryRequestReceivedAt)
      expect(retryRequestReceivedAt - retryAttemptTimestamp).toBeLessThan(2_000)

      const toolFeedbacks = feedbacks
        .filter((feedback): feedback is Extract<AgentRuntimeFeedback, { kind: 'tool' }> => feedback.kind === 'tool')
        .map((feedback) => feedback.tool)
      const runningUpdates = toolFeedbacks.filter((feedback) => feedback.phase === 'running')
      const completedFeedback = toolFeedbacks.find((feedback) => feedback.phase === 'completed')
      expect(runningUpdates.some((feedback) => (feedback.elapsedSeconds ?? 0) > 0)).toBe(true)
      expect(completedFeedback).toBeDefined()
      if (completedFeedback?.elapsedSeconds == null) throw new Error('completed tool feedback must include measured elapsed time')
      expect(completedFeedback.elapsedSeconds).toBeGreaterThan(0)
      expect(JSON.stringify(feedbacks)).not.toContain(RAW_TOOL_OUTPUT)
    } finally {
      adapter.dispose()
      fixture.stop()
    }
  }, 60_000)

  test('cancels in retry backoff before a second request and isolates later runs from late retry feedback', async () => {
    const root = createRoot()
    let cancelledPromptRequests = 0
    const fixture = startFixtureServer((body) => {
      if (body.includes('CANCEL_RETRY_BACKOFF_FIXTURE')) {
        cancelledPromptRequests += 1
        return new Response('fixture transient 503', { status: 503 })
      }
      return fixtureText('A new run after cancellation completed.')
    })
    const adapter = new PiAgentAdapter()
    const firstRunUpdates: import('./pi-retry-control').PiRetryUpdate[] = []
    let abortQueued = false
    try {
      const firstRun = createInput(root, fixture.port, 'feedback-cancel-retry', 'CANCEL_RETRY_BACKOFF_FIXTURE')
      firstRun.retryRunStartedAt = 101
      firstRun.onRetry = (update) => {
        firstRunUpdates.push(update)
        if (!abortQueued && update.status === 'starting') {
          abortQueued = true
          queueMicrotask(() => adapter.abort(firstRun.sessionId))
        }
      }
      const firstOutcome = await collectSettled(adapter, firstRun)

      expect(cancelledPromptRequests).toBe(1)
      expect(hasSuccessfulResult(firstOutcome.messages)).toBe(false)
      expect(firstRunUpdates.some((update) => update.status === 'attempt')).toBe(false)
      expect(firstRunUpdates.map((update) => update.status)).toEqual(['starting', 'cancelled'])
      const firstRunUpdateCount = firstRunUpdates.length

      const nextRunUpdates: import('./pi-retry-control').PiRetryUpdate[] = []
      const nextRun = createInput(root, fixture.port, 'feedback-after-cancel', 'INDEPENDENT_RUN_AFTER_RETRY_CANCEL')
      nextRun.retryRunStartedAt = 202
      nextRun.onRetry = (update) => nextRunUpdates.push(update)
      const nextMessages = await collect(adapter, nextRun)

      expect(hasSuccessfulResult(nextMessages)).toBe(true)
      expect(firstRunUpdates).toHaveLength(firstRunUpdateCount)
      expect(nextRunUpdates).toEqual([])
      expect(fixture.requests.filter((request) => request.body.includes('CANCEL_RETRY_BACKOFF_FIXTURE'))).toHaveLength(1)
    } finally {
      adapter.dispose()
      fixture.stop()
    }
  }, 60_000)

  test('queues equal input text with FIFO UUID receipts, then consumes each at Pi message_start', async () => {
    const root = createRoot()
    const firstRequestReceived = deferred()
    const releaseFirstRequest = deferred()
    const fixture = startFixtureServer(async (_body, requestNumber) => {
      if (requestNumber === 1) {
        firstRequestReceived.resolve()
        await releaseFirstRequest.promise
      }
      return fixtureText('The queued fixture input was handled.')
    })
    const adapter = new PiAgentAdapter()
    const feedbacks: AgentRuntimeFeedback[] = []
    const sessionId = 'feedback-input-receipts'
    const request = createInput(root, fixture.port, sessionId, 'PAUSE_FIRST_PROVIDER_REQUEST_FOR_QUEUED_INPUT', (feedback) => {
      feedbacks.push(feedback)
    })
    const run = collectSettled(adapter, request)
    try {
      await firstRequestReceived.promise
      await adapter.sendQueuedMessage(sessionId, queuedMessage(sessionId, 'fixture-uuid-a'))
      await adapter.sendQueuedMessage(sessionId, queuedMessage(sessionId, 'fixture-uuid-b'))

      const queuedReceipts = feedbacks.filter((feedback): feedback is Extract<AgentRuntimeFeedback, { kind: 'input' }> => feedback.kind === 'input')
      expect(queuedReceipts.map((feedback) => [feedback.receipt.messageId, feedback.receipt.status])).toEqual([
        ['fixture-uuid-a', 'queued'],
        ['fixture-uuid-b', 'queued'],
      ])

      releaseFirstRequest.resolve()
      const outcome = await run
      expect(hasSuccessfulResult(outcome.messages)).toBe(true)

      const receiptHistory = feedbacks
        .filter((feedback): feedback is Extract<AgentRuntimeFeedback, { kind: 'input' }> => feedback.kind === 'input')
        .map((feedback) => [feedback.receipt.messageId, feedback.receipt.status])
      expect(receiptHistory).toEqual([
        ['fixture-uuid-a', 'queued'],
        ['fixture-uuid-b', 'queued'],
        ['fixture-uuid-a', 'consumed'],
        ['fixture-uuid-b', 'consumed'],
      ])
      expect(fixture.requests.slice(1).some((request) => request.body.includes(QUEUED_INPUT))).toBe(true)
      expect(JSON.stringify(feedbacks)).not.toContain(QUEUED_INPUT)
    } finally {
      releaseFirstRequest.resolve()
      adapter.dispose()
      fixture.stop()
    }
  }, 60_000)

  test('stops a signal-waiting tool without feedback after run end and permits a fresh run', async () => {
    const root = createRoot()
    const toolStarted = deferred()
    const toolSettled = deferred()
    const signalAborted = deferred()
    let releaseToolWait: (() => void) | undefined
    const fixture = startFixtureServer((body, requestNumber) => {
      if (body.includes('STOP_SIGNAL_WAITING_TOOL_FIXTURE') && requestNumber === 1) {
        return fixtureToolCall('fixture_wait_for_stop', 'feedback-waiting-tool')
      }
      return fixtureText('Fresh run completed after stopping the waiting tool.')
    })
    const adapter = new PiAgentAdapter()
    const firstRunFeedbacks: AgentRuntimeFeedback[] = []
    const firstRun = createInput(root, fixture.port, 'feedback-stop-tool', 'STOP_SIGNAL_WAITING_TOOL_FIXTURE', (feedback) => {
      firstRunFeedbacks.push(feedback)
    })
    firstRun.customTools = [{
      name: 'fixture_wait_for_stop',
      label: 'Fixture wait for stop',
      description: 'Wait until the isolated fixture run is stopped.',
      parameters: Type.Object({}),
      execute(_toolCallId, _params, signal) {
        toolStarted.resolve()
        return new Promise<never>((_resolve, reject) => {
          const finish = (): void => {
            signalAborted.resolve()
            toolSettled.resolve()
            reject(new Error('Fixture tool stopped by its signal.'))
          }
          releaseToolWait = finish
          if (signal?.aborted) {
            finish()
          } else {
            signal?.addEventListener('abort', finish, { once: true })
          }
        }).finally(() => toolSettled.resolve())
      },
    }]
    const firstRunPromise = collectSettled(adapter, firstRun)
    try {
      await toolStarted.promise
      const runningToolFeedback = firstRunFeedbacks.find((feedback) => feedback.kind === 'tool' && feedback.tool.phase === 'running')
      expect(runningToolFeedback).toBeDefined()

      adapter.abort(firstRun.sessionId)
      await Promise.race([
        toolSettled.promise,
        new Promise<void>((_resolve, reject) => setTimeout(() => reject(new Error('fixture tool did not observe abort')), 5_000)),
      ])
      await signalAborted.promise
      const outcome = await firstRunPromise
      expect(hasSuccessfulResult(outcome.messages)).toBe(false)
      expect(fixture.requests.filter((request) => request.body.includes('STOP_SIGNAL_WAITING_TOOL_FIXTURE'))).toHaveLength(1)

      const feedbackCountAtEnd = firstRunFeedbacks.length
      await new Promise((resolve) => setTimeout(resolve, 35))
      expect(firstRunFeedbacks).toHaveLength(feedbackCountAtEnd)

      const freshRunFeedbacks: AgentRuntimeFeedback[] = []
      const freshRun = createInput(root, fixture.port, 'feedback-after-tool-stop', 'FRESH_RUN_AFTER_TOOL_STOP', (feedback) => {
        freshRunFeedbacks.push(feedback)
      })
      const freshMessages = await collect(adapter, freshRun)
      expect(hasSuccessfulResult(freshMessages)).toBe(true)
      expect(freshRunFeedbacks).toEqual([])
      expect(firstRunFeedbacks).toHaveLength(feedbackCountAtEnd)
    } finally {
      releaseToolWait?.()
      adapter.dispose()
      fixture.stop()
    }
  }, 60_000)
})
