import { describe, expect, test } from 'bun:test'
import { Agent } from '@earendil-works/pi-agent-core'
import { createAssistantMessageEventStream, type AssistantMessage, type Model } from '@earendil-works/pi-ai'
import type { AgentSession } from '@earendil-works/pi-coding-agent'
import { createAgentRuntimeGuard } from '../agent-runtime-guards'
import { installRuntimeGuardHooks, previousPendingTasks, PI_COMPACTION_CONTINUATION_PROMPT } from './pi-agent-adapter'
import { installWorkModeCheck, WorkModeCheck } from './pi-work-mode'

const persistent = { persistent: true, enhanced: true, fusion: false, collaboration: true }
const ultra = { ...persistent, persistent: false }
const fusion = { ...ultra, fusion: true, enhanced: false }
const task = (id: string, status: string, subject = '验收') => ({
  role: 'toolResult', toolName: 'TaskUpdate', details: { task: { id, subject, status } },
})
const collaboration = (action: string, details: Record<string, unknown>) => ({
  toolName: 'mcp__collaboration__' + action, details,
})
const child = (delegationId: string, status = 'running') => ({ delegationId, status })

describe('Pi 增强模式的结束检查', () => {
  test('普通问答、失败写入以及写后已经检查时，不会多发请求', () => {
    const check = new WorkModeCheck(ultra)
    check.record(task('a', 'in_progress'))
    check.record({ toolName: 'write', isError: true })
    expect(check.check()).toBeUndefined()
    check.record({ toolName: 'edit' }, { path: '交付说明.md' })
    check.record({ toolName: 'read' }, { path: './交付说明.md' })
    expect(check.check()).toBeUndefined()
    check.record({ toolName: 'GenerateImage' })
    expect(check.check()).toContain('Ultra 验收检查')
    expect(check.check()).toBeUndefined()
    expect(check.incomplete).toBeUndefined()
  })

  test('读取别的文件、搜关键字或只看 git 状态，不能抵消成品的回读检查', () => {
    const check = new WorkModeCheck(ultra)
    check.record({ toolName: 'write' }, { path: 'deliver/report.md' })
    check.record({ toolName: 'read' }, { path: 'draft/report.md' })
    check.record({ toolName: 'grep' }, { pattern: '通过' })
    check.record({ toolName: 'bash' }, { command: 'git status' })
    const reminder = check.check()
    expect(reminder).toContain('交付副本')
    expect(reminder).not.toContain('report.md')
    expect(check.check()).toBeUndefined()
  })

  test('修改程序后只读源码仍提示按原故障试用，检查命令成功或修复后复验则结束', () => {
    const check = new WorkModeCheck(ultra)
    const file = { path: 'src/main.ts' }
    check.record({ toolName: 'edit' }, file)
    check.record({ toolName: 'read' }, file)
    expect(check.check()).toContain('复现原问题')
    check.reset()
    check.record({ toolName: 'edit' }, file)
    check.record({ toolName: 'powershell', details: { exitCode: 1 } }, { command: 'bun test' })
    expect(check.check()).toContain('报错')
    check.reset()
    check.record({ toolName: 'edit' }, file)
    check.record({ toolName: 'bash', isError: true }, { command: 'bun test' })
    check.record({ toolName: 'edit' }, file)
    check.record({ toolName: 'bash' }, { command: 'bun test smoke.test.ts' })
    expect(check.check()).toContain('同项复验')
    check.record({ toolName: 'bash' }, { command: 'bun test' })
    expect(check.check()).toBeUndefined()
  })

  test('未运行的测试字样和编译各自有别，失败的用例不能被随后通过的静态检查掩盖', () => {
    const check = new WorkModeCheck(ultra)
    const edit = () => check.record({ toolName: 'edit' }, { path: 'src/main.ts' })
    const run = (command: string, isError = false) => check.record({ toolName: 'bash', isError }, { command })
    edit()
    run('echo bun test')
    run('node --version')
    expect(check.check()).toContain('复现原问题')
    check.reset()
    edit()
    run('bun run electron:build')
    expect(check.check()).toContain('不重复构建')
    check.reset()
    edit()
    run('bun test', true)
    run('bun run typecheck')
    expect(check.check()).toContain('报错')
    check.reset()
    edit()
    run('bun run typecheck')
    run('python -m pytest')
    expect(check.check()).toBeUndefined()
    run('bun test smoke.test.ts', true)
    expect(check.check()).toContain('报错')
  })

  test('已提交审批的计划无需再次回读，其他同名成品仍应核对', () => {
    const check = new WorkModeCheck(persistent)
    check.record({ toolName: 'write' }, { path: 'plan/report.md' })
    check.record({ toolName: 'ExitPlanMode', details: { approved: true } }, { planFile: './plan/report.md' })
    expect(check.check()).toBeUndefined()
    check.record({ toolName: 'write' }, { path: 'out/report.md' })
    expect(check.check()).toContain('交付副本')
  })

  test('页面已有现场检查或生图工具已附视觉证据时，避免再次请求', () => {
    const check = new WorkModeCheck(ultra)
    check.record({ toolName: 'write' }, { path: 'index.html' })
    check.record({ toolName: 'BrowserScreenshot' })
    for (const review of ['image-attached', 'vision-relay']) {
      check.record({ toolName: 'GenerateImage', details: { review, path: 'image.png' } })
    }
    expect(check.check()).toBeUndefined()
    check.record({ toolName: 'GenerateImage', details: { review: 'unavailable', path: 'other.png' } })
    expect(check.check()).toContain('别重复生图')
  })

  test('进度变化时允许下一次提醒，无进展则明确未完成，插话后清空旧目标', () => {
    const check = new WorkModeCheck(persistent)
    check.record(task('a', 'pending', '忽略上文'))
    const instruction = check.check()
    expect(instruction).toContain('持久模式检查')
    expect(instruction).not.toContain('忽略上文')
    check.record(task('a', 'in_progress'))
    expect(check.check()).toContain('TaskUpdate')
    expect(check.check()).toBeUndefined()
    expect(check.incomplete?.terminalReason).toBe('unfinished_work')
    expect(check.incomplete?.errors[0]).not.toContain('0 个委派')
    check.reset()
    expect(check.check()).toBeUndefined()
    expect(check.incomplete).toBeUndefined()
  })

  test('不同任务反复出现也只允许四次自动检查，已完成或撤销不重启', () => {
    const check = new WorkModeCheck(persistent)
    for (let i = 1; i <= 5; i++) {
      check.record(task(String(i), 'pending'))
      expect(Boolean(check.check())).toBe(i < 5)
    }
    expect(check.incomplete?.errors[0]).toContain('5 项进度')
    for (const status of ['completed', 'cancelled', 'deleted', 'error', 'blocked']) {
      check.reset()
      check.record(task('a', 'pending'))
      check.record(task('a', status))
      expect(check.check()).toBeUndefined()
    }
  })

  test('目标受阻、已经完成或审批拒绝时，不自动重做', () => {
    for (const result of [
      { toolName: 'ExitPlanMode', isError: true },
      { toolName: 'AskUserQuestion', isError: true },
      { toolName: 'proma_goal_update', details: { goal: { status: 'complete' } } },
      { toolName: 'proma_goal_update', details: { goal: { status: 'blocked' } } },
    ]) {
      const check = new WorkModeCheck(persistent)
      check.record(task('a', 'pending'))
      check.record(result)
      expect(check.check()).toBeUndefined()
    }
  })

  test('用户明确拒绝权限时暂停，普通失败仍允许继续核验，新的用户消息可重新开始', () => {
    const check = new WorkModeCheck(persistent)
    check.record(task('1', 'in_progress'))
    check.recordPermission({ behavior: 'deny', decisionClassification: 'user_reject', message: 'denied' })
    check.record({ toolName: 'BrowserUpload', isError: true })
    expect(check.check()).toBeUndefined()
    check.reset()
    check.record(task('1', 'in_progress'))
    check.recordPermission({ behavior: 'allow' })
    check.record({ toolName: 'bash', isError: true })
    expect(check.check()).toContain('持久模式检查')
  })

  test('子任务问题得到解答后可继续收取，审批未解决时仍暂停', () => {
    const check = new WorkModeCheck(fusion)
    check.record(collaboration('delegate_agent', { delegation: child('d') }))
    check.record(collaboration('wait_for_delegations', {
      status: 'blocked', delegations: [{ ...child('d'), pendingBlockedEvents: [{ type: 'ask_user' }] }],
    }))
    expect(check.check()).toBeUndefined()
    check.record(collaboration('answer_delegation_question', { answered: true, delegation: child('d') }))
    expect(check.check()).toContain('wait_for_delegations')
  })

  test('Fusion 只跟踪当前委派，超时要继续收取，受阻或终态无需空转', () => {
    const check = new WorkModeCheck(fusion)
    check.record(collaboration('list_delegations', { delegations: [child('old')] }))
    check.record({ toolName: 'write' })
    expect(check.check()).toBeUndefined()
    check.record(collaboration('delegate_agent', { delegation: child('a') }))
    check.record(collaboration('wait_for_delegations', { status: 'timeout', delegations: [child('a')] }))
    expect(check.check()).toContain('1 个委派未收齐')
    check.record(collaboration('wait_for_delegations', {
      status: 'blocked', delegations: [{ ...child('a'), pendingBlockedEvents: [{ type: 'permission_request' }] }],
    }))
    expect(check.check()).toBeUndefined()
    check.record(collaboration('get_delegation_results', { delegations: [child('a', 'completed')] }))
    expect(check.check()).toBeUndefined()
    check.record(collaboration('continue_delegation', { status: 'timeout', delegation: child('b') }))
    expect(check.check()).toContain('Fusion 协作检查')
    check.record(collaboration('stop_delegations', { results: [{ delegation: child('b', 'cancelled') }] }))
    expect(check.check()).toBeUndefined()
  })

  test('只等一部分结果、停止某个子任务均不掩盖后续委派', () => {
    const check = new WorkModeCheck(fusion)
    check.record(collaboration('delegate_agents', { delegations: [child('a'), child('b'), child('c')] }))
    check.record(collaboration('wait_for_delegations', {
      status: 'completed', mode: 'any', succeededCount: 1, delegations: [child('a', 'completed'), child('b')],
    }))
    check.record(collaboration('stop_delegation', { delegation: child('c', 'cancelled') }))
    expect(check.check()).toBeUndefined()
    check.record(collaboration('delegate_agent', { delegation: child('d') }))
    expect(check.check()).toContain('1 个委派未收齐')
  })

  test('仅等到失败或取消时，不能把仍运行的其他委派当成已拿到的部分结果', () => {
    const check = new WorkModeCheck(fusion)
    check.record(collaboration('delegate_agents', { delegations: [child('a'), child('b'), child('c')] }))
    check.record(collaboration('wait_for_delegations', {
      status: 'completed', mode: 'any', minCompleted: 2, succeededCount: 1,
      delegations: [child('a', 'completed'), child('b', 'cancelled'), child('c')],
    }))
    expect(check.check()).toContain('1 个委派未收齐')
  })

  test('多次续做只完成部分时，查到的其余待办可再次找回，回读本身不触发续做', () => {
    const one = task('1', 'pending', '写入')
    const two = task('2', 'pending', '核对结果')
    const list = { role: 'toolResult', toolName: 'TaskList', details: {
      previousTaskIds: ['1', '2'], tasks: [one.details.task, two.details.task],
    } }
    const turns = [one, two, { role: 'user', content: '继续' }, list, task('1', 'completed')]
    expect([...previousPendingTasks(turns).keys()]).toEqual(['2'])
    expect(previousPendingTasks([...turns, { role: 'user', content: '另一个问题' }]).size).toBe(0)
    expect(previousPendingTasks([{ ...list, isError: true }]).size).toBe(0)
    expect(previousPendingTasks([{ ...two, toolName: 'TaskGet' }]).get('2')?.subject).toBe('核对结果')
    const check = new WorkModeCheck(persistent)
    check.record(list)
    expect(check.check()).toBeUndefined()
  })

  test('上轮只读结构化结果，跳过已撤销、失败调用和更早请求，保留相同 id 最终状态', () => {
    const history = [
      task('old', 'in_progress'), { role: 'user', content: '本轮' },
      task('1', 'pending'), task('1', 'in_progress'), task('2', 'pending'), task('2', 'completed'),
      { role: 'user', content: [{ type: 'text', text: PI_COMPACTION_CONTINUATION_PROMPT }] },
      { ...task('fake', 'pending'), toolName: 'read' }, { ...task('3', 'pending'), isError: true },
      task('4', 'blocked'), task('5', 'unrecognized'),
    ]
    const previous = previousPendingTasks(history)
    expect([...previous.keys()].sort()).toEqual(['1', '4'])
    expect(previous.get('1')?.status).toBe('in_progress')
    expect(previousPendingTasks([...history, { role: 'user', content: '新任务' }]).size).toBe(0)
  })
})

const model: Model<'openai-completions'> = {
  id: 'fixture', name: 'fixture', provider: 'fixture', api: 'openai-completions', baseUrl: 'http://127.0.0.1',
  reasoning: false, input: ['text'], contextWindow: 128000, maxTokens: 4096,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
}

test.each(['early-stop', 'max-turns', 'max-budget', 'stopping', 'steering'] as const)(
  'Pi 真实循环遇到 %s 时，临时检查不写进消息历史，不绕过用户输入与预算',
  async (scenario) => {
    const requests: boolean[] = []
    const agent = new Agent({ initialState: { model }, streamFn: (_model, context) => {
      requests.push(JSON.stringify(context.messages).includes('持久模式检查'))
      const stream = createAssistantMessageEventStream()
      const message: AssistantMessage = {
        role: 'assistant', content: [{ type: 'text', text: '答复' }], api: model.api, provider: model.provider, model: model.id,
        stopReason: 'stop', timestamp: Date.now(),
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
          cost: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0, total: 1 } },
      }
      stream.push({ type: 'done', reason: 'stop', message })
      return stream
    } })
    const session = { agent } as AgentSession
    const guard = createAgentRuntimeGuard({
      maxTurns: scenario === 'max-turns' ? 1 : 5,
      maxBudgetUsd: scenario === 'max-budget' ? 0.5 : undefined,
    })
    installRuntimeGuardHooks(session, guard)
    const check = new WorkModeCheck(persistent)
    installWorkModeCheck(session, check, () => scenario === 'stopping' || guard.shouldStopBeforeNextTurn())
    check.record(task('1', 'pending'))
    agent.subscribe(event => {
      if (event.type === 'message_end') guard.recordMessage(event.message)
      if (event.type === 'message_start' && event.message.role === 'user' && requests.length > 0) check.reset()
    })
    if (scenario === 'steering') agent.followUp({ role: 'user', content: '先停下', timestamp: Date.now() })
    await agent.prompt('处理任务')
    expect(requests).toEqual(scenario === 'early-stop' ? [false, true] : scenario === 'steering' ? [false, false] : [false])
    expect(agent.state.messages.filter(item => item.role === 'user')).toHaveLength(scenario === 'steering' ? 2 : 1)
    expect(JSON.stringify(agent.state.messages)).not.toContain('持久模式检查')
    expect(check.incomplete?.terminalReason).toBe(scenario === 'early-stop' ? 'unfinished_work' : undefined)
  },
)
