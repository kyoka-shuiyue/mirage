import { describe, expect, test } from 'bun:test'
import { createStore } from 'jotai'
import {
  agentPendingPromptAtom,
  agentPromptSuggestionsAtom,
  agentSessionDraftHtmlAtom,
  agentSessionDraftsAtom,
  agentSessionMessageQueueAtom,
  agentSessionPendingFilesAtom,
  agentSessionStreamingStateAtomFamily,
  agentStreamErrorsAtom,
  liveMessagesMapAtom,
} from '@/atoms/agent-atoms'
import { quotedSelectionMapAtom } from '@/atoms/preview-atoms'
import { agentTabSuggestionsEnabledAtom } from '@/atoms/ui-preferences'
import { registerPendingDraftSync } from './agent-draft-sync'
import { canSuggestAgentDraft, clearAgentPrediction, receiveAgentPrediction, takeAgentPrediction } from './agent-composer-prediction'

const sessionId = 'left'
const current = agentSessionStreamingStateAtomFamily(sessionId)
const event = { suggestion: '请检查边界情况。', runStartedAt: 10, runGeneration: 2 }

function setup() {
  const store = createStore()
  store.set(current, { running: true, startedAt: 10, runGeneration: 2 })
  return store
}

describe('Agent 按会话接收下一句建议', () => {
  test('本轮结束前不能接受，收到建议不写草稿、不产生新消息、不重新激活流', () => {
    const store = setup()
    const state = store.get(current)
    receiveAgentPrediction(store, sessionId, event)
    expect(store.get(current)).toBe(state)
    const received = store.get(agentPromptSuggestionsAtom).get(sessionId)!
    expect(received.text).toBe(event.suggestion)
    expect(takeAgentPrediction(store, sessionId, received)).toBe(false)
    store.set(current, { ...state, running: false })
    expect(takeAgentPrediction(store, sessionId, received)).toBe(true)
    expect(takeAgentPrediction(store, sessionId, received)).toBe(false)
    receiveAgentPrediction(store, sessionId, event)
    expect(store.get(agentPromptSuggestionsAtom).size).toBe(0)
    expect(store.get(agentSessionDraftsAtom).size).toBe(0)
    expect(store.get(agentSessionMessageQueueAtom).size).toBe(0)
    expect(store.get(liveMessagesMapAtom).size).toBe(0)
    expect(store.get(current)?.running).toBe(false)
  })
  test('忽略重放、过期代际、旧时间戳、停止中和空建议，兼容无代际的当前轮', () => {
    const store = setup()
    for (const input of [
      { ...event, runGeneration: 1 }, { ...event, isReplay: true }, { suggestion: '  ' },
      { suggestion: '旧时间', runStartedAt: 9 },
    ]) receiveAgentPrediction(store, sessionId, input)
    store.set(current, { running: true, stopping: true, startedAt: 10, runGeneration: 2 })
    receiveAgentPrediction(store, sessionId, event)
    expect(store.get(agentPromptSuggestionsAtom).size).toBe(0)
    store.set(current, { running: true, startedAt: 10 })
    receiveAgentPrediction(store, sessionId, { suggestion: ' 按时间匹配 ', runStartedAt: 10 })
    expect(store.get(agentPromptSuggestionsAtom).get(sessionId)?.text).toBe('按时间匹配')
  })
  test('失效的点击不能消费更新的建议，左栏拒绝后右栏仍可正常接受', () => {
    const store = setup()
    const right = { text: '右栏建议' }
    store.set(agentPromptSuggestionsAtom, new Map([[sessionId, { text: '新建议' }], ['right', right]]))
    store.set(current, { running: false })
    expect(clearAgentPrediction(store, sessionId, { text: '旧建议' })).toBe(false)
    expect(takeAgentPrediction(store, sessionId, { text: '旧建议' })).toBe(false)
    expect(clearAgentPrediction(store, sessionId)).toBe(true)
    expect(takeAgentPrediction(store, 'right', right)).toBe(true)
  })
  test('同文不同轮只允许最新依据，错投、延迟点击和旧视图不会带走新证据', () => {
    const store = setup()
    const evidence = { source: 'local', kind: 'columns', line: 3, file: 'day.csv' } as const
    receiveAgentPrediction(store, sessionId, { ...event, evidence, session_id: 'right' })
    expect(store.get(agentPromptSuggestionsAtom).size).toBe(0)
    receiveAgentPrediction(store, sessionId, { ...event, evidence })
    const early = store.get(agentPromptSuggestionsAtom).get(sessionId)!
    store.set(current, { running: true, startedAt: 11, runGeneration: 3 })
    receiveAgentPrediction(store, sessionId, { ...event, evidence: { ...evidence, line: 5 }, runGeneration: 3 })
    store.set(current, { running: false })
    const latest = store.get(agentPromptSuggestionsAtom).get(sessionId)!
    expect(latest.text).toBe(early.text)
    expect(early.evidence?.line).toBe(3)
    expect(latest.evidence?.line).toBe(5)
    expect(takeAgentPrediction(store, sessionId, early)).toBe(false)
    expect(takeAgentPrediction(store, sessionId, latest)).toBe(true)
    expect(store.get(agentPromptSuggestionsAtom).size).toBe(0)
  })
  test('收尾时用户已打字但尚未到同步间隔，只提交目标栏的编辑并放弃建议', () => {
    const store = setup()
    const releaseLeft = registerPendingDraftSync(sessionId, () => {
      store.set(agentSessionDraftsAtom, new Map([[sessionId, '刚打的字']]))
    })
    const releaseRight = registerPendingDraftSync('right', () => { throw new Error('不应读取其他栏的草稿') })
    try {
      receiveAgentPrediction(store, sessionId, event)
      expect(store.get(agentSessionDraftsAtom).get(sessionId)).toBe('刚打的字')
      expect(store.get(agentPromptSuggestionsAtom).size).toBe(0)
    } finally {
      releaseLeft()
      releaseRight()
    }
  })
  test('建议出现后用户新写的草稿、网页批注、引用、附件和队列优先，开关即时生效', () => {
    const blockers: Array<(store: ReturnType<typeof createStore>) => void> = [
      store => store.set(agentSessionDraftsAtom, new Map([[sessionId, '网页反馈：标题改短']])),
      store => store.set(agentSessionDraftHtmlAtom, new Map([[sessionId, '<p><span data-type="mention"></span></p>']])),
      store => store.set(agentPendingPromptAtom, { sessionId, message: '来自待办事项' }),
      store => store.set(agentSessionPendingFilesAtom, new Map([[sessionId,
        [{ id: 'file', filename: 'sample.txt', mediaType: 'text/plain', size: 14 }]]])),
      store => store.set(quotedSelectionMapAtom, new Map([[sessionId, { text: '引用', filePath: 'note.txt', capturedAt: 1 }]])),
      store => store.set(agentSessionMessageQueueAtom, new Map([[sessionId, [{ id: 'pending', text: '下一步', createdAt: 1 }]]])),
      store => store.set(agentStreamErrorsAtom, new Map([[sessionId, '运行失败']])),
      store => store.set(agentTabSuggestionsEnabledAtom, false),
    ]
    for (const block of blockers) {
      const store = setup()
      receiveAgentPrediction(store, sessionId, event)
      store.set(current, { running: false })
      block(store)
      expect(canSuggestAgentDraft(store.get, sessionId)).toBe(false)
      expect(takeAgentPrediction(store, sessionId, store.get(agentPromptSuggestionsAtom).get(sessionId)!)).toBe(false)
      clearAgentPrediction(store, sessionId)
      store.set(current, { running: true, startedAt: 10, runGeneration: 2 })
      receiveAgentPrediction(store, sessionId, event)
      expect(store.get(agentPromptSuggestionsAtom).size).toBe(0)
    }
  })
})
