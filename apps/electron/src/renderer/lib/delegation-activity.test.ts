import { describe, expect, test } from 'bun:test'
import type { AgentDelegationRun, AgentSessionMeta, PromaEvent } from '@proma/shared'
import {
  delegationBrief, delegationCallIds, delegationDuration, delegationSteps, delegationTimeline,
  delegationSummary, hiddenDelegationRequests, type DelegationWait,
  settleDelegatedSession, shortElapsed,
} from './delegation-activity'

function run(fields: Partial<AgentDelegationRun> = {}): AgentDelegationRun {
  return { startedAt: 1500, status: 'running', toolUseId: 'tool', userMessageUuid: 'turn', ...fields }
}

function child(fields: Partial<AgentSessionMeta> = {}): AgentSessionMeta {
  return {
    id: 'east', parentSessionId: 'main', title: '协作：东站', createdAt: 900, updatedAt: 4500,
    sourceDelegationId: 'station', delegationStatus: 'running', delegationUserMessageUuid: 'turn',
    delegationGoal: '核对东站记录。', delegationRuns: [run()], ...fields,
  }
}

const notice: Extract<PromaEvent, { type: 'delegation_settled' }> = {
  type: 'delegation_settled', delegationId: 'station', childSessionId: 'east', updatedAt: 3500,
  run: run({ status: 'completed', completedAt: 3300 }),
}

describe('父窗口只响应自己这一轮的协作结果', () => {
  test('结果到达后立即停止计时，保留后续手工改名时间和其他会话，重放没有副作用', () => {
    const previous = run({ toolUseId: 'initial', userMessageUuid: 'before', status: 'completed', completedAt: 1499, startedAt: 1230 })
    const list = [child({ delegationRuns: [previous, run()] }), child({ id: 'west' })]
    const settled = settleDelegatedSession(list, 'main', notice)
    expect(settled).not.toBe(list)
    expect(settled[0]).toMatchObject({ updatedAt: 4500, delegationStatus: 'completed', delegationRuns: [previous, notice.run] })
    expect(list[0]!.delegationRuns![1]!.status).toBe('running')
    expect(settled[1]).toBe(list[1]!)
    expect(settleDelegatedSession(settled, 'main', notice)).toBe(settled)
    expect(delegationDuration(settled[0]!.delegationRuns![1]!, 99_000)).toBe(1800)
  })
  test('兄弟会话、另一个父会话、同名委派、换过请求或消息都不能替当前项收尾', () => {
    const list = [child()]
    for (const event of [
      { ...notice, delegationId: 'other' }, { ...notice, childSessionId: 'west' },
    ]) expect(settleDelegatedSession(list, 'main', event)).toBe(list)
    expect(settleDelegatedSession(list, 'other', notice)).toBe(list)
    expect(settleDelegatedSession(list, 'main', { ...notice, run: run() })).toBe(list)
    for (const delta of [{ toolUseId: 'old' }, { userMessageUuid: 'old' }, { startedAt: 1400 }]) {
      expect(settleDelegatedSession(list, 'main', { ...notice, run: { ...notice.run, ...delta } })).toBe(list)
    }
    const next = [child({ delegationUserMessageUuid: 'next' })]
    expect(settleDelegatedSession(next, 'main', notice)).toBe(next)
    const legacy = [child({ delegationRuns: undefined })]
    expect(settleDelegatedSession(legacy, 'main', notice)).toBe(legacy)
  })
  test('失败、取消、中断都如实显示，不能变成已返回', () => {
    for (const status of ['failed', 'cancelled', 'interrupted'] as const) {
      const result = settleDelegatedSession([child()], 'main', { ...notice, run: run({ status }) })
      expect(result[0]!.delegationStatus).toBe(status)
      expect(result[0]!.delegationRuns![0]!.status).toBe(status)
    }
  })
})

describe('各轮按真实委派工具和父会话归属', () => {
  test('批量、单次和续跑均识别，工具输出和正文中的同名文字忽略', () => {
    const envelope = { type: 'tool_use', id: 'a', name: 'mcp__collaboration__delegate_agents' }
    expect(delegationCallIds([envelope, { ...envelope, id: 'b', name: 'mcp__collaboration__delegate_agent' },
      { ...envelope, id: 'c', name: 'mcp__collaboration__continue_delegation' },
      { ...envelope, type: 'tool_result' }, { ...envelope, type: 'text' }, { ...envelope, id: '' },
      { ...envelope, name: 'delegate_agents' }, { ...envelope, name: 'mcp__collaboration__wait_for_delegations' },
    ])).toEqual(['a', 'b', 'c'])
  })
  test('同名和相邻轮次互不干扰，首派和续跑各有独立用时', () => {
    const follow = run({ toolUseId: 'next', startedAt: 6400, userMessageUuid: 'second', followUp: true })
    const list = [
      child({ parentSessionId: 'other' }), child({ archived: true }), child({ sourceDelegationId: undefined }),
      child({ delegationRuns: undefined }), child({ delegationUserMessageUuid: 'superseded' }),
      child({ delegationRuns: [run({ startedAt: -1 })] }), child({ id: 'main' }),
      child({ delegationRuns: [notice.run, follow], delegationUserMessageUuid: 'second' }),
    ]
    expect(delegationSteps(list, 'main', ['tool', 'tool'])).toEqual([
      { childId: 'east', title: '东站', followUp: false, run: notice.run },
    ])
    expect(delegationSteps(list, 'main', ['next'])).toEqual([{ childId: 'east', title: '东站', followUp: true, run: follow }])
    expect(delegationSteps([child({ delegationRuns: [follow], delegationUserMessageUuid: 'second' })], 'main', ['next'])[0]!.followUp).toBe(true)
    expect(delegationSteps(list, 'main', [])).toEqual([])
    expect(delegationSteps(list, '', ['tool'])).toEqual([])
    expect(delegationSteps(list, 'main', ['unknown'])).toEqual([])
  })
  test('给定六项中一项取消，折叠后也能分清仍在执行和已经终止', () => {
    const step = (status: AgentDelegationRun['status']) => ({ childId: 'day', title: '日结', followUp: false, run: run({ status }) })
    const ok = Array.from({ length: 5 }, () => step('completed'))
    expect(delegationSummary(ok)).toBe('已返回 5 / 5')
    expect(delegationSummary([...ok, step('running')])).toBe('已返回 5 / 6')
    expect(delegationSummary([...ok, step('cancelled')])).toBe('已返回 5 / 6 · 1 项已取消')
    expect(delegationSummary([step('failed'), step('interrupted'), step('cancelled'), ...ok]))
      .toBe('已返回 5 / 8 · 1 项失败 · 1 项已中断 · 1 项已取消')
  })

  test('折叠的问答、授权和计划只链接仍在运行的轮次，保留原顺序', () => {
    const step = { childId: 'day', title: '日结', followUp: false }
    const list = [
      { ...step, run: notice.run },
      { ...step, followUp: true, run: run({ userMessageUuid: 'next' }) },
      { ...step, childId: 'site', run: run() },
      { ...step, childId: 'empty', run: run() },
      { ...step, childId: 'accept', run: run() },
    ]
    const labels: Record<string, DelegationWait> = { day: '等答复', site: '等授权', accept: '等确认' }
    expect(hiddenDelegationRequests(list, id => labels[id])).toEqual([
      { childId: 'day', title: '日结', reason: '等答复' },
      { childId: 'site', title: '日结', reason: '等授权' },
      { childId: 'accept', title: '日结', reason: '等确认' },
    ])
    expect(hiddenDelegationRequests(list, () => undefined)).toEqual([])
  })

  test('缺失终点、电脑校时和重启都不拿最近浏览时间拼出耗时', () => {
    expect(delegationDuration(run(), 1250)).toBeUndefined()
    expect(delegationDuration(run({ status: 'interrupted' }), 9000)).toBeUndefined()
    expect(delegationDuration(run({ status: 'failed', completedAt: 1100 }), 9000)).toBeUndefined()
    expect(delegationDuration(run({ status: 'failed', completedAt: 1600 }), 9000)).toBe(100)
  })
  test('按同一横轴展示真正重叠的时段，顺次交接不算并行', () => {
    const east = child({ delegationRuns: [notice.run] })
    const west = (startedAt: number): AgentSessionMeta => child({
      id: 'west', delegationUserMessageUuid: 'west-turn', delegationRuns: [run({ userMessageUuid: 'west-turn', startedAt })],
    })
    const measure = (start: number) => delegationTimeline(delegationSteps([west(start), east], 'main', ['tool']), 4500)
    const parallel = measure(1800)
    expect(parallel.overlap).toBe(true)
    expect(parallel.span).toBe(3000)
    expect(parallel.rows.map(row => [row.offset, row.duration])).toEqual([[0, 1800], [300, 2700]])
    expect(measure(3300).overlap).toBe(false)
    expect(measure(3700).span).toBe(3000)
    expect(delegationTimeline([], 4500)).toEqual({ span: 0, rows: [], overlap: false })
  })
  test('同一毫秒启动的行不受最近活跃时间变化影响', () => {
    const east = child()
    const other = child({ id: 'west', delegationUserMessageUuid: 'other', delegationRuns: [run({ userMessageUuid: 'other' })] })
    const order = (list: AgentSessionMeta[]) => delegationSteps(list, 'main', ['tool']).map(step => step.childId)
    expect(order([east, other])).toEqual(order([{ ...other, updatedAt: 7400 }, east]))
  })
  test('分秒和小时边界绝不四舍五入到下一秒', () => {
    expect([0, 980, 1000, 59999, 60000, 3599999, 3723999].map(shortElapsed))
      .toEqual(['<1 秒', '<1 秒', '1 秒', '59 秒', '1:00', '59:59', '1:02:03'])
  })
})

test('初始分工只简化系统的技术头，普通内容、续跑和不相符的会话保留原样', () => {
  const prompt = '你是 Mirage 协作子 Agent。你由父 Agent 会话 main 委派创建，委派 ID 为 station。\n## 子任务\n核对东站记录。\n## 输出要求\n列出结果。'
  expect(delegationBrief(child(), 'turn', prompt)).toBe('核对东站记录。')
  expect(delegationBrief(child({ delegationRuns: undefined }), 'turn', prompt)).toBe('核对东站记录。')
  expect(delegationBrief(child({ delegationRuns: [run({ followUp: true })] }), 'turn', prompt)).toBeUndefined()
  expect(delegationBrief(child(), 'follow', prompt)).toBeUndefined()
  expect(delegationBrief(child({ parentSessionId: undefined }), 'turn', prompt)).toBeUndefined()
  expect(delegationBrief(child(), 'turn', prompt.replace('station', 'other'))).toBeUndefined()
  expect(delegationBrief(child(), 'turn', prompt.split('## 子任务')[0]!)).toBeUndefined()
  expect(delegationBrief(child(), 'turn', '转述：' + prompt)).toBeUndefined()
})
