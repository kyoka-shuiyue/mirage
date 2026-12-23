import { expect, mock, spyOn, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import type { AgentMessage, AgentSendInput, AgentSessionMeta, SDKMessage } from '@proma/shared'
import type { DelegationWorkEvidence } from './agent-collaboration-evidence'
import { AgentEventBus } from './agent-event-bus'
import { setAgentStopper, setHeadlessAgentRunner, type HeadlessAgentRunCallbacks } from './agent-headless-runner-registry'

const sessions = new Map<string, AgentSessionMeta>()
const transcripts = new Map<string, SDKMessage[]>()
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
  listAgentSessions: () => [...sessions.values()],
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
  execute: (id: string, input: object, signal?: AbortSignal) => Promise<{ details: Result; content: Array<{ text: string }> }>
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
  expect((await ultra.call('wait_for_delegations', query)).delegations[0]).toEqual(failedWrite)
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
  cannotSave.add(runs[start + 2]!.input.sessionId)
  finishRun(runs[start + 2]!, '成功但未能落盘')
  const result = await all
  expect(result).toMatchObject({
    status: 'completed', completedCount: 3, succeededCount: 0, failedCount: 2, cancelledCount: 1, allSucceeded: false,
  })
  expect(result.delegations.map((item) => item.status)).toEqual(['cancelled', 'failed', 'failed'])
  expect(result.delegations[1]!.error).toBe('失败原因')
  expect(result.delegations[2]!.error).toContain('模拟写入失败')
  cannotSave.clear()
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
