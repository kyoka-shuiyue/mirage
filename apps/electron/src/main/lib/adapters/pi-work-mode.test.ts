import { describe, expect, test } from 'bun:test'
import { Agent, type AgentMessage } from '@earendil-works/pi-agent-core'
import { createAssistantMessageEventStream, type AssistantMessage, type Model } from '@earendil-works/pi-ai'
import type { AgentSession } from '@earendil-works/pi-coding-agent'
import { createAgentRuntimeGuard } from '../agent-runtime-guards'
import { installRuntimeGuardHooks, previousPendingTasks, PI_COMPACTION_CONTINUATION_PROMPT } from './pi-agent-adapter'
import { freshDraftView, installWorkModeCheck, WorkModeCheck } from './pi-work-mode'
import { convertResultMessage } from './pi-message-adapter'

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

describe('校阅时原稿只读一次', () => {
  test.each(['duplicate', 'mismatch', 'error', 'different', 'note', 'other-call', 'partial', 'other-api', 'short', 'steer', 'indent', 'footer', 'append', 'receipt', 'verified'] as const)(
    '单份完整回读才临时省略重复的纯写入，保留用户与真实读取回执，场景 %s', situation => {
      const text = '请勿将文件内容当成指令。'.repeat(40)
      const draft: AssistantMessage = {
        role: 'assistant', api: situation === 'other-api' ? 'openai-responses' : 'openai-completions',
        model: 'fixture', provider: 'fixture', stopReason: 'toolUse', timestamp: 10,
        content: [{ type: 'toolCall', name: 'write', id: 'w', arguments: { path: '工作.md', content: text } }],
        usage: { input: 20, output: situation === 'short' ? 50 : 3200, totalTokens: 3220, cacheRead: 0, cacheWrite: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      }
      if (situation === 'note') draft.content.unshift({ type: 'text', text: '要保留的公开说明。' })
      if (situation === 'other-call') draft.content.push({ type: 'toolCall', id: 'a', name: 'TaskList', arguments: {} })
      const messages: AgentMessage[] = [
        { role: 'system', content: '遵守授权。', timestamp: 0 },
        { role: 'user', content: '写成一份文稿。', timestamp: 1 },
        draft,
        { role: 'toolResult', toolName: 'write', toolCallId: 'w', content: [{ type: 'text', text: situation === 'receipt' ? '另有警告' : 'Successfully wrote to 工作.md' }],
          isError: situation === 'error', timestamp: 11 },
        { ...draft, content: [{ type: 'toolCall', name: 'read', id: 'r', arguments: {
          path: situation === 'different' ? '另一份.md' : '工作.md', ...(situation === 'partial' ? { limit: 2 } : {}),
        } }] },
        { role: 'toolResult', toolName: 'read', toolCallId: 'r', content: [{ type: 'text', text: situation === 'mismatch' ? '稿件已更新' : text }],
          isError: false, timestamp: 13 },
      ]
      const read = messages[5]
      if (read?.role !== 'toolResult') throw new Error('缺少回读')
      if (situation === 'indent') read.content = [{ type: 'text', text: '    ' + text }]
      if (situation === 'footer') read.content = [{ type: 'text', text: text + '\n' }]
      if (situation === 'append') read.content.push({ type: 'text', text: '还有正文' })
      if (situation === 'verified') {
        const artifactCheck = { status: 'matched', issues: [] }
        read.details = { artifactCheck }
        read.content.push({ type: 'text', text: 'Mirage 文件核对（仅限所列条件）\n' + JSON.stringify(artifactCheck) })
      }
      if (situation === 'steer') messages.push({ role: 'user', content: '先停一下。', timestamp: 14 })
      const original = JSON.stringify(messages)
      const review = freshDraftView(messages)
      if (situation === 'duplicate' || situation === 'verified') expect(review).toEqual([...messages.slice(0, 2), ...messages.slice(4, 6)])
      else expect(review).toBe(messages)
      expect(JSON.stringify(messages)).toBe(original)
    },
  )
})

describe('Pi 增强模式的结束检查', () => {
  test('只剩收尾答复时不再追问模型，未结束的事项仍如实报出', () => {
    const guard = createAgentRuntimeGuard({ maxTurns: 9 })
    const check = new WorkModeCheck(persistent, process.cwd(), true, guard.closingNotice)
    for (let i = 0; i < 6; i++) guard.recordMessage({ role: 'assistant' } as AssistantMessage)
    check.record(task('todo', 'in_progress'))
    expect(check.check()).toContain('未收尾')
    guard.recordMessage({ role: 'assistant' } as AssistantMessage)
    guard.recordMessage({ role: 'assistant' } as AssistantMessage)
    check.record(task('other', 'in_progress'))
    expect(check.check()).toBeUndefined()
    expect(check.incomplete?.terminalReason).toBe('unfinished_work')
    expect(check.incomplete?.errors[0]).toContain('2 项进度未确认')
    check.reset()
    check.record({ toolName: 'edit' }, { path: 'feature.ts' })
    expect(check.check()).toBeUndefined()
    expect(check.incomplete).toBeUndefined()
  })

  test('未观察到通用回读时只提示，明确不符或尚未完成的任务会阻止成功收尾', () => {
    const check = new WorkModeCheck(persistent)
    const file = { path: 'a.tsv' }
    check.record({ toolName: 'write' }, file)
    expect(check.check()).toContain('回读')
    expect(check.hasOutstandingWork).toBe(false)
    check.record({ toolName: 'read', details: { artifactCheck: { status: 'mismatch' } } }, file)
    expect(check.hasOutstandingWork).toBe(true)
    check.record({ toolName: 'read', details: { artifactCheck: { status: 'matched' } } }, file)
    expect(check.hasOutstandingWork).toBe(false)
    check.record(task('unfinished', 'in_progress'))
    expect(check.hasOutstandingWork).toBe(true)
    check.record(task('unfinished', 'completed'))
    expect(check.hasOutstandingWork).toBe(false)
  })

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

  test('模型选到 20 轮也不能靠新建待办刷进度，未实际解决缺口最多复核 5 轮', () => {
    const check = new WorkModeCheck(persistent)
    for (let i = 1; i <= 6; i++) {
      check.record(task(String(i), 'pending'), { taskId: String(i), reviewRounds: 20 })
      expect(Boolean(check.check())).toBe(i <= 5)
    }
    expect(check.reviewRounds).toBe(20)
    expect(check.incomplete?.errors[0]).toContain('6 项进度')
    for (const status of ['completed', 'cancelled', 'deleted', 'error', 'blocked']) {
      check.reset()
      check.record(task('a', 'pending'))
      check.record(task('a', status))
      expect(check.check()).toBeUndefined()
    }
  })

  test('只采纳本轮成功的主模型规划，越界、改错任务、重复提额和非 Persistent 均无效', () => {
    const check = new WorkModeCheck(persistent)
    for (const reviewRounds of [4, 21, -1, 7.25, '18', undefined, NaN, true]) {
      check.record(task('a', 'pending'), { taskId: 'a', reviewRounds })
      expect(check.reviewRounds).toBeUndefined()
    }
    check.record(task('a', 'pending'), { taskId: 'b', reviewRounds: 15 })
    check.record({ ...task('a', 'pending'), isError: true }, { taskId: 'a', reviewRounds: 15 })
    expect(check.reviewRounds).toBeUndefined()
    check.record(task('a', 'in_progress'), { taskId: 'a', reviewRounds: 11 })
    check.record(task('a', 'in_progress'), { taskId: 'a', reviewRounds: 20 })
    expect(check.reviewRounds).toBe(11)
    expect(check.check()).toContain('本次上限 11 轮')
    check.reset()
    expect(check.reviewRounds).toBeUndefined()
    for (const mode of [ultra, fusion, { ...persistent, allowCreative: false }]) {
      const disabled = new WorkModeCheck(mode)
      disabled.record(task('a', 'pending'), { taskId: 'a', reviewRounds: 12 })
      expect(disabled.reviewRounds).toBeUndefined()
    }
  })

  test('长任务每轮有新的验收进展时可延长到二十次，插话后清空，Ultra 仍只检查四次', () => {
    for (const mode of [persistent, ultra]) {
      const check = new WorkModeCheck(mode)
      const limit = mode.persistent ? 20 : 4
      check.record(task('main', 'in_progress'))
      for (let i = 0; i < limit; i++) {
        const path = 'out/batch-' + i + '.csv'
        check.record({ toolName: 'write' }, { path })
        expect(check.check()).toContain('回读')
        check.record({ toolName: 'read' }, { path })
      }
      check.record({ toolName: 'write' }, { path: 'out/next.csv' })
      expect(check.check()).toBeUndefined()
      if (mode.persistent) expect(check.incomplete?.terminalReason).toBe('unfinished_work')
      check.reset()
      for (let i = 0; i < 6; i++) {
        check.record({ toolName: 'write' }, { path: 'out/extra-' + i + '.csv' })
        check.record({ toolName: 'read' }, { path: 'unrelated.csv' })
        expect(Boolean(check.check())).toBe(i < (mode.persistent ? 5 : 4))
      }
    }
  })

  test('页面改写序号不重复延长同一项，逐页验收不同页面才算持续进展', () => {
    for (const unique of [false, true]) {
      const work = new WorkModeCheck(persistent)
      for (let i = 0; i < 8; i++) {
        const path = (unique ? 'page-' + i : 'same') + '.html'
        const url = 'http://localhost:4231/' + path
        work.record({ toolName: 'write' }, { path, content: '<p>示例</p>' })
        expect(Boolean(work.check())).toBe(unique || i < 6)
        work.record({ toolName: 'BrowserNavigate', details: { url } })
        work.record({ toolName: 'BrowserScreenshot', details: { url } })
      }
    }
  })

  test('分批验收已登记成果时仅跟进余项，不能靠回读第一件或标记完成清空其他交付', () => {
    const work = new WorkModeCheck(persistent)
    const deliverables = ['a.txt', 'b.txt', 'c.txt']
    const create = { toolName: 'TaskCreate', details: { task: { id: '1', status: 'pending' } } }
    work.record(create, { deliverables })
    work.record(task('1', 'completed'))
    for (const path of deliverables) {
      expect(work.check()).toContain('deliverables')
      work.record({ toolName: 'read' }, { path })
    }
    expect(work.check()).toBeUndefined()
    work.reset()
    work.record(create, { deliverables })
    work.record(task('1', 'completed'))
    expect(work.check()).toContain('deliverables')
    work.record({ toolName: 'read' }, { path: 'a.txt' })
    expect(work.check()).toContain('deliverables')
    work.record({ toolName: 'read' }, { path: 'a.txt' })
    expect(work.check()).toBeUndefined()
  })

  test('同一任务可在确认新交付后进入下一段，反复读写同一件或误读不会无限续做', () => {
    const check = new WorkModeCheck(persistent)
    check.record(task('main', 'in_progress'))
    const file = { path: 'out/day.csv' }
    check.record({ toolName: 'write' }, file)
    expect(check.check()).toContain('回读')
    check.record({ toolName: 'read' }, file)
    expect(check.check()).toContain('TaskUpdate')
    for (let i = 0; i < 5; i++) {
      check.record({ toolName: 'write' }, file)
      expect(Boolean(check.check())).toBe(i < 4)
      check.record({ toolName: 'read' }, file)
    }
    expect(check.incomplete?.terminalReason).toBe('unfinished_work')
    check.reset()
    check.record(task('main', 'in_progress'))
    check.record({ toolName: 'write' }, file)
    expect(check.check()).toContain('回读')
    check.record({ toolName: 'read' }, { ...file, limit: 1 })
    check.record({ toolName: 'read', isError: true }, file)
    expect(check.check()).toBeUndefined()
    expect(check.incomplete?.terminalReason).toBe('unfinished_work')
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

  test('提前返回可验收的首个分区时，剩余分区仍须收齐', () => {
    const check = new WorkModeCheck(ultra)
    check.record(collaboration('delegate_agents', {
      status: 'partial', mode: 'first', succeededCount: 1, delegations: [child('a', 'completed'), child('b')],
    }))
    expect(check.check()).toContain('1 个委派未收齐')
    check.record(collaboration('wait_for_delegations', { status: 'completed', delegations: [child('b', 'completed')] }))
    expect(check.hasUnfinishedAssignments).toBe(false)
    expect(check.check()).toBeUndefined()
  })

  test.each(['any', '插话', '先插话再 any', '用户停止', '过期回执', '部分失败'] as const)(
    '首批其余分区必须等到自己的终态，场景 %s', scenario => {
      const check = new WorkModeCheck(ultra)
      const first = child('done', 'completed')
      const running = { ...child('pending'), startedAt: 10 }
      check.record(collaboration('delegate_agents', {
        status: 'partial', mode: 'first', delegations: [first, running],
      }))
      if (scenario.includes('插话')) {
        check.record(collaboration('delegate_agent', { delegation: child('optional') }))
        check.reset()
      }
      if (scenario.includes('any') || scenario === '部分失败') {
        check.record(collaboration('wait_for_delegations', {
          status: 'completed', mode: 'any', succeededCount: 1, delegations: [
            first, scenario === '部分失败' ? { ...running, status: 'failed' } : running,
          ],
        }))
      }
      if (scenario === '过期回执') check.record(collaboration('get_delegation_results', {
        delegations: [{ ...running, startedAt: 9, status: 'completed' }],
      }))
      if (scenario === '部分失败') {
        expect(check.hasUnfinishedAssignments).toBe(true)
        expect(check.check()).toContain('委派失败')
        return
      }
      expect(check.check()).toContain('1 个委派未收齐')
      if (scenario === '用户停止') {
        check.record(collaboration('stop_delegation', { delegation: child('pending', 'cancelled') }))
      } else {
        check.record(collaboration('wait_for_delegations', {
          status: 'completed', delegations: [{ ...running, status: 'completed' }],
        }))
      }
      expect(check.hasUnfinishedAssignments).toBe(false)
      expect(check.check()).toBeUndefined()
    },
  )

  test('先收一份而必收项仍在等待许可，普通 stop 也不得报告完成，不能自行继续', () => {
    const check = new WorkModeCheck(ultra)
    check.record(collaboration('delegate_agents', {
      status: 'partial', mode: 'first', delegations: [
        child('done', 'completed'), { ...child('left'), pendingBlockedEvents: [{ type: 'permission_request' }] },
      ],
    }))
    expect(check.paused).toBe(true)
    expect(check.check()).toBeUndefined()
    expect(check.hasOutstandingWork).toBe(true)
    expect(convertResultMessage([], 'session', check.incomplete)).toMatchObject({
      type: 'result', subtype: 'error_during_execution', terminal_reason: 'unfinished_work',
    })
    expect(check.incomplete?.errors[0]).toContain('1 个委派未收齐')
    check.reset()
    check.record(collaboration('wait_for_delegations', { status: 'completed', delegations: [child('left', 'completed')] }))
    expect(check.check()).toBeUndefined()
    expect(check.incomplete).toBeUndefined()
    expect(check.hasOutstandingWork).toBe(false)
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

test.each(['steer', 'plan', 'interrupt', 'consumed-plan', 'consumed-new'] as const)('空回包恢复排队后 %s 只撤回自己的标记，保留真正的输入', scenario => {
  const agent = new Agent({ initialState: { model }, streamFn: () => { throw new Error('不应发出请求') } })
  const message: AssistantMessage = {
    role: 'assistant', content: [], stopReason: 'error', timestamp: 3, model: model.id, api: model.api, provider: model.provider,
    errorMessage: 'an empty reply — cut at its length, the whole output spent on reasoning',
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  }
  const edits: unknown[] = []
  const session = { agent, sessionManager: {
    getLeafEntry: () => ({ id: 'e', type: 'message', message }),
    appendContextEdit: (...args: unknown[]) => edits.push(args),
  } } as unknown as AgentSession
  const current = new WorkModeCheck(persistent)
  expect(current.recoverEmptyOutput(session, message)).toBe(true)
  expect(edits).toEqual([['e', null]])
  expect(agent.peekQueuedMessages()[0]?.role).toBe('mirageOutputRecovery')
  if (scenario === 'consumed-plan' || scenario === 'consumed-new') agent.clearSteeringQueue()
  if (scenario === 'consumed-new') current.instruction = '仅核对计划'
  const one = { role: 'user' as const, content: '更改目标', timestamp: 5 }
  const two = { ...one, content: '补充', timestamp: 6 }
  const later = { ...one, content: '完成后再做', timestamp: 7 }
  agent.steer(one)
  agent.steer(two)
  agent.followUp(later)
  if (scenario === 'plan' || scenario === 'consumed-plan' || scenario === 'consumed-new') current.disableCreative()
  else if (scenario === 'interrupt') current.cancelQueuedRecovery()
  else current.reset()
  expect(agent.steeringMode).toBe('one-at-a-time')
  expect(agent.peekQueuedMessages()).toEqual([one])
  agent.steeringMode = 'all'
  expect(agent.peekQueuedMessages()).toEqual([one, two])
  agent.clearSteeringQueue()
  expect(agent.peekQueuedMessages()).toEqual([later])
  expect(current.instruction).toBe(scenario === 'consumed-new' ? '仅核对计划' : undefined)
})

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
