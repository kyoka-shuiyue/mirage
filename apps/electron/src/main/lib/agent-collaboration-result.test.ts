import { describe, expect, test } from 'bun:test'
import type { SDKMessage } from '@proma/shared'
import { resolveDelegationOutcome, resolvePersistedDelegationOutcome } from './agent-collaboration-result'
import { buildDelegationPrompt, resolveDelegationPermissionMode } from './agent-collaboration-utils'

const input: SDKMessage = { type: 'user', uuid: 'new', message: { content: [{ type: 'text', text: '返工' }] }, parent_tool_use_id: null }
const reply: SDKMessage = { type: 'assistant', parent_tool_use_id: null, message: {
  content: [{ type: 'thinking', thinking: '不公开' }, { type: 'text', text: '<think>内部推理</think>返工结果' }],
} }
const prior: SDKMessage[] = [
  { ...input, uuid: 'old' },
  { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: '初稿' }] } },
]
const progress: SDKMessage = { type: 'assistant', parent_tool_use_id: null, message: {
  content: [{ type: 'text', text: '检查中' }, { type: 'tool_use', id: 'read', name: 'Read', input: {} }],
} }
const toolResult: SDKMessage = { type: 'user', parent_tool_use_id: null,
  message: { content: [{ type: 'tool_result', tool_use_id: 'read', content: '工具结果' }] } }

test('委派按角色区分执行、核查与调查，用户指定输出格式时优先遵守', () => {
  const common = { parentSessionId: 'parent', delegationId: 'id', task: '先保留现有导出行为' }
  expect(buildDelegationPrompt({ ...common, role: 'review' })).toContain('未复现')
  expect(buildDelegationPrompt({ ...common, role: 'implement' })).toContain('交付位置')
  expect(buildDelegationPrompt({ ...common, role: 'research' })).toContain('原始材料')
  const prompt = buildDelegationPrompt({ ...common, role: 'implement', expectedOutput: '  仅返回文件名  ' })
  expect(prompt).toContain(common.task)
  expect(prompt.endsWith('仅返回文件名')).toBe(true)
  expect(prompt).not.toContain('交付位置')
  const reviewer = buildDelegationPrompt({ ...common, role: 'review', independentCheck: true, expectedOutput: '只列有证据的缺陷' })
  expect(reviewer).toContain('先从原始要求独立')
  expect(reviewer.endsWith('只列有证据的缺陷')).toBe(true)
  expect(buildDelegationPrompt({ ...common, role: 'implement', independentCheck: true })).toContain('与其他模块有交接')
  expect(buildDelegationPrompt({ ...common, role: 'review' })).not.toContain('先从原始要求独立')
})

describe('首派和返工的终态', () => {
  test('有历史、工具、思考和合成消息时，只取委派对应轮次的最终公开答复', () => {
    const history: SDKMessage[] = [...prior, input, progress, toolResult, { ...input, isSynthetic: true }, reply,
      { ...progress, isReplay: true }, { ...progress, _partial: true }, { ...progress, parent_tool_use_id: 'nested' }]
    expect(resolveDelegationOutcome(history, { resultSubtype: 'success' }, 'new')).toEqual({ status: 'completed', resultSummary: '返工结果' })
    expect(resolveDelegationOutcome(history).status).toBe('failed')
    expect(resolveDelegationOutcome([...history, { ...input, uuid: 'newer' }, ...prior], undefined, 'new'))
      .toEqual({ status: 'completed', resultSummary: '返工结果' })
  })

  test('旧委派只兼容唯一可核验的首派，后续无标识的轮次和归属不符均不回传', () => {
    const session = { id: 'child', parentSessionId: 'parent', sourceDelegationId: 'delegation', title: '任务', createdAt: 0, updatedAt: 0 }
    const prompt = buildDelegationPrompt({ parentSessionId: 'parent', delegationId: 'delegation', role: 'implement', task: '执行' })
    const legacy: SDKMessage[] = [
      { ...input, message: { content: [{ type: 'text', text: prompt }] } }, progress, toolResult, reply,
    ]
    expect(resolvePersistedDelegationOutcome(legacy, session)).toEqual({ status: 'completed', resultSummary: '返工结果' })
    expect(resolvePersistedDelegationOutcome([...legacy, ...prior], session).status).toBe('failed')
    expect(resolvePersistedDelegationOutcome(legacy, { ...session, parentSessionId: 'other' }).status).toBe('failed')
    expect(resolvePersistedDelegationOutcome(legacy, { ...session, sourceDelegationId: 'other' }).status).toBe('failed')
    expect(resolvePersistedDelegationOutcome(prior, session).status).toBe('failed')
    expect(resolvePersistedDelegationOutcome(legacy, { ...session, delegationUserMessageUuid: 'rolled-back' }).status).toBe('failed')
  })

  test('起点缺失、仅有过程、工具后没有回复、错误帧和空输出都不能借用旧轮答案', () => {
    for (const messages of [[], prior, [...prior, input], [input, progress], [input, reply, toolResult], [input, { ...reply, _partial: true }],
      [input, { ...reply, error: { message: '发生错误' } }], [input, reply, { type: 'result', subtype: 'error', errors: ['执行失败'] }],
    ] as SDKMessage[][]) {
      expect(resolveDelegationOutcome(messages, undefined, 'new').status).toBe('failed')
    }
  })

  test('手动停止优先，其余错误透传，即使带有文本也不能当作成功', () => {
    expect(resolveDelegationOutcome([input, reply], { stoppedByUser: true, resultSubtype: 'error' })).toEqual({ status: 'cancelled' })
    expect(resolveDelegationOutcome([input, reply], { resultSubtype: 'error_max_turns' }).status).toBe('failed')
    expect(resolveDelegationOutcome([input, reply], { resultSubtype: 'success', resultErrors: [' ', '终态错误'] }))
      .toEqual({ status: 'failed', error: '终态错误' })
  })

  test('兼容旧扁平消息并排除 status 错误', () => {
    const history = [{ id: 'a', role: 'user', content: '任务', createdAt: 1 },
      { id: 'b', role: 'assistant', content: '回复', createdAt: 2 }] as const
    expect(resolveDelegationOutcome(history, {}, 'a')).toEqual({ status: 'completed', resultSummary: '回复' })
    expect(resolveDelegationOutcome([...history, { id: 'c', role: 'status', content: '失败', createdAt: 3 }]).status).toBe('failed')
  })

  test('计划权限只可收紧', () => {
    expect(resolveDelegationPermissionMode('plan', 'bypassPermissions')).toBe('plan')
    expect(resolveDelegationPermissionMode('bypassPermissions', 'plan')).toBe('plan')
    expect(resolveDelegationPermissionMode(undefined, 'plan')).toBe('plan')
    expect(resolveDelegationPermissionMode('bypassPermissions', undefined)).toBe('bypassPermissions')
  })
})
