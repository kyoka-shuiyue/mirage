import { expect, test } from 'bun:test'
import { Agent } from '@earendil-works/pi-agent-core'
import { createAssistantMessageEventStream, type AssistantMessage, type Model } from '@earendil-works/pi-ai'
import type { AgentSession } from '@earendil-works/pi-coding-agent'
import { createAgentRuntimeGuard } from '../agent-runtime-guards'
import { installRuntimeGuardHooks } from './pi-agent-adapter'

test('给定达到最大轮次且仍有排队输入，finishTurn 在新请求前结束且不清空输入', async () => {
  let requests = 0
  const model: Model<'openai-completions'> = {
    id: 'fixture', name: 'fixture', provider: 'fixture', api: 'openai-completions', baseUrl: 'http://127.0.0.1',
    reasoning: false, input: ['text'], contextWindow: 128000, maxTokens: 4096,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }
  const agent = new Agent({ initialState: { model }, streamFn: () => {
    requests += 1
    const stream = createAssistantMessageEventStream()
    const message: AssistantMessage = {
      role: 'assistant', content: [{ type: 'text', text: 'done' }], api: model.api, provider: model.provider, model: model.id,
      stopReason: 'stop', timestamp: Date.now(),
      usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 11, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    }
    stream.push({ type: 'done', reason: 'stop', message })
    return stream
  } })
  const guard = createAgentRuntimeGuard({ maxTurns: 1 })
  installRuntimeGuardHooks({ agent } as AgentSession, guard)
  agent.subscribe(event => { if (event.type === 'message_end') guard.recordMessage(event.message) })
  agent.followUp({ role: 'user', content: 'queued input', timestamp: Date.now() })
  await agent.prompt('first prompt')
  expect(requests).toBe(1)
  expect(agent.hasQueuedMessages()).toBe(true)
  expect(guard.getLimitResultOverride()?.terminalReason).toBe('max_turns')
})

test('长任务接近上限才提醒收尾，只有模型回复计轮，保留原始的硬停止', () => {
  const guard = createAgentRuntimeGuard({ maxTurns: 30 })
  const assistant = { role: 'assistant' } as AssistantMessage
  for (let i = 0; i < 25; i++) {
    expect(guard.closingNotice()).toBeUndefined()
    guard.recordMessage({ role: 'user', content: '补充', timestamp: i })
    guard.recordMessage(assistant)
  }
  for (let remaining = 5; remaining > 0; remaining--) {
    expect(guard.closingNotice()?.message).toContain(remaining > 1 ? '还剩 ' + remaining + ' 轮' : '直接答复')
    expect(guard.shouldStopBeforeNextTurn()).toBe(false)
    guard.recordMessage(assistant)
  }
  expect(guard.closingNotice()).toBeUndefined()
  expect(guard.getLimitResultOverride()?.terminalReason).toBe('max_turns')
})

test.each(['markup', 'double', 'ascii', 'mixed', 'plain', 'explained', 'example', 'no-tool', 'markdown', 'between'] as const)(
  '仅正常答复才可在收尾上限内完成，场景 %s', situation => {
    const guard = createAgentRuntimeGuard({ maxTurns: 8 })
    const single = '<｜DSML｜ calls>\n<｜DSML｜ invoke name="TaskUpdate">\n</｜DSML｜ invoke>\n</｜DSML｜ calls>'
    const raw = situation === 'double' ? single.replaceAll('｜', '｜｜')
      : situation === 'ascii' ? single.replaceAll('｜', '||').replaceAll(' calls>', ' function_calls>')
      : situation === 'mixed' ? single.replace('｜', '｜｜') : single
    const text = situation === 'plain' ? '已完成。' : situation === 'explained' ? '这是例子。' + raw
      : situation === 'markdown' ? '~~~\n' + raw + '\n~~~' : situation === 'between' ? raw + '\n已交付。\n' + raw : raw
    const assistant = { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text }] } as AssistantMessage
    for (let i = 0; i < 8; i++) guard.recordMessage(assistant)
    const result = guard.getResultOverride([
      { role: 'user', content: situation === 'example' ? '展示 DSML 示例。' : '继续制作。', timestamp: 1 },
      { role: 'toolResult', toolName: situation === 'no-tool' ? 'write' : 'TaskUpdate', toolCallId: 'a',
        content: [{ type: 'text', text: 'ok' }], isError: false, timestamp: 2 },
      assistant,
    ], true)
    if (situation === 'markup' || situation === 'double' || situation === 'ascii') {
      expect(result?.terminalReason).toBe('max_turns')
      expect(result?.errors[0]).toContain('未执行')
    } else expect(result).toBeUndefined()
  },
)

test('不限轮次、短会话、压缩和结构化输出不给收尾提示', () => {
  for (const options of [{}, { maxTurns: 3 }, { maxTurns: 9, compactRequest: true },
    { maxTurns: 9, outputFormat: { type: 'json_schema' as const, schema: { type: 'object' } } }]) {
    const guard = createAgentRuntimeGuard(options)
    for (let i = 0; i < 9; i++) {
      expect(guard.closingNotice()).toBeUndefined()
      guard.recordMessage({ role: 'assistant' } as AssistantMessage)
    }
  }
})
