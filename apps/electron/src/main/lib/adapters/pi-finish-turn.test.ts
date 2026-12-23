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
