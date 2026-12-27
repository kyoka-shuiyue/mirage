import { expect, test } from 'bun:test'
import { resolveRunModes } from './agent-session-modes'
import { agentTabPolicy, sameTabReviewer } from './agent-tab-policy'

const desktop = { ...resolveRunModes(undefined, { triggeredBy: 'user' }), persistentMode: true }
const reviewer = { channelId: 'consult', modelId: 'selected' }

test('普通主会话默认只推荐，Persistent 默认加本地接续。两种模式都不默认使用外部咨询', () => {
  expect(agentTabPolicy({ ...desktop, persistentMode: false }, {}, false, true)).toEqual({ suggest: true, auto: false, reviewer: 'local' })
  expect(agentTabPolicy(desktop, {}, false, true)).toEqual({ suggest: true, auto: true, reviewer: 'local' })
  expect(agentTabPolicy(desktop, { persistentAutoTabEnabled: false, agentTabReviewer: 'follow' }, false, true))
    .toEqual({ suggest: true, auto: false, reviewer: 'follow' })
  expect(agentTabPolicy(desktop, { agentTabSuggestionsEnabled: false, agentTabReviewer: reviewer }, false, true))
    .toEqual({ suggest: false, auto: true, reviewer })
})

test('给定自动化、外部消息、子会话、目标或压缩请求，不能自动接续、发桌面草稿或咨询', () => {
  for (const modes of [
    resolveRunModes(undefined, { triggeredBy: 'external' }),
    resolveRunModes(undefined, { automationContext: 'fixture' }),
    resolveRunModes(undefined, { triggeredBy: 'delegation' }),
    { ...desktop, chatMode: 'goal' as const }, { ...desktop, child: true }, desktop,
  ]) {
    expect(agentTabPolicy(modes, { agentTabReviewer: 'follow' }, modes === desktop, true))
      .toEqual({ suggest: false, auto: false, reviewer: 'local' })
  }
})

test('计划模式只能提供手动入口，缺执行者、已设置预算或两种建议都关时，不引入额外执行或费用', () => {
  expect(agentTabPolicy({ ...desktop, permissionMode: 'plan' }, { agentTabReviewer: reviewer }, false, true))
    .toEqual({ suggest: true, auto: false, reviewer: 'local' })
  expect(agentTabPolicy(desktop, { agentTabReviewer: reviewer, agentMaxBudgetUsd: 1 }, false, true).reviewer).toBe('local')
  expect(agentTabPolicy(desktop, {}, false, false).auto).toBe(false)
  expect(agentTabPolicy(desktop, { agentTabReviewer: 'follow', persistentAutoTabEnabled: false, agentTabSuggestionsEnabled: false }, false, true))
    .toEqual({ suggest: false, auto: false, reviewer: 'local' })
  expect(sameTabReviewer(reviewer, { ...reviewer })).toBe(true)
  expect(sameTabReviewer(reviewer, { ...reviewer, channelId: 'other' })).toBe(false)
  expect(sameTabReviewer(reviewer, 'follow')).toBe(false)
})

test('成品分享需单独开启，限当前主会话的非本地复核对象，不能突破预算、计划和自动化边界', () => {
  const optedIn = { agentTabReviewer: reviewer, agentTabShareArtifacts: true }
  expect(agentTabPolicy(desktop, { agentTabReviewer: reviewer }, false, true).shareArtifacts).toBeUndefined()
  expect(agentTabPolicy(desktop, optedIn, false, true).shareArtifacts).toBe(true)
  expect(agentTabPolicy(desktop, { ...optedIn, agentTabReviewer: 'follow' }, false, true).shareArtifacts).toBe(true)
  for (const policy of [
    agentTabPolicy(desktop, { ...optedIn, agentTabReviewer: 'local' }, false, true),
    agentTabPolicy(desktop, { ...optedIn, agentTabReviewer: { ...reviewer, channelId: ' ' } }, false, true),
    agentTabPolicy(desktop, { ...optedIn, agentMaxBudgetUsd: 0.01 }, false, true),
    agentTabPolicy(desktop, { ...optedIn, agentTabSuggestionsEnabled: false, persistentAutoTabEnabled: false }, false, true),
    agentTabPolicy(desktop, optedIn, true, true),
    agentTabPolicy({ ...desktop, permissionMode: 'plan' }, optedIn, false, true),
    agentTabPolicy({ ...desktop, child: true }, optedIn, false, true),
    agentTabPolicy({ ...desktop, interactive: false }, optedIn, false, true),
    agentTabPolicy({ ...desktop, chatMode: 'goal' }, optedIn, false, true),
  ]) {
    expect(policy.reviewer).toBe('local')
    expect(policy.shareArtifacts).toBeUndefined()
  }
})
