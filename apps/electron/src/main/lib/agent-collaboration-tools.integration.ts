import { expect, mock, spyOn, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import type { AgentMessage, AgentSendInput, AgentSessionMeta, SDKMessage } from '@proma/shared'
import { readbackKey, type DelegationWorkEvidence } from './agent-collaboration-evidence'
import { AgentEventBus } from './agent-event-bus'
import { setAgentStopper, setHeadlessAgentRunner, type HeadlessAgentRunCallbacks } from './agent-headless-runner-registry'

const sessions = new Map<string, AgentSessionMeta>()
const transcripts = new Map<string, SDKMessage[]>()
let indexReads = 0
const readTranscript = mock((id: string) => transcripts.get(id) ?? [])
const disabled = new Set<string>()
const cannotSave = new Set<string>()
const stopped: string[] = []
const worker = { channelId: 'c2', modelId: 'worker' }
const main = { channelId: 'c1', modelId: 'main' }

function createSession(title: string, channelId: string, workspaceId: string, modelId: string): AgentSessionMeta {
  const session: AgentSessionMeta = {
    title, channelId, workspaceId, modelId, id: randomUUID(), reasoningLevel: 'low', createdAt: 1, updatedAt: 1,
  }
  sessions.set(session.id, session)
  return session
}

mock.module('./agent-session-manager', () => ({
  createDelegatedAgentSession(
    options: Required<Pick<AgentSessionMeta, 'title' | 'channelId' | 'workspaceId' | 'modelId'>>,
    delegation: Partial<AgentSessionMeta>,
  ) {
    const session = createSession(options.title, options.channelId, options.workspaceId, options.modelId)
    return Object.assign(session, delegation, {
      delegationStatus: 'running', delegationDepth: 1, ultraMode: false, persistentMode: false,
      chatMode: delegation.permissionMode === 'plan' ? 'plan' : 'build',
      reasoningLevel: delegation.reasoningLevel ?? session.reasoningLevel,
    })
  },
  getAgentSessionMeta: (id: string) => sessions.get(id),
  listAgentSessions() {
    indexReads++
    return [...sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt)
  },
  getAgentSessionSDKMessages: readTranscript,
  updateAgentSessionMeta(id: string, updates: Partial<AgentSessionMeta>) {
    if (cannotSave.has(id)) throw new Error('模拟写入失败')
    const session = sessions.get(id)
    if (!session) throw new Error('无此会话')
    return Object.assign(session, updates)
  },
}))
const getChannels = () => [main, worker].map(({ channelId, modelId }) => ({
  id: channelId, enabled: true, models: [{ id: modelId, enabled: !disabled.has(modelId) }],
}))
mock.module('./channel-manager', () => ({
  getChannelById: (id: string) => getChannels().find((channel) => channel.id === id),
  listChannels: getChannels,
}))

const { buildPiCollaborationTools, registerCollaborationEventBus, stopDelegationsForRun } = await import('./agent-collaboration-tools')
const bus = new AgentEventBus()
registerCollaborationEventBus(bus)

interface Run {
  input: AgentSendInput
  callbacks: HeadlessAgentRunCallbacks
  finish: () => void
}
const runs: Run[] = []
setAgentStopper((sessionId) => { stopped.push(sessionId) })
setHeadlessAgentRunner((input, callbacks) => new Promise<void>((finish) => {
  runs.push({ input, callbacks, finish })
  const history = transcripts.get(input.sessionId) ?? []
  history.push({ type: 'user', parent_tool_use_id: null, uuid: input.userMessageUuid, message: {
    content: [{ type: 'text', text: input.userMessage }],
  } })
  transcripts.set(input.sessionId, history)
}))

function finishRun(run: Run, text: string, options?: Parameters<HeadlessAgentRunCallbacks['onComplete']>[1], emptyCallback = false): void {
  const history = transcripts.get(run.input.sessionId)!
  if (text) history.push({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text }] } })
  // 主进程旧接口标为 AgentMessage[]，实际 JSONL 也含 SDK 结构。
  run.callbacks.onComplete(emptyCallback ? [] : history as unknown as AgentMessage[], options)
  run.finish()
}

interface Summary {
  delegationId: string
  childSessionId: string
  status: string
  resultSummary?: string
  workEvidence?: DelegationWorkEvidence
  error?: string
  pendingBlockedEvents: Array<{ id: string; type: string }>
}
interface Result {
  status: string
  delegation: Summary
  delegations: Summary[]
  runningCount: number
  completedCount: number
  succeededCount: number
  allSucceeded: boolean
  defaultForDelegation: { channelId: string; modelId: string; thinkingLevel: string }
  thinkingLevel: string
  stopped: boolean
}
interface Tool {
  name: string
  description: string
  parameters: { properties: Record<string, unknown>; required?: string[] }
  execute: (id: string, input: object, signal?: AbortSignal) => Promise<{
    details: Result
    content: Array<{ text: string }>
    mirageReadbacks?: Record<string, string[]>
  }>
}
type Context = Parameters<typeof buildPiCollaborationTools>[1]
const sdk = { defineTool: (tool: unknown) => tool } as unknown as Parameters<typeof buildPiCollaborationTools>[0]

function fixture(extra: Partial<Context> = {}, parent = createSession('父', main.channelId, 'project', main.modelId)) {
  const tools = buildPiCollaborationTools(sdk, { sessionId: parent.id, workspaceId: parent.workspaceId, ...main, ...extra }) as Tool[]
  return {
    parent, tools,
    async call(name: string, args: object = {}, callId: string = randomUUID(), signal?: AbortSignal) {
      const tool = tools.find((item) => item.name === 'mcp__collaboration__' + name)!
      return (await tool.execute(callId, args, signal)).details
    },
  }
}

test('按真实调用分别记下委派和续跑，不把重放、标题修改或迟到回调计为新用时', async () => {
  const { parent, call } = fixture({ delegationPolicy: { ultraMode: true } })
  const notices: unknown[] = []
  const off = bus.on((sessionId, payload) => {
    if (sessionId === parent.id && payload.kind === 'proma_event' && payload.event.type === 'delegation_settled') {
      notices.push(payload.event)
    }
  })
  try {
    const args = { task: '独立复算', title: '东站' }
    const { childSessionId, delegationId } = (await call('delegate_agent', args, 'dispatch-1')).delegation
    const one = runs.at(-1)!
    const child = sessions.get(childSessionId)!
    const { userMessageUuid: id, startedAt } = one.input
    if (!id || startedAt == null) throw new Error('缺少本轮委派的消息标识或开始时间')
    expect(child.delegationRuns).toEqual([{
      startedAt, toolUseId: 'dispatch-1', userMessageUuid: id, status: 'running',
    }])
    finishRun(one, '核对过的回执原文')
    const initial = child.delegationRuns![0]!
    expect(initial.status).toBe('completed')
    expect(initial.completedAt).toBeGreaterThanOrEqual(initial.startedAt)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({ childSessionId, delegationId, run: initial })
    expect(JSON.stringify(notices)).not.toContain('核对过的回执原文')
    await call('delegate_agent', args, 'dispatch-1')
    expect(child.delegationRuns).toHaveLength(1)
    child.updatedAt = initial.completedAt! + 90_000
    const next = call('continue_delegation', { delegationId, message: '换一月核对' }, 'follow-1')
    const two = runs.at(-1)!
    expect(child.delegationRuns?.at(-1)).toMatchObject({ toolUseId: 'follow-1', status: 'running' })
    expect(child.delegationRuns?.[0]).toEqual(initial)
    one.callbacks.onComplete([], { stoppedByUser: true })
    expect(child.delegationStatus).toBe('running')
    expect(notices).toHaveLength(1)
    finishRun(two, '', { stoppedByUser: true })
    expect((await next).delegation.status).toBe('cancelled')
    expect(child.delegationRuns?.at(-1)).toMatchObject({ toolUseId: 'follow-1', status: 'cancelled' })
    expect(child.delegationRuns?.[0]).toEqual(initial)
    expect(notices).toHaveLength(2)
  } finally { off() }
})

test('本轮选项不受随后改选影响，批量派发与重放使用相同渠道和强度，拒绝代换和失效模型', async () => {
  const policy = { ultraMode: true, fusionWorker: { ...worker } }
  const { call, parent } = fixture({ chatMode: 'fusion', delegationPolicy: policy })
  parent.fusionWorker = { ...main }
  policy.ultraMode = false
  policy.fusionWorker.modelId = 'changed'
  expect((await call('list_available_agent_models')).defaultForDelegation).toEqual({ ...worker, thinkingLevel: 'max' })
  const before = runs.length
  const batch = { items: [{ task: '甲', thinkingLevel: 'low' }, { task: '乙', permissionMode: 'plan' }] }
  const result = await call('delegate_agents', batch, 'repeat')
  await call('delegate_agents', batch, 'repeat')
  expect(runs.length - before).toBe(2)
  for (const [index, item] of result.delegations.entries()) {
    const run = runs[before + index]!
    const mode = index ? 'plan' : 'build'
    expect(run.input).toMatchObject({ ...worker, triggeredBy: 'delegation', permissionModeOverride: index ? 'plan' : 'bypassPermissions' })
    const child = sessions.get(item.childSessionId)!
    expect(child).toMatchObject({ ...worker, ultraMode: false, persistentMode: false, reasoningLevel: 'max', chatMode: mode })
    expect(fixture({ triggeredBy: 'user' }, child).tools).toHaveLength(0)
    finishRun(run, '完成')
  }
  expect(await call('wait_for_delegations', { delegationIds: [] })).toMatchObject({
    completedCount: 2, succeededCount: 2, failedCount: 0, cancelledCount: 0, interruptedCount: 0, allSucceeded: true,
  })
  expect(await fixture().call('wait_for_delegations')).toMatchObject({ delegations: [], succeededCount: 0, allSucceeded: false })
  await expect(call('delegate_agent', { task: '不接受替换', ...main })).rejects.toThrow('用户本轮选择')
  disabled.add(worker.modelId)
  try {
    await expect(call('delegate_agent', { task: '失效' })).rejects.toThrow('未启用')
    await expect(call('list_available_agent_models')).rejects.toThrow('未启用')
    await expect(call('continue_delegation', { delegationId: result.delegations[0]!.delegationId, message: '重试' })).rejects.toThrow('未启用')
  } finally {
    disabled.clear()
  }
  expect(runs.length - before).toBe(2)
})

test('批量委派不能用共享背景冒充任务，空项单独报告，成功项不重复启动', async () => {
  const { call } = fixture()
  await expect(call('delegate_agents', { items: [] })).rejects.toThrow('至少需要一个任务')
  const before = runs.length
  const batch = { sharedContext: '共同输入文件', items: [{ task: '  ' }, { task: '检查交付副本' }] }
  const created = await call('delegate_agents', batch, 'batch')
  expect(created).toMatchObject({ createdCount: 1, failedCount: 1, failures: [{ index: 0, error: 'task 不能为空' }] })
  expect(runs.at(-1)!.input.userMessage).toContain('共同输入文件')
  expect(runs.at(-1)!.input.userMessage).toContain('检查交付副本')
  finishRun(runs.at(-1)!, '核对无误')
  await call('delegate_agents', batch, 'batch')
  expect(runs.length - before).toBe(1)
  expect(await call('wait_for_delegations')).toMatchObject({ allSucceeded: true, succeededCount: 1 })
})

test('长共享背景保留在完整子提示中，收取和恢复的标题与目标仍区分各项实际工作', async () => {
  const { call } = fixture()
  const sharedContext = '共同约束与验收标准。'.repeat(130)
  const items = [{ task: '修复导出列顺序' }, { task: '核对成品是否缺列' }, { task: '验证空表', title: '边界检查' }]
  const start = runs.length
  const batch = await call('delegate_agents', { sharedContext, items })
  const expected = items.map(item => ({ title: item.title ?? '协作：' + item.task, goal: item.task }))
  expect(batch.delegations).toMatchObject(expected)
  for (const [index, child] of batch.delegations.entries()) {
    const run = runs[start + index]!
    const { title, goal } = expected[index]!
    expect(run.input.userMessage).toContain('共享背景：\n' + sharedContext + '\n\n子任务：\n' + goal)
    expect(sessions.get(child.childSessionId)).toMatchObject({ title, delegationGoal: goal })
    finishRun(run, '已完成')
  }
  expect((await call('wait_for_delegations')).delegations).toMatchObject(expected)
})

function toolPair(name: string, input: Record<string, unknown>, isError = false): SDKMessage[] {
  const id = randomUUID()
  return [
    { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', name, input, id }] } },
    { type: 'user', parent_tool_use_id: null, message: { content: [
      { type: 'tool_result', tool_use_id: id, is_error: isError, content: '仅限子会话的测试日志' },
    ] } },
  ]
}

test('仅 Ultra 和 Persistent 主会话提供可选的批量等待，普通模式和旧调用仍立即返回', async () => {
  const persistent = createSession('持续', main.channelId, 'project', main.modelId)
  persistent.persistentMode = true
  const items = [{ task: '核对' }]
  for (const owner of [fixture(), fixture({ chatMode: 'fusion' })]) {
    const { parameters } = owner.tools.find(tool => tool.name.endsWith('__delegate_agents'))!
    expect(parameters.properties).not.toHaveProperty('waitForCompletion')
    expect(parameters.properties).not.toHaveProperty('timeoutSeconds')
    const response = await owner.call('delegate_agents', { items, waitForCompletion: true, timeoutSeconds: 0 })
    expect(response).not.toHaveProperty('status')
    expect(response.delegations[0]!.status).toBe('running')
    finishRun(runs.at(-1)!, '完成')
  }
  for (const owner of [fixture({ delegationPolicy: { ultraMode: true } }), fixture({}, persistent)]) {
    const { parameters } = owner.tools.find(tool => tool.name.endsWith('__delegate_agents'))!
    expect(parameters.properties).toMatchObject({ waitForCompletion: { type: 'boolean' }, timeoutSeconds: { type: 'number' } })
    expect(parameters.required).toEqual(['items'])
    for (const waitForCompletion of [undefined, false, 'true']) {
      const response = await owner.call('delegate_agents', { items, waitForCompletion, timeoutSeconds: 0 })
      expect(response).not.toHaveProperty('status')
      expect(response.delegations[0]!.status).toBe('running')
      finishRun(runs.at(-1)!, '完成')
    }
    const response = await owner.call('delegate_agents', { items, waitForCompletion: true, timeoutSeconds: 0 })
    expect(response).toMatchObject({ status: 'timeout', allSucceeded: false, runningCount: 1 })
    finishRun(runs.at(-1)!, '完成')
  }
})

test('Ultra 先收一份验收时，原批次其余执行者不重派不丢失，重放可以收齐原批次', async () => {
  const { call, tools } = fixture({ delegationPolicy: { ultraMode: true }, allowFirstResult: true })
  const batch = { items: [{ task: '甲区' }, { task: '乙区' }], waitForFirst: true, timeoutSeconds: 2 }
  const id = randomUUID()
  expect(tools.find(t => t.name.endsWith('__delegate_agents'))?.parameters.properties.waitForFirst).toBeDefined()
  const before = runs.length
  await expect(call('delegate_agents', { ...batch, waitForCompletion: true })).rejects.toThrow('不能同时')
  expect(runs.length).toBe(before)
  const pending = call('delegate_agents', batch, id)
  expect(runs.length - before).toBe(2)
  finishRun(runs[before + 1]!, '乙区已验收')
  const first = await pending
  const firstId = first.delegations[0]!.delegationId
  expect(first).toMatchObject({
    status: 'partial', mode: 'first', allSucceeded: false, succeededCount: 1, runningCount: 1, remainingIds: [firstId],
  })
  expect(first.delegations[1]?.resultSummary).toBe('乙区已验收')
  const rest = call('wait_for_delegations', { delegationIds: [firstId], timeoutSeconds: 1 })
  finishRun(runs[before]!, '甲区已验收')
  expect(await rest).toMatchObject({ status: 'completed', allSucceeded: true, runningCount: 0 })
  expect(await call('delegate_agents', batch, id)).toMatchObject({ status: 'completed', allSucceeded: true, succeededCount: 2 })
  expect(runs.length - before).toBe(2)
})

test('首项未完成的超时回执仍给出本批 ID，普通与 Fusion 不发布新开关', async () => {
  for (const owner of [fixture(), fixture({ chatMode: 'fusion', delegationPolicy: { ultraMode: true } })]) {
    expect(owner.tools.find(t => t.name.endsWith('__delegate_agents'))?.parameters.properties).not.toHaveProperty('waitForFirst')
  }
  const owner = fixture({ delegationPolicy: { ultraMode: true }, allowFirstResult: true })
  const batch = { items: [{ task: '准备首区' }], waitForFirst: true, timeoutSeconds: 0 }
  const pending = await owner.call('delegate_agents', batch)
  expect(pending).toMatchObject({
    status: 'timeout', mode: 'first', allSucceeded: false, remainingIds: [pending.delegations[0]!.delegationId],
  })
  finishRun(runs.at(-1)!, '交付完成')
})

test('自动化、外部、计划或未装收齐检查的 Ultra 不能提前返回，手填参数也无副作用', async () => {
  const before = runs.length
  for (const extra of [
    { triggeredBy: 'automation' }, { triggeredBy: 'external' }, { chatMode: 'plan' }, { chatMode: 'fusion' },
    { permissionMode: 'plan' }, { triggeredBy: 'user', allowFirstResult: false },
  ] as const) {
    const owner = fixture({ delegationPolicy: { ultraMode: true }, allowFirstResult: true, ...extra })
    const props = owner.tools.find(t => t.name.endsWith('__delegate_agents'))?.parameters.properties
    expect(props).toHaveProperty('waitForCompletion')
    expect(props).not.toHaveProperty('waitForFirst')
    await expect(owner.call('delegate_agents', {
      items: [{ task: '这份任务不应启动' }], waitForFirst: true,
    })).rejects.toThrow('不支持提前收取')
  }
  expect(runs.length).toBe(before)
})

test('已知完整目标时增强模式的工具说明与直接派发策略一致，普通和 Fusion 仍保留原说明', () => {
  const getCatalog = (owner: ReturnType<typeof fixture>) =>
    owner.tools.find(tool => tool.name.endsWith('__list_available_agent_models'))!.description
  const enhanced = { ultraMode: true }
  expect(getCatalog(fixture({ delegationPolicy: enhanced }))).toContain('直接派发，工具核验')
  expect(getCatalog(fixture())).toContain('先调用此工具')
  expect(getCatalog(fixture({ chatMode: 'fusion', delegationPolicy: enhanced }))).toContain('先调用此工具')
})

test('同次等待先并行启动不同模型，只等本批，保留权限、单层限制和私有回读凭据', async () => {
  const policy = { ultraMode: true }
  const owner = fixture({ delegationPolicy: policy })
  policy.ultraMode = false
  await owner.call('delegate_agent', { task: '本批之外' })
  const other = runs.at(-1)!
  const tool = owner.tools.find(item => item.name.endsWith('__delegate_agents'))!
  const before = runs.length
  let returned = false
  const pending = tool.execute('collect', {
    items: [{ task: '写入' }, { task: '核验', ...worker, permissionMode: 'plan', thinkingLevel: 'low' }],
    waitForCompletion: true, timeoutSeconds: 1,
  }).then(value => { returned = true; return value })
  expect(runs.length - before).toBe(2)
  const first = runs[before]!
  const second = runs[before + 1]!
  expect(first.input).toMatchObject(main)
  expect(second.input).toMatchObject({ ...worker, permissionModeOverride: 'plan' })
  const child = sessions.get(second.input.sessionId)!
  expect(child).toMatchObject({ ultraMode: false, persistentMode: false, reasoningLevel: 'max' })
  expect(fixture({ delegationPolicy: { ultraMode: true } }, child).tools).toEqual([])
  finishRun(second, '核验完成')
  await Bun.sleep(0)
  expect(returned).toBe(false)
  const path = 'private/output.txt'
  transcripts.get(first.input.sessionId)!.push(...toolPair('Write', { file_path: path }))
  finishRun(first, '写入完成')
  const wrapped = await pending
  expect(wrapped.details).toMatchObject({
    status: 'completed', mode: 'all', allSucceeded: true, succeededCount: 2, completedCount: 2, runningCount: 0,
    createdCount: 2, failures: [], failedCount: 0, executionFailedCount: 0,
    delegations: [{ resultSummary: '写入完成', workEvidence: { writes: 1, unreadFiles: 1 } }, { resultSummary: '核验完成' }],
    effectiveModels: [{ modelId: main.modelId }, { modelId: worker.modelId }],
    effectivePermissionModes: [{ permissionMode: 'bypassPermissions' }, { permissionMode: 'plan' }],
    configuredThinkingLevels: [{ thinkingLevel: 'max' }, { thinkingLevel: 'max' }],
  })
  const id = wrapped.details.delegations[0]!.delegationId
  expect(wrapped.mirageReadbacks).toEqual({ [id]: [readbackKey(path)] })
  expect(wrapped.content[0]!.text).toBe(JSON.stringify(wrapped.details))
  expect(wrapped.content[0]!.text).not.toContain(path)
  expect(wrapped.content[0]!.text).not.toContain(readbackKey(path))
  expect(sessions.get(other.input.sessionId)!.delegationStatus).toBe('running')
  finishRun(other, '独立完成')
})

test('同批纯答复只给模型一次任务与实际结果，原始详情、对应关系和顺序不变', async () => {
  const owner = fixture({ delegationPolicy: { ultraMode: true } })
  const tool = owner.tools.find(item => item.name.endsWith('__delegate_agents'))!
  const before = runs.length
  const pending = tool.execute('read-only-pair', {
    items: [{ task: '第一项' }, { task: '第二项', ...worker }], waitForCompletion: true, timeoutSeconds: 1,
  })
  finishRun(runs[before + 1]!, '乙的答案')
  finishRun(runs[before]!, '甲的答案')
  const response = await pending
  const text = response.content[0]!.text
  expect(JSON.parse(text)).toMatchObject({
    status: 'completed', allSucceeded: true, failures: [], succeededCount: 2,
    delegations: [
      { goal: '第一项', resultSummary: '甲的答案', modelId: main.modelId, delegationId: response.details.delegations[0]!.delegationId },
      { goal: '第二项', resultSummary: '乙的答案', modelId: worker.modelId, delegationId: response.details.delegations[1]!.delegationId },
    ],
  })
  expect(text.length).toBeLessThan(JSON.stringify(response.details).length / 2)
  expect(response.details.delegations[0]!.childSessionId).toBe(runs[before]!.input.sessionId)
  expect(response.details).toHaveProperty('configuredThinkingLevels')
  expect(text).not.toContain('parentSessionId')
})

test('Ultra 分步派发保留模型、档位与权限，收取纯答复可精简，超时、改档、部分收取和重放不丢信息', async () => {
  const owner = fixture({ delegationPolicy: { ultraMode: true } })
  const dispatch = owner.tools.find(item => item.name.endsWith('__delegate_agents'))!
  const wait = owner.tools.find(item => item.name.endsWith('__wait_for_delegations'))!
  const initial = runs.length
  const tasks = { items: [{ task: '校对数字', permissionMode: 'plan' }, { task: '校对文字', ...worker }] }
  const id = randomUUID()
  const sent = await dispatch.execute(id, tasks)
  const text = sent.content[0]!.text
  expect(text.length).toBeLessThan(JSON.stringify(sent.details).length)
  expect(sent.details).toHaveProperty('configuredThinkingLevels')
  expect(JSON.parse(text)).toMatchObject({ failedCount: 0, failures: [], delegations: [
    { permissionMode: 'plan', modelId: main.modelId, thinkingLevel: 'max', thinkingLevelSemantics: 'configured/requested' },
    { modelId: worker.modelId, channelId: worker.channelId, status: 'running', thinkingLevel: 'max' },
  ] })
  expect(JSON.parse(text).delegations).toEqual(JSON.parse(JSON.stringify(sent.details.delegations)))
  const full = (result: typeof sent) => expect(JSON.parse(result.content[0]!.text)).toEqual(JSON.parse(JSON.stringify(result.details)))
  full(await wait.execute(randomUUID(), { timeoutSeconds: 0 }))
  const sessionId = sent.details.delegations[0]!.childSessionId
  const request = { sessionId, requestId: 'blocked-split', toolName: 'Bash', toolInput: {}, description: '执行', dangerLevel: 'normal' as const }
  bus.emit(sessionId, { kind: 'proma_event', event: { type: 'permission_request', request } })
  full(await dispatch.execute(id, tasks))
  const blocked = await wait.execute(randomUUID(), { timeoutSeconds: 0 })
  expect(blocked.details.status).toBe('blocked')
  full(blocked)
  bus.emit(sessionId, { kind: 'proma_event', event: { type: 'permission_resolved', requestId: request.requestId, behavior: 'allow' } })
  const ordinary = fixture({ delegationPolicy: { ultraMode: false } }, owner.parent)
  await ordinary.call('set_delegation_thinking_level', { delegationId: sent.details.delegations[0]!.delegationId, thinkingLevel: 'low' })
  full(await dispatch.execute(id, tasks))
  finishRun(runs[initial + 1]!, '文字正确')
  full(await wait.execute(randomUUID(), { mode: 'any' }))
  finishRun(runs[initial]!, '数字正确')
  const final = await wait.execute(randomUUID(), {})
  expect(JSON.parse(final.content[0]!.text)).toMatchObject({
    allSucceeded: true, succeededCount: 2, delegations: [
      { resultSummary: '数字正确', delegationId: sent.details.delegations[0]!.delegationId },
      { resultSummary: '文字正确', delegationId: sent.details.delegations[1]!.delegationId },
    ],
  })
  expect(final.content[0]!.text.length).toBeLessThan(JSON.stringify(final.details).length)
  full(await dispatch.execute(id, tasks))
  expect(runs.length - initial).toBe(2)
})

test('普通、Persistent 和 Fusion 分步回执保留全量字段，派发失败与运行错误不得折叠', async () => {
  const persistent = createSession('持久', main.channelId, 'project', main.modelId)
  persistent.persistentMode = true
  const ultra = fixture({ delegationPolicy: { ultraMode: true } })
  const fusion = fixture({ chatMode: 'fusion', delegationPolicy: { ultraMode: true, fusionWorker: worker } })
  for (const owner of [fixture(), fixture({}, persistent), fusion, ultra]) {
    const dispatch = owner.tools.find(item => item.name.endsWith('__delegate_agents'))!
    const wait = owner.tools.find(item => item.name.endsWith('__wait_for_delegations'))!
    const check = (r: Awaited<ReturnType<Tool['execute']>>) => {
      expect(JSON.parse(r.content[0]!.text)).toEqual(JSON.parse(JSON.stringify(r.details)))
    }
    if (owner !== ultra) {
      check(await dispatch.execute(randomUUID(), { items: [{ task: '核算' }] }))
      finishRun(runs.at(-1)!, '已核算')
      check(await wait.execute(randomUUID(), {}))
    }
    const sent = await dispatch.execute(randomUUID(), { items: [{ task: '检查' }, { task: ' ' }] })
    check(sent)
    expect(sent.details).toMatchObject({ failedCount: 1 })
    const run = runs.at(-1)!
    run.callbacks.onError('子会话执行错误')
    finishRun(run, '')
    const failed = await wait.execute(randomUUID(), {})
    expect(failed.details.allSucceeded).toBe(false)
    check(failed)
  }
})

test('多名原执行者返工用零秒查询先续跑再一次收齐，按原 ID、原模型收新答复，不重派或读到旧稿', async () => {
  const { call } = fixture({ delegationPolicy: { ultraMode: true } })
  const before = runs.length
  const original = await call('delegate_agents', { items: [{ task: '甲' }, { task: '乙', ...worker }] })
  const ids = original.delegations.map(item => item.delegationId)
  finishRun(runs[before]!, '甲初稿')
  finishRun(runs[before + 1]!, '乙初稿')
  for (const [index, delegationId] of ids.entries()) {
    const retry = await call('continue_delegation', { delegationId, message: '修改第 ' + index + ' 项', timeoutSeconds: 0 })
    expect(retry).toMatchObject({ status: 'timeout', delegation: { delegationId, status: 'running' } })
    expect(runs[before + 2 + index]!.input.sessionId).toBe(runs[before + index]!.input.sessionId)
    expect(runs[before + 2 + index]!.input.modelId).toBe(runs[before + index]!.input.modelId)
  }
  expect((await call('list_delegations', { includeCompleted: false })).runningCount).toBe(2)
  const waiting = call('wait_for_delegations', { delegationIds: ids })
  finishRun(runs[before + 3]!, '乙已改')
  finishRun(runs[before + 2]!, '甲已改')
  const result = await waiting
  expect(result.allSucceeded).toBe(true)
  expect(result.delegations.map(item => item.resultSummary)).toEqual(['甲已改', '乙已改'])
  expect(runs.length - before).toBe(4)
})

test('等齐不能掩盖未启动项、执行失败或取消，空批次也不会等待其他任务', async () => {
  const { call } = fixture({ chatMode: 'fusion', delegationPolicy: { ultraMode: true, fusionWorker: worker } })
  const rejected = { task: '替换锁定的模型', ...main }
  const partial = call('delegate_agents', { items: [rejected, { task: '有效' }], waitForCompletion: true })
  const valid = runs.at(-1)!
  const empty = await call('delegate_agents', { items: [rejected], waitForCompletion: true, timeoutSeconds: 0 })
  expect(empty).toMatchObject({
    status: 'not_started', createdCount: 0, failedCount: 1, failures: [{ index: 0 }],
    delegations: [], succeededCount: 0, allSucceeded: false,
  })
  finishRun(valid, '完成')
  expect(await partial).toMatchObject({
    status: 'completed', allSucceeded: false, succeededCount: 1, createdCount: 1,
    failures: [{ index: 0 }], failedCount: 1, executionFailedCount: 0,
  })
  const failed = call('delegate_agents', { items: [{ task: '失败' }, { task: '中止' }], waitForCompletion: true })
  finishRun(runs.at(-2)!, '错误输出', { resultSubtype: 'error', resultErrors: ['失败原因'] })
  finishRun(runs.at(-1)!, '迟到的答复', { stoppedByUser: true })
  expect(await failed).toMatchObject({
    status: 'completed', allSucceeded: false, completedCount: 2, succeededCount: 0, failedCount: 0,
    executionFailedCount: 1, cancelledCount: 1, delegations: [{ status: 'failed' }, { status: 'cancelled' }],
  })
})

test('取消后返工成功，原批次迟到的重放仍返回首轮状态', async () => {
  const { call, parent } = fixture({ delegationPolicy: { ultraMode: true } })
  const before = runs.length
  const batch = { items: [{ task: '起草' }], waitForCompletion: true }
  const initial = call('delegate_agents', batch, 'first')
  finishRun(runs.at(-1)!, '中途取消', { stoppedByUser: true })
  const original = await initial
  expect(original).toMatchObject({ allSucceeded: false, cancelledCount: 1 })
  const delegationId = original.delegations[0]!.delegationId
  const revised = call('continue_delegation', { delegationId, message: '返工' })
  finishRun(runs.at(-1)!, '已完成返工')
  expect((await revised).delegation.resultSummary).toBe('已完成返工')
  const retry = fixture({ delegationPolicy: { ultraMode: true } }, parent)
  expect(await retry.call('delegate_agents', batch, 'first')).toEqual(original)
  expect(runs.length - before).toBe(2)
})

test('超时或受阻时重放同一批只等待原任务，取消一次等待不干扰另一次', async () => {
  const { call } = fixture({ delegationPolicy: { ultraMode: true } })
  const before = runs.length
  const batch = { items: [{ task: '等待审批' }], waitForCompletion: true }
  const controller = new AbortController()
  controller.abort(new Error('未启动即取消'))
  await expect(call('delegate_agents', batch, 'cancel', controller.signal)).rejects.toThrow('未启动即取消')
  expect(runs).toHaveLength(before)
  const initial = await call('delegate_agents', { ...batch, timeoutSeconds: 0.005 }, 'repeat')
  expect(initial).toMatchObject({ status: 'timeout', runningCount: 1, allSucceeded: false })
  const { childSessionId: sessionId, delegationId } = initial.delegations[0]!
  const waiting = call('delegate_agents', batch, 'repeat')
  const request = { sessionId, requestId: 'permission', toolName: 'Bash', toolInput: {}, description: '执行', dangerLevel: 'normal' as const }
  bus.emit(sessionId, { kind: 'proma_event', event: { type: 'permission_request', request } })
  expect(await waiting).toMatchObject({
    status: 'blocked', runningCount: 1, allSucceeded: false,
    delegations: [{ delegationId, pendingBlockedEvents: [{ type: 'permission' }] }],
  })
  bus.emit(sessionId, { kind: 'proma_event', event: { type: 'permission_resolved', requestId: request.requestId, behavior: 'allow' } })
  const stop = new AbortController()
  const interrupted = call('delegate_agents', batch, 'repeat', stop.signal)
  const replay = call('delegate_agents', batch, 'repeat')
  stop.abort(new Error('仅取消等待'))
  await expect(interrupted).rejects.toThrow('仅取消等待')
  finishRun(runs[before]!, '审批后完成')
  const result = await replay
  expect(result).toMatchObject({ status: 'completed', allSucceeded: true, delegations: [{ delegationId, resultSummary: '审批后完成' }] })
  expect(await call('delegate_agents', batch, 'repeat')).toEqual(result)
  expect(await call('wait_for_delegations')).toMatchObject({ status: 'completed', succeededCount: 1 })
  expect(runs.length - before).toBe(1)
})

test('Ultra 与 Fusion 收取当前轮次的工具事实，普通模式不带字段，续做清空上轮结果且不改变聚合状态', async () => {
  const ultra = fixture({ delegationPolicy: { ultraMode: true } })
  const plain = fixture({ chatMode: 'build', delegationPolicy: { ultraMode: false } }, ultra.parent)
  const fusion = fixture({ chatMode: 'fusion', delegationPolicy: { ultraMode: false } }, ultra.parent)
  const before = readTranscript.mock.calls.length
  const { delegationId, childSessionId } = (await ultra.call('delegate_agent', { task: '修复导出' })).delegation
  const query = { delegationIds: [delegationId] }
  const history = transcripts.get(childSessionId)!
  history.push(...toolPair('Write', { file_path: 'private/export.ts' }), ...toolPair('Bash', { command: 'bun test' }, true))
  finishRun(runs.at(-1)!, '已完成')
  const collected = await ultra.call('wait_for_delegations')
  expect(collected).toMatchObject({ succeededCount: 1, allSucceeded: true, delegations: [{
    status: 'completed', resultSummary: '已完成',
    workEvidence: { writes: 1, sourceWrites: 1, failedWrites: 0, checksAfterWrite: 1, failedChecksAfterWrite: 1 },
  }] })
  const get = fusion.tools.find(tool => tool.name === 'mcp__collaboration__get_delegation_results')!
  const wrapped = await get.execute(randomUUID(), query)
  expect(wrapped.details.delegations).toEqual(collected.delegations)
  expect(JSON.parse(wrapped.content[0]!.text)).toEqual(JSON.parse(JSON.stringify(wrapped.details)))
  expect(wrapped.content[0]!.text).not.toMatch(/仅限子会话|private|bun test/)
  for (const action of ['list_delegations', 'get_delegation_results', 'wait_for_delegations']) {
    expect((await plain.call(action, query)).delegations[0]).not.toHaveProperty('workEvidence')
  }
  expect(readTranscript.mock.calls.length).toBe(before)
  await expect(fixture({ delegationPolicy: { ultraMode: true } }).call('get_delegation_results', query)).rejects.toThrow('不属于')
  const next = fusion.call('continue_delegation', { delegationId, message: '按失败用例返工' })
  expect((await ultra.call('get_delegation_results', query)).delegations[0]).not.toHaveProperty('workEvidence')
  history.push(...toolPair('Edit', { file_path: 'private/export.ts' }, true))
  finishRun(runs.at(-1)!, '已完成', {}, true)
  const failedWrite = (await next).delegation
  expect(failedWrite.workEvidence).toMatchObject({ writes: 0, sourceWrites: 0, failedWrites: 1, checksAfterWrite: 0 })
  const readBack = await ultra.tools.find(item => item.name.endsWith('__wait_for_delegations'))!.execute(randomUUID(), query)
  expect(readBack.details.delegations[0]).toEqual(failedWrite)
  expect(JSON.parse(readBack.content[0]!.text)).toEqual(JSON.parse(JSON.stringify(readBack.details)))
  expect(readTranscript.mock.calls.length).toBe(before + 1)
  const noTools = ultra.call('continue_delegation', { delegationId, message: '只概括当前阻塞' })
  finishRun(runs.at(-1)!, '暂不可写')
  expect((await noTools).delegation).not.toHaveProperty('workEvidence')
})

test('同一续跑重放只启动一次，等候可分别取消，旧运行的迟到回调无法结束新一轮', async () => {
  const { call, parent } = fixture()
  const start = await call('delegate_agent', { task: '起草' }, 'first')
  const { delegationId, childSessionId } = start.delegation
  const first = runs.at(-1)!
  finishRun(first, '初稿')
  const child = sessions.get(childSessionId)!
  expect(child.delegationUserMessageUuid).toBe(first.input.userMessageUuid)
  expect(child.delegationUserMessageUuid).toBeTruthy()
  Object.assign(child, { ultraMode: true, persistentMode: true, chatMode: 'fusion', reasoningLevel: 'low' })
  const next = fixture({ delegationPolicy: { ultraMode: true } }, parent)
  expect((await next.call('set_delegation_thinking_level', { delegationId, thinkingLevel: 'off' })).thinkingLevel).toBe('max')
  child.reasoningLevel = 'low'
  parent.chatMode = 'plan'
  const before = runs.length
  const args = { delegationId, message: '返工' }
  const controller = new AbortController()
  const aborted = next.call('continue_delegation', args, 'again', controller.signal)
  const waiting = next.call('continue_delegation', args, 'again')
  controller.abort(new Error('仅取消等待'))
  await expect(aborted).rejects.toThrow('仅取消等待')
  expect(runs.length - before).toBe(1)
  expect(child).toMatchObject({ chatMode: 'plan', permissionMode: 'plan', ultraMode: false, persistentMode: false, reasoningLevel: 'max' })
  expect(runs.at(-1)!.input.permissionModeOverride).toBe('plan')
  expect(child.delegationUserMessageUuid).toBe(runs.at(-1)!.input.userMessageUuid)
  expect(child.delegationUserMessageUuid).not.toBe(first.input.userMessageUuid)
  first.callbacks.onComplete([], { stoppedByUser: true })
  expect((await next.call('wait_for_delegations', { timeoutSeconds: 0 })).status).toBe('timeout')
  await expect(next.call('continue_delegation', args)).rejects.toThrow('运行中')
  finishRun(runs.at(-1)!, '终稿', { resultSubtype: 'success' }, true)
  expect((await waiting).delegation).toMatchObject({ status: 'completed', resultSummary: '终稿' })
  expect((await next.call('continue_delegation', args, 'again')).delegation.resultSummary).toBe('终稿')
  expect(runs.length - before).toBe(1)
})

test('阻塞立即唤醒等待，权限和计划必须由用户处理，其他父会话不可读写', async () => {
  const { call } = fixture()
  const { delegationId, childSessionId: sessionId } = (await call('delegate_agent', { task: '协作' })).delegation
  const wait = call('wait_for_delegations', { timeoutSeconds: 1 })
  const request = { sessionId, requestId: 'approve', toolName: 'Bash', toolInput: {}, description: '执行', dangerLevel: 'normal' as const }
  bus.emit(sessionId, { kind: 'proma_event', event: { type: 'permission_request', request } })
  const result = await wait
  expect(result).toMatchObject({ status: 'blocked', runningCount: 1 })
  const blockedEventId = result.delegations[0]!.pendingBlockedEvents[0]!.id
  const foreign = fixture()
  await expect(foreign.call('wait_for_delegations', { delegationIds: [delegationId] })).rejects.toThrow('不属于')
  await expect(foreign.call('answer_delegation_question', { delegationId, blockedEventId })).rejects.toThrow('不属于')
  await expect(call('answer_delegation_question', { delegationId: 'other', blockedEventId })).rejects.toThrow('不属于')
  await expect(call('answer_delegation_question', { delegationId, blockedEventId, permissionBehavior: 'allow' })).rejects.toThrow('不得代为授权')
  await expect(call('answer_delegation_question', { delegationId, blockedEventId })).rejects.toThrow('不得代为授权')
  bus.emit(sessionId, { kind: 'proma_event', event: { type: 'permission_resolved', requestId: request.requestId, behavior: 'allow' } })
  expect((await call('wait_for_delegations', { timeoutSeconds: 0 })).status).toBe('timeout')
  bus.emit(sessionId, { kind: 'proma_event', event: { type: 'exit_plan_mode_request', request: { ...request, allowedPrompts: [] } } })
  const plan = await call('wait_for_delegations', { timeoutSeconds: 0 })
  expect(plan.delegations[0]!.pendingBlockedEvents[0]!.type).toBe('exit_plan')
  bus.emit(sessionId, { kind: 'proma_event', event: { type: 'exit_plan_mode_resolved', requestId: request.requestId } })
  finishRun(runs.at(-1)!, '计划')
  const again = call('continue_delegation', { delegationId, message: '继续', timeoutSeconds: 1 })
  bus.emit(sessionId, { kind: 'proma_event', event: { type: 'ask_user_request', request: { ...request, questions: [{ question: '问题', options: [] }] } } })
  expect((await again).status).toBe('blocked')
  const stoppedResult = await call('stop_delegation', { delegationId }, 'stop-once')
  expect(stoppedResult).toMatchObject({ stopped: true, delegation: { status: 'cancelled', pendingBlockedEvents: [] } })
  expect((await call('stop_delegation', { delegationId })).stopped).toBe(false)
  expect(stopped.filter((id) => id === sessionId)).toHaveLength(1)
  finishRun(runs.at(-1)!, '迟到文本')
  expect((await call('wait_for_delegations')).delegations[0]!.status).toBe('cancelled')
  const continuation = call('continue_delegation', { delegationId, message: '新一轮', timeoutSeconds: 1 })
  await call('stop_delegation', { delegationId }, 'stop-once')
  expect(stopped.filter((id) => id === sessionId)).toHaveLength(1)
  finishRun(runs.at(-1)!, '新一轮答复')
  expect((await continuation).delegation.status).toBe('completed')
})

test('等待 any 去重并在满足时返回，失败和取消不冒充成功，保存失败仍唤醒所有等待', async () => {
  const { call } = fixture()
  const start = runs.length
  const batch = await call('delegate_agents', { items: [{ task: 'a' }, { task: 'b' }, { task: 'c' }] })
  const ids = batch.delegations.map((item) => item.delegationId)
  const any = call('wait_for_delegations', { delegationIds: [...ids, ids[0]], mode: 'any', timeoutSeconds: 1 })
  const all = call('wait_for_delegations', { timeoutSeconds: 1 })
  finishRun(runs[start]!, '部分结果', { stoppedByUser: true })
  expect(await any).toMatchObject({ status: 'completed', runningCount: 2, completedCount: 1, succeededCount: 0, allSucceeded: false })
  finishRun(runs[start + 1]!, '错误输出', { resultSubtype: 'error', resultErrors: ['失败原因'] })
  const lost = runs[start + 2]!
  cannotSave.add(lost.input.sessionId)
  const failedNotices: string[] = []
  const unsubscribe = bus.on((_sessionId, payload) => {
    if (payload.kind === 'proma_event' && payload.event.type === 'delegation_settled' &&
      payload.event.childSessionId === lost.input.sessionId) failedNotices.push(payload.event.run.status)
  })
  try {
    finishRun(lost, '成功但未能落盘')
    expect(failedNotices).toEqual(['failed'])
  } finally {
    unsubscribe()
    cannotSave.clear()
  }
  const result = await all
  expect(result).toMatchObject({
    status: 'completed', completedCount: 3, succeededCount: 0, failedCount: 2, cancelledCount: 1, allSucceeded: false,
  })
  expect(result.delegations.map((item) => item.status)).toEqual(['cancelled', 'failed', 'failed'])
  expect(result.delegations[1]!.error).toBe('失败原因')
  expect(result.delegations[2]!.error).toContain('模拟写入失败')
})

test('批量恢复只读一次索引，保留请求顺序和重复项，按所属父会话取最近一份，后续调用重查', async () => {
  const { call, parent } = fixture({ delegationPolicy: { ultraMode: true } })
  const first = randomUUID()
  const second = randomUUID()
  const other = randomUUID()
  const restore = (id: string, answer: string, updatedAt: number, parentSessionId = parent.id) => {
    const child = createSession(answer, worker.channelId, 'project', worker.modelId)
    Object.assign(child, {
      parentSessionId, sourceDelegationId: id, updatedAt, delegationStatus: 'completed', delegationUserMessageUuid: id,
    })
    transcripts.set(child.id, [
      { type: 'user', parent_tool_use_id: null, uuid: id, message: { content: [{ type: 'text', text: '核验' }] } },
      { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: answer }] } },
    ])
    return child
  }
  restore(first, '旧稿', 1)
  const current = restore(first, '新稿', 3)
  restore(second, '另一项', 2)
  restore(first, '其他会话的内容', 4, other)
  const request = { delegationIds: [second, first, second] }
  const before = indexReads
  const reads = readTranscript.mock.calls.length
  const lookup = await call('get_delegation_results', request)
  expect(indexReads - before).toBe(1)
  expect(readTranscript.mock.calls.length - reads).toBe(2)
  expect(lookup.delegations.map(row => row.resultSummary)).toEqual(['另一项', '新稿', '另一项'])
  const waited = await call('wait_for_delegations', request)
  expect(indexReads - before).toBe(2)
  expect(waited.delegations.map(row => row.resultSummary)).toEqual(['另一项', '新稿'])
  current.parentSessionId = other
  expect((await call('get_delegation_results', request)).delegations[1]!.resultSummary).toBe('旧稿')
  await expect(fixture().call('wait_for_delegations', request)).rejects.toThrow('未找到')
})

test('只查正在执行的委派不排序历史会话，重启遗留的 running 仍只能算中断', async () => {
  const { call, parent } = fixture({ delegationPolicy: { ultraMode: true } })
  const old = createSession('旧会话', main.channelId, 'project', main.modelId)
  Object.assign(old, { parentSessionId: parent.id, sourceDelegationId: randomUUID(), delegationStatus: 'running' })
  const start = indexReads
  const active = await call('delegate_agents', { items: [{ task: '新任务' }] })
  const query = { includeCompleted: false }
  const result = await call('list_delegations', query)
  expect(result.delegations.map(item => item.delegationId)).toEqual([active.delegations[0]!.delegationId])
  finishRun(runs.at(-1)!, '完成')
  expect((await call('list_delegations', query)).delegations).toEqual([])
  expect(indexReads).toBe(start)
  const all = await call('list_delegations')
  expect(all.delegations.map(item => item.status)).toEqual(['completed', 'interrupted'])
  expect(indexReads - start).toBe(1)
})

test('重启后只回传指定返工轮，直接打开子会话新增的问答或回退前的旧答复不串入', async () => {
  const { parent, call } = fixture()
  const enhanced = fixture({ delegationPolicy: { ultraMode: true } }, parent)
  const child = createSession('返工', worker.channelId, 'project', worker.modelId)
  const delegationId = randomUUID()
  Object.assign(child, {
    parentSessionId: parent.id, sourceDelegationId: delegationId, delegationStatus: 'completed', delegationUserMessageUuid: 'revision',
  })
  const turn = (uuid: string, text: string): SDKMessage[] => [
    { type: 'user', uuid, parent_tool_use_id: null, message: { content: [{ type: 'text', text: uuid }] } },
    { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text }] } },
  ]
  const draft = turn('draft', '初稿')
  const revision = turn('revision', '返工终稿')
  const privateTurn = turn('private', '独立问答内容')
  draft.splice(1, 0, ...toolPair('Write', {}, true))
  revision.splice(1, 0, ...toolPair('Edit', {}), ...toolPair('Bash', { command: 'bun test' }))
  privateTurn.splice(1, 0, ...toolPair('Write', {}), ...toolPair('Bash', { command: 'bun test' }, true))
  const read = async () => (await call('get_delegation_results', { delegationIds: [delegationId] })).delegations[0]!
  transcripts.set(child.id, [...draft, ...revision, ...privateTurn])
  expect(await read()).toMatchObject({ status: 'completed', resultSummary: '返工终稿' })
  expect(await read()).not.toHaveProperty('workEvidence')
  const before = readTranscript.mock.calls.length
  for (const action of ['get_delegation_results', 'wait_for_delegations']) {
    const received = await enhanced.call(action, { delegationIds: [delegationId] })
    expect(received.delegations[0]).toMatchObject({
      status: 'completed', resultSummary: '返工终稿',
      workEvidence: { writes: 1, failedWrites: 0, checksAfterWrite: 1, failedChecksAfterWrite: 0 },
    })
  }
  expect(readTranscript.mock.calls.length).toBe(before + 2)
  for (const remaining of [[], revision.slice(0, 1)]) {
    transcripts.set(child.id, [...draft, ...remaining, ...privateTurn])
    const result = await read()
    expect(result.status).toBe('failed')
    expect(result.error).toContain('不能回传')
    expect(result.resultSummary).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain('独立问答内容')
  }
})

test('重启恢复严格校验原归属和执行模型，拒绝修改旧任务；残存 running 按中断处理', async () => {
  const { parent, call } = fixture({ chatMode: 'fusion', delegationPolicy: { ultraMode: true, fusionWorker: worker } })
  const session = createSession('已存档', main.channelId, 'project', main.modelId)
  const delegationId = randomUUID()
  Object.assign(session, { sourceDelegationId: delegationId, delegationStatus: 'running' })
  const followUp = { delegationId, message: '恢复', timeoutSeconds: 0 }
  const before = runs.length
  await expect(call('continue_delegation', followUp)).rejects.toThrow('不属于')
  await expect(call('wait_for_delegations', { delegationIds: [delegationId] })).rejects.toThrow('未找到')
  session.parentSessionId = parent.id
  expect((await call('wait_for_delegations', { delegationIds: [delegationId] })).delegations[0]!.status).toBe('interrupted')
  const unchanged = { ...session }
  await expect(call('continue_delegation', followUp)).rejects.toThrow('另派新任务')
  await expect(call('set_delegation_thinking_level', { delegationId, thinkingLevel: 'max' })).rejects.toThrow('另派新任务')
  expect(session).toEqual(unchanged)
  expect(runs).toHaveLength(before)
  Object.assign(session, worker, { chatMode: 'plan', permissionMode: 'bypassPermissions' })
  expect((await call('continue_delegation', followUp)).status).toBe('timeout')
  expect(runs.at(-1)!.input).toMatchObject({ ...worker, permissionModeOverride: 'plan', sessionId: session.id })
  finishRun(runs.at(-1)!, '')
  expect((await call('wait_for_delegations')).delegations[0]!.status).toBe('failed')
})

test('无项目、委派来源残留或构建中途失败时不注入任何协作工具', () => {
  const { parent } = fixture()
  const input = { sessionId: parent.id, workspaceId: 'project', ...main }
  expect(buildPiCollaborationTools(sdk, { ...input, workspaceId: undefined })).toEqual([])
  expect(buildPiCollaborationTools(sdk, { ...input, triggeredBy: 'delegation' })).toEqual([])
  const error = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const broken = { defineTool: () => { throw new Error('注入失败') } } as unknown as typeof sdk
    expect(buildPiCollaborationTools(broken, input)).toEqual([])
    expect(error).toHaveBeenCalledTimes(1)
  } finally {
    error.mockRestore()
  }
  parent.sourceDelegationId = 'legacy-child'
  expect(buildPiCollaborationTools(sdk, input)).toEqual([])
})

test('完成、超时和取消均移除对应的定时器及中止监听', async () => {
  const { call } = fixture()
  await call('delegate_agent', { task: '等待' })
  const controller = new AbortController()
  const signal = controller.signal
  const add = spyOn(signal, 'addEventListener')
  const remove = spyOn(signal, 'removeEventListener')
  const clear = spyOn(globalThis, 'clearTimeout')
  try {
    expect((await call('wait_for_delegations', { timeoutSeconds: 0.005 }, 'timeout', signal)).status).toBe('timeout')
    const pending = call('wait_for_delegations', {}, 'complete', signal)
    finishRun(runs.at(-1)!, '完成')
    expect((await pending).status).toBe('completed')
    await call('delegate_agent', { task: '再次等待' })
    const aborted = call('wait_for_delegations', {}, 'cancel', signal)
    controller.abort(new Error('取消'))
    await expect(aborted).rejects.toThrow('取消')
    expect(add).toHaveBeenCalledTimes(3)
    expect(remove.mock.calls.map((entry) => entry[1])).toEqual(add.mock.calls.map((entry) => entry[1]))
    expect(clear).toHaveBeenCalledTimes(3)
    finishRun(runs.at(-1)!, '完成')
    expect(clear).toHaveBeenCalledTimes(3)
  } finally {
    add.mockRestore()
    remove.mockRestore()
    clear.mockRestore()
  }
})


test('停止只联动该父运行启动的并行任务和续跑，取消等待或迟到回调不会误停别的运行', async () => {
  const owner = fixture({ parentRun: { generation: 10, permissionMode: () => 'bypassPermissions' } })
  const first = (await owner.call('delegate_agent', { task: '初稿' })).delegation
  finishRun(runs.at(-1)!, '第一版')
  const follow = owner.call('continue_delegation', { delegationId: first.delegationId, message: '改稿' })
  const revised = runs.at(-1)!
  const batch = await owner.call('delegate_agents', { items: [{ task: '第二部分' }, { task: '第三部分' }] })
  const parallel = runs.slice(-2)
  const sameParent = fixture({ parentRun: { generation: 11, permissionMode: () => 'bypassPermissions' } }, owner.parent)
  await sameParent.call('delegate_agent', { task: '另一轮' })
  const independent = fixture({ parentRun: { generation: 10, permissionMode: () => 'bypassPermissions' } })
  await independent.call('delegate_agent', { task: '不同会话' })
  const others = runs.slice(-2)
  const before = stopped.length
  expect((await owner.call('wait_for_delegations', { timeoutSeconds: 0 })).status).toBe('timeout')
  expect(stopped).toHaveLength(before)
  stopDelegationsForRun(owner.parent.id, 10)
  stopDelegationsForRun(owner.parent.id, 10)
  expect(stopped.slice(before).sort()).toEqual([first.childSessionId, ...batch.delegations.map(d => d.childSessionId)].sort())
  expect((await follow).delegation.status).toBe('cancelled')
  for (const run of [revised, ...parallel]) {
    finishRun(run, '迟到的答复')
    expect(sessions.get(run.input.sessionId)?.delegationStatus).toBe('cancelled')
  }
  for (const run of others) {
    expect(sessions.get(run.input.sessionId)?.delegationStatus).toBe('running')
    finishRun(run, '独立任务继续')
  }
})

test('计划获批后本轮新委派读取实时权限，撤回和明确只读任务仍受限，父会话结束不能再启动', async () => {
  let permission: 'plan' | 'bypassPermissions' | undefined = 'plan'
  const { call, parent } = fixture({ chatMode: 'plan', parentRun: { generation: 1, permissionMode: () => permission } })
  parent.chatMode = 'plan'
  const dispatch = async (expected: 'plan' | 'bypassPermissions', explicitPlan = false) => {
    await call('delegate_agent', { task: '测试权限', ...(explicitPlan && { permissionMode: 'plan' }) })
    expect(runs.at(-1)!.input.permissionModeOverride).toBe(expected)
    finishRun(runs.at(-1)!, '已完成')
  }
  await dispatch('plan')
  permission = 'bypassPermissions'
  await dispatch('plan')
  parent.chatMode = 'build'
  parent.permissionMode = 'bypassPermissions'
  await dispatch('bypassPermissions')
  await dispatch('plan', true)
  permission = 'plan'
  await dispatch('plan')
  permission = undefined
  await expect(call('delegate_agent', { task: '迟到请求' })).rejects.toThrow('本轮已结束')
})

test('子任务提问后，回答返回最新状态并解除本项阻塞', async () => {
  const { askUserService } = await import('./agent-ask-user-service')
  const { call } = fixture()
  const { delegationId, childSessionId } = (await call('delegate_agent', { task: '核对材料' })).delegation
  const controller = new AbortController()
  const reply = askUserService.handleAskUserQuestion(childSessionId, {
    questions: [{ question: '已提供哪个文件？', header: '材料', options: [{ label: 'A' }, { label: 'B' }] }],
  }, controller.signal, request => bus.emit(childSessionId, { kind: 'proma_event', event: { type: 'ask_user_request', request } }))
  const wait = await call('wait_for_delegations', { timeoutSeconds: 0 })
  expect(wait.status).toBe('blocked')
  const blockedEventId = wait.delegations[0]!.pendingBlockedEvents[0]!.id
  const answer = await call('answer_delegation_question', { delegationId, blockedEventId, answers: { '已提供哪个文件？': 'A' } })
  expect(answer).toMatchObject({ answered: true, delegation: { delegationId, status: 'running', pendingBlockedEvents: [] } })
  expect((await reply).behavior).toBe('allow')
  finishRun(runs.at(-1)!, '核对完成')
})
