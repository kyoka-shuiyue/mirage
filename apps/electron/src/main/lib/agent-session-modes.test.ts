import { describe, expect, test } from 'bun:test'
import type { AgentSessionMeta, AgentThinkingSelection } from '@proma/shared'
import { approvedChatMode, resolveRunModes, thinkingSelectionPatch } from './agent-session-modes'
import { resolvePiThinkingLevel } from './agent-thinking-level'

const session: AgentSessionMeta = {
  id: 'root', title: '组合模式', createdAt: 1, updatedAt: 1, chatMode: 'fusion', reasoningLevel: 'low',
}

describe('会话档位与委派模式', () => {
  test('已有普通档，依次选择持久、Ultra、普通时，开关互斥且保留原档', () => {
    const persistent = { ...session, ...thinkingSelectionPatch(session, { mode: 'persistent' }) }
    expect(persistent).toMatchObject({ persistentMode: true, ultraMode: false, reasoningLevel: 'low' })
    expect(resolveRunModes(persistent, {})).toMatchObject({ chatMode: 'fusion', persistentMode: true, ultraMode: true })
    expect(resolvePiThinkingLevel({}, persistent, 'custom', 'gpt-6.3-astra')).toBe('max')
    expect(resolvePiThinkingLevel({}, persistent, 'custom', 'gpt-5.5')).toBe('xhigh')
    const ultra = { ...persistent, ...thinkingSelectionPatch(persistent, { mode: 'ultra' }) }
    expect(ultra).toMatchObject({ persistentMode: false, ultraMode: true, reasoningLevel: 'low' })
    const ordinary = { ...ultra, ...thinkingSelectionPatch(ultra, { mode: 'standard' }) }
    expect(resolvePiThinkingLevel({}, ordinary, 'custom', 'gpt-6.3-astra')).toBe('low')
    expect(thinkingSelectionPatch(persistent, { mode: 'standard', level: 'high' }))
      .toEqual({ ultraMode: false, persistentMode: false, reasoningLevel: 'high' })
  })

  test('错误的 IPC 载荷不能覆盖普通档或静默关闭增强开关', () => {
    for (const invalid of [null, { mode: 'Ultra' }, { mode: 'standard', level: 'persistent' }, { mode: 'ultra', level: 'off' }]) {
      expect(() => thinkingSelectionPatch(session, invalid as AgentThinkingSelection)).toThrow()
    }
  })

  test('恢复旧版计划或处理已入队输入时采用当前桌面会话的权限', () => {
    const legacy = { ...session, chatMode: undefined, permissionMode: 'plan' as const }
    expect(resolveRunModes(legacy, { permissionModeOverride: 'bypassPermissions' }))
      .toMatchObject({ chatMode: 'plan', permissionMode: 'plan' })
    expect(resolveRunModes(session, { triggeredBy: 'user', permissionModeOverride: 'plan' }))
      .toMatchObject({ chatMode: 'fusion', permissionMode: 'bypassPermissions' })
    expect(approvedChatMode('plan', 'bypassPermissions')).toBe('build')
    expect(approvedChatMode('fusion', 'bypassPermissions')).toBe('fusion')
    expect(approvedChatMode('goal', 'bypassPermissions')).toBe('goal')
    expect(approvedChatMode('fusion', 'plan')).toBe('plan')
  })

  test('外部桥接和自动任务保留显式约束，不能启动持久续做', () => {
    for (const triggeredBy of ['automation', 'external'] as const) {
      expect(resolveRunModes({ ...session, persistentMode: true }, { triggeredBy, permissionModeOverride: 'plan' }))
        .toMatchObject({ permissionMode: 'plan', persistentMode: false, ultraMode: false, interactive: false })
    }
  })

  test('只剩一个委派标记的历史子会话不能切入增强档，原计划权限仍生效', () => {
    for (const mark of [{ parentSessionId: 'parent' }, { sourceDelegationId: 'child' }, { delegationDepth: 1 }]) {
      const child = { ...session, ...mark, persistentMode: true, ultraMode: true, permissionMode: 'plan' as const }
      for (const mode of ['ultra', 'persistent'] as const) {
        expect(() => thinkingSelectionPatch(child, { mode })).toThrow('子会话')
      }
      expect(resolveRunModes(child, { triggeredBy: 'user' }))
        .toMatchObject({ chatMode: 'plan', permissionMode: 'plan', persistentMode: false, ultraMode: false, child: true })
      expect(resolveRunModes(child, { triggeredBy: 'delegation', permissionModeOverride: 'bypassPermissions' }).permissionMode).toBe('plan')
    }
    expect(resolveRunModes(session, { triggeredBy: 'delegation', permissionModeOverride: 'plan' }))
      .toMatchObject({ chatMode: 'build', permissionMode: 'plan', child: true })
  })
})
