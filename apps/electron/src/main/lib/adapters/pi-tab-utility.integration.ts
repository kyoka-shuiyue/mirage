import { describe, expect, mock, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import sharp from 'sharp'
import {
  AGENT_RUNTIME_METHODS as rpc, AGENT_RUNTIME_PROTOCOL_VERSION as protocolVersion,
  createAgentRuntimeRequest, createAgentRuntimeResponse, serializeAgentRuntimeError,
  type AgentRuntimeEnvelope, type AgentRuntimeEvent, type AgentRuntimeRequest,
} from '@proma/shared'
import type { PiAgentQueryOptions } from './pi-agent-adapter'
import type { TabConsult } from './pi-tab-review'
import type { TabReviewMaterial } from '../tab-review-material'

// 截获每次 query 自己注册的 handler，不能绕过它直接调适配器的 handleRuntimeRequest。
const clients: OfflineClient[] = []
class OfflineClient {
  handle!: (request: AgentRuntimeRequest) => Promise<unknown>
  emit!: (event: AgentRuntimeEvent) => void
  start!: { queryId: string; input: PiAgentQueryOptions }
  stopped = false

  constructor() { clients.push(this) }
  setRequestHandler(handler: OfflineClient['handle']) { this.handle = handler }
  onEvent(listener: OfflineClient['emit']) {
    this.emit = listener
    return () => { this.emit = () => {} }
  }
  async call(method: string, payload: OfflineClient['start']) {
    if (method === rpc.QUERY_START) this.start = structuredClone(payload)
    return { accepted: true, completed: true }
  }
  async stop() { this.stopped = true }
  get context() { return { sessionId: this.start.input.sessionId, queryId: this.start.queryId } }
  review(prompt: unknown = '检查结果', material?: unknown) {
    return createAgentRuntimeRequest(rpc.CAPABILITY_TAB_REVIEW, { ...this.context, prompt, ...(material !== undefined && { material }) }, this.context)
  }
  async send(request: AgentRuntimeRequest) { return this.handle(request) }
  event(method: string, payload: unknown = {}) {
    this.emit({ protocolVersion, bootId: 'offline', kind: 'event', method, ...this.context, payload })
  }
}
mock.module('../agent-runtime-client', () => ({ AgentRuntimeClient: OfflineClient }))
const { PiUtilityAdapter } = await import('./pi-utility-adapter')

const completion = { task: '离线检查', auto: false, suggest: true, consult: true }
function begin(adapter: InstanceType<typeof PiUtilityAdapter>, consultTab?: TabConsult, overrides: Partial<PiAgentQueryOptions> = {}) {
  const input: PiAgentQueryOptions = {
    sessionId: 'session', prompt: '离线测试', apiKey: '', provider: 'openai', permissionMode: 'bypassPermissions',
    systemPrompt: '', piAgentDir: '', piSessionDir: '', tabCompletion: completion, consultTab,
    abortSignal: new AbortController().signal, onModelResolved: () => {}, ...overrides,
  }
  const iterator = adapter.query(input)[Symbol.asyncIterator]()
  const done = iterator.next()
  const client = clients.at(-1)!
  async function finish() {
    client.event(rpc.EVENT_QUERY_END)
    expect((await done).done).toBe(true)
    expect(client.stopped).toBe(true)
  }
  return { client, iterator, done, finish }
}

describe('主进程的 Tab 复核边界', () => {
  test('开始时允许自动，真正接续前重新核对开关、委派归属和停止状态，不能通过回包改变配置', async () => {
    let enabled = true
    const adapter = new PiUtilityAdapter()
    const { client, finish } = begin(adapter, undefined, {
      tabCompletion: { ...completion, auto: true, consult: false },
      canContinueTab: () => enabled,
    })
    expect(client.start.input).not.toHaveProperty('canContinueTab')
    const request = createAgentRuntimeRequest(rpc.CAPABILITY_TAB_CAN_CONTINUE, client.context, client.context)
    expect(await client.send(request)).toBe(true)
    expect(await client.send({ ...request, sessionId: 'other' })).toBe(false)
    enabled = false
    expect(await client.send({ ...request, payload: { ...client.context, auto: true } })).toBe(false)
    enabled = true
    adapter.abort('session')
    expect(await client.send(request)).toBe(false)
    await finish()
  })
  test('同一会话有两个 query 时，外层或载荷串轮均拒绝，内外会话不符均不咨询', async () => {
    const adapter = new PiUtilityAdapter()
    const consult = mock(async () => '已核验')
    const first = begin(adapter, consult)
    const second = begin(adapter, consult)
    const request = first.client.review()
    const other = second.client.review()
    expect(request.queryId).not.toBe(other.queryId)
    for (const invalid of [
      { ...request, queryId: other.queryId }, { ...request, payload: other.payload },
      { ...request, queryId: undefined }, { ...request, payload: undefined }, other,
    ]) await expect(first.client.send(invalid)).rejects.toThrow('不匹配')
    for (const invalid of [
      { ...request, sessionId: 'other' },
      { ...request, payload: { ...request.payload, sessionId: 'other' } },
      { ...request, sessionId: undefined },
    ]) expect(await first.client.send(invalid)).toBeNull()
    expect(consult).not.toHaveBeenCalled()
    await first.finish()
    await expect(first.client.send(request)).rejects.toThrow('No active Agent query')
    expect(await second.client.send(other)).toBe('已核验')
    await second.finish()
  })

  test('未设置、选本地检查或缺少回调时，不调用复核模型', async () => {
    const adapter = new PiUtilityAdapter()
    const consult = mock(async () => '不应到达')
    for (const job of [
      begin(adapter, consult, { tabCompletion: undefined }),
      begin(adapter, consult, { tabCompletion: { ...completion, consult: false } }),
      begin(adapter),
    ]) {
      expect(await job.client.send(job.client.review())).toBeNull()
      await job.finish()
    }
    expect(consult).not.toHaveBeenCalled()
  })

  test('成品材料必须由主进程预先授权。子进程不能自行开启或传递私密字段', async () => {
    const adapter = new PiUtilityAdapter()
    const received: (TabReviewMaterial | undefined)[] = []
    const consult: TabConsult = async (_prompt, _signal, sample) => {
      received.push(sample)
      return '仅查看本轮成品'
    }
    const material = { text: '成品就绪，但末图无小标题。' }
    const denied = begin(adapter, consult)
    const forged = denied.client.review('复核', material)
    expect(await denied.client.send({ ...forged, payload: { ...forged.payload, shareArtifacts: true } })).toBeNull()
    await denied.finish()
    const job = begin(adapter, consult, { tabCompletion: { ...completion, shareArtifacts: true } })
    for (const invalid of [null, {}, [material], { ...material, file: 'report' }, { text: 'file:///private' },
      { text: 'secret=value' }, { images: [{ mimeType: 'image/png', data: 'not-a-png' }] }]) {
      expect(await job.client.send(job.client.review('复核', invalid))).toBeNull()
    }
    expect(received).toHaveLength(0)
    expect(await job.client.send(job.client.review('复核', material))).toBe('仅查看本轮成品')
    expect(received).toEqual([material])
    await job.finish()
  })

  test('Persistent 满三次后按次复查自动接续授权，最多二十次，子进程不能伪造自动开关', async () => {
    let enabled = true
    const consult = mock(async () => '已复核')
    const auto = { ...completion, auto: true }
    const adapter = new PiUtilityAdapter()
    const plain = begin(adapter, consult, { tabCompletion: auto })
    for (let i = 0; i < 3; i++) expect(await plain.client.send(plain.client.review())).toBe('已复核')
    expect(await plain.client.send(plain.client.review())).toBeNull()
    await plain.finish()
    const guard = mock(() => enabled)
    const run = begin(adapter, consult, { tabCompletion: auto, canContinueTab: guard })
    for (let i = 0; i < 20; i++) expect(await run.client.send(run.client.review())).toBe('已复核')
    expect(await run.client.send(run.client.review())).toBeNull()
    expect(guard).toHaveBeenCalledTimes(17)
    await run.finish()
    const revoked = begin(adapter, consult, { tabCompletion: auto, canContinueTab: guard })
    for (let i = 0; i < 3; i++) expect(await revoked.client.send(revoked.client.review())).toBe('已复核')
    enabled = false
    const request = revoked.client.review()
    expect(await revoked.client.send({ ...request, payload: { ...request.payload, auto: true } })).toBeNull()
    expect(consult).toHaveBeenCalledTimes(26)
    await revoked.finish()
  })

  test('扩展咨询等待本轮自动授权时取消，不会再调模型', async () => {
    const pending = Promise.withResolvers<boolean>()
    const adapter = new PiUtilityAdapter()
    const consult = mock(async () => '已复核')
    const { client, finish } = begin(adapter, consult, {
      tabCompletion: { ...completion, auto: true }, canContinueTab: () => pending.promise,
    })
    for (let i = 0; i < 3; i++) await client.send(client.review())
    const request = client.review()
    const response = client.send(request)
    await client.send(createAgentRuntimeRequest(rpc.CAPABILITY_CANCEL, { requestId: request.requestId }, client.context))
    pending.resolve(true)
    expect(await response).toBeNull()
    expect(consult).toHaveBeenCalledTimes(3)
    await finish()
  })

  test('无效提示不计入额度，允许 6000 字，失败也占用本轮三次上限', async () => {
    const prompts: string[] = []
    const { client, finish } = begin(new PiUtilityAdapter(), async prompt => {
      prompts.push(prompt)
      if (prompt === '失败') throw new Error('复核服务不可用')
      return '收到'
    })
    for (const prompt of [null, {}, 0, '', ' \t\n', '字'.repeat(6001)]) {
      expect(await client.send(client.review(prompt))).toBeNull()
    }
    const limit = '字'.repeat(6000)
    expect(await client.send(client.review(limit))).toBe('收到')
    await expect(client.send(client.review('失败'))).rejects.toThrow('复核服务不可用')
    expect(await client.send(client.review('第三次'))).toBe('收到')
    expect(await client.send(client.review('第四次'))).toBeNull()
    expect(prompts).toEqual([limit, '失败', '第三次'])
    await finish()
  })

  test('取消只影响自己的请求，另一个 query 不能用相同 requestId 取消，迟到答案作废', async () => {
    const adapter = new PiUtilityAdapter()
    const reply = Promise.withResolvers<string>()
    const signals: AbortSignal[] = []
    const job = begin(adapter, async (_, signal) => { signals.push(signal); return reply.promise })
    const other = begin(adapter)
    const request = job.client.review()
    const first = job.client.send(request)
    const second = job.client.send(job.client.review())
    const cancel = (client: OfflineClient) => client.send(createAgentRuntimeRequest(
      rpc.CAPABILITY_CANCEL, { requestId: request.requestId }, client.context,
    ))
    await cancel(other.client)
    expect(signals.map(signal => signal.aborted)).toEqual([false, false])
    await cancel(job.client)
    expect(signals.map(signal => signal.aborted)).toEqual([true, false])
    reply.resolve('迟到答复')
    expect(await first).toBeNull()
    expect(await second).toBe('迟到答复')
    await job.finish()
    await other.finish()
  })

  test('缺失或重复的 requestId 不占额度，也不覆盖在途请求的取消控制器', async () => {
    const reply = Promise.withResolvers<string>()
    const signals: AbortSignal[] = []
    const { client, finish } = begin(new PiUtilityAdapter(), async (_, signal) => { signals.push(signal); return reply.promise })
    const request = client.review()
    const first = client.send(request)
    const duplicate = client.send(request)
    await client.send(createAgentRuntimeRequest(rpc.CAPABILITY_CANCEL, { requestId: request.requestId }, client.context))
    reply.resolve('答复')
    expect(signals.map(signal => signal.aborted)).toEqual([true])
    expect(await first).toBeNull()
    expect(await duplicate).toBeNull()
    expect(await client.send(request)).toBeNull()
    expect(await client.send({ ...client.review(), requestId: '' })).toBeNull()
    expect(await client.send(client.review())).toBe('答复')
    expect(await client.send(client.review())).toBe('答复')
    expect(signals).toHaveLength(3)
    await finish()
  })

  test.each(['abort', 'end', 'error'] as const)('%s 后旧消息仍可排空，但立即拒绝新复核并撤回在途复核', async reason => {
    const adapter = new PiUtilityAdapter()
    const reply = Promise.withResolvers<string>()
    const signals: AbortSignal[] = []
    const { client, iterator, done } = begin(adapter, async (_, signal) => { signals.push(signal); return reply.promise })
    // 让生成器停在 yield，明确分开收到终止通知与 finally 清理的时机。
    client.event(rpc.EVENT_QUERY, { message: { text: '首条' } })
    expect((await done).value).toEqual({ text: '首条' })
    client.event(rpc.EVENT_QUERY, { message: { text: '末条' } })
    const first = client.send(client.review())
    if (reason === 'abort') adapter.abort(client.context.sessionId)
    else if (reason === 'end') client.event(rpc.EVENT_QUERY_END)
    else client.event(rpc.EVENT_QUERY_ERROR, { error: { message: '执行失败' } })
    const late = client.send(client.review())
    reply.resolve('过期结果')
    expect(signals.map(signal => signal.aborted)).toEqual([true])
    expect(await first).toBeNull()
    expect(await late).toBeNull()
    if (reason === 'abort') client.event(rpc.EVENT_QUERY_END)
    expect((await iterator.next()).value).toEqual({ text: '末条' })
    if (reason === 'error') await expect(iterator.next()).rejects.toThrow('执行失败')
    else expect((await iterator.next()).done).toBe(true)
  })

  test('已结算的复核 ID 后来被其他服务使用时，排空消息不会误取消其他服务', async () => {
    const gate = Promise.withResolvers<void>()
    const toolSignals: AbortSignal[] = []
    const { client, done, iterator } = begin(new PiUtilityAdapter(), async () => '收到', {
      async canUseTool(_, _input, options) {
        toolSignals.push(options.signal)
        await gate.promise
        return { behavior: 'allow' }
      },
    })
    client.event(rpc.EVENT_QUERY, { message: { text: '待排空' } })
    await done
    const request = client.review()
    expect(await client.send(request)).toBe('收到')
    const tool = client.send({ ...request, method: rpc.CAPABILITY_CAN_USE_TOOL, payload: { ...client.context, toolName: 'Read' } })
    client.event(rpc.EVENT_QUERY_END)
    expect(toolSignals.map(signal => signal.aborted)).toEqual([false])
    gate.resolve()
    expect(await tool).toEqual({ behavior: 'allow' })
    expect((await iterator.next()).done).toBe(true)
  })

  test.each(['abort', 'end', 'error', 'crash'] as const)('%s 后中止在途请求，已结束 query 不再接收答案', async reason => {
    const adapter = new PiUtilityAdapter()
    const reply = Promise.withResolvers<string>()
    const signals: AbortSignal[] = []
    const { client, done, finish } = begin(adapter, async (_, signal) => { signals.push(signal); return reply.promise })
    const result = client.send(client.review())
    if (reason === 'abort' || reason === 'end') {
      if (reason === 'abort') {
        adapter.abort(client.context.sessionId)
        expect(signals[0]?.aborted).toBe(true)
      }
      await finish()
    } else {
      const error = { code: 'fixture.error', message: '运行失败' }
      if (reason === 'crash') client.event(rpc.EVENT_CRASHED, error)
      else client.event(rpc.EVENT_QUERY_ERROR, { error })
      await expect(done).rejects.toThrow(error.message)
    }
    expect(signals[0]?.aborted).toBe(true)
    reply.resolve('已经过期')
    expect(await result).toBeNull()
    await expect(client.send(client.review())).rejects.toThrow('No active Agent query')
  })
})

test('真实 utility 入口只传可克隆参数，重建本轮复核代理，忽略旧启动回包并透传错误、取消', async () => {
  const ready = Promise.withResolvers<PiAgentQueryOptions>()
  const release = Promise.withResolvers<void>()
  mock.module('./pi-agent-adapter', () => ({
    PiAgentAdapter: class {
      async *query(input: PiAgentQueryOptions) {
        ready.resolve(input)
        await release.promise
      }
    },
  }))
  const answer = Promise.withResolvers<string>()
  const signals: AbortSignal[] = []
  const samples: (TabReviewMaterial | undefined)[] = []
  const { client, done } = begin(new PiUtilityAdapter(), async (prompt, signal, material) => {
    signals.push(signal)
    samples.push(material)
    if (prompt === '失败') throw new Error('模型暂不可用')
    if (prompt === '等待') return answer.promise
    return '仅本轮收到'
  }, { tabCompletion: { ...completion, shareArtifacts: true } })
  const serialized = client.start.input
  expect(serialized.tabCompletion).toEqual({ ...completion, shareArtifacts: true })
  for (const key of ['consultTab', 'abortSignal', 'onModelResolved']) expect(serialized).not.toHaveProperty(key)

  // 模拟 Electron 的端口传递，两侧都使用真实的请求封装和 query 处理函数。
  const parent = new EventEmitter()
  Object.defineProperty(process, 'parentPort', { value: parent, configurable: true })
  await import('../../../utility/agent-runtime')
  const requests: AgentRuntimeRequest[] = []
  let bootId = ''
  const port = Object.assign(new EventEmitter(), {
    start() {},
    postMessage(message: AgentRuntimeEnvelope) {
      if (message.kind === 'event') {
        if (message.method === rpc.EVENT_STATE) bootId = message.bootId
        else client.emit(message)
        return
      }
      if (message.kind !== 'request') return
      requests.push(message)
      const stale = createAgentRuntimeResponse(message, { payload: '错误回包' }, 'earlier-boot')
      port.emit('message', { data: stale })
      port.emit('message', { data: { ...stale, bootId, protocolVersion: -1 } })
      port.emit('message', { data: { ...stale, bootId, sessionId: 'other' } })
      port.emit('message', { data: { ...stale, bootId, queryId: 'other' } })
      port.emit('message', { data: { ...stale, bootId, method: rpc.CAPABILITY_TAB_CAN_CONTINUE } })
      void client.send(structuredClone(message)).then(
        payload => port.emit('message', { data: createAgentRuntimeResponse(message, { payload }) }),
        error => port.emit('message', { data: createAgentRuntimeResponse(message, { error: serializeAgentRuntimeError(error) }) }),
      )
    },
  })
  parent.emit('message', { data: { type: 'proma-agent-runtime-port', protocolVersion }, ports: [port] })
  expect(bootId).not.toBe('')
  port.emit('message', { data: createAgentRuntimeRequest(rpc.QUERY_START, client.start, client.context, bootId) })
  const consult = (await ready.promise).consultTab!
  const signal = new AbortController().signal
  expect(await consult('非法片段', signal, { text: 'sk-bad-secret' })).toBeNull()
  expect(requests).toHaveLength(0)
  const data = (await sharp({ create: { width: 10, height: 6, channels: 3, background: '#398980' } }).png().toBuffer()).toString('base64')
  const sample: TabReviewMaterial = { text: '正文里的图例错位。', images: [{ mimeType: 'image/png', data }] }
  expect(await consult('复核本轮', signal, sample)).toBe('仅本轮收到')
  expect(samples[0]).toEqual(sample)
  expect(requests[0]).toMatchObject({
    ...client.context, bootId, protocolVersion, method: rpc.CAPABILITY_TAB_REVIEW, kind: 'request',
  })
  expect(requests[0]?.payload).toEqual({ ...client.context, prompt: '复核本轮', material: sample })
  await expect(consult('失败', signal)).rejects.toThrow('模型暂不可用')
  const controller = new AbortController()
  const waiting = consult('等待', controller.signal)
  controller.abort()
  await expect(waiting).rejects.toThrow('aborted')
  expect(requests[3]).toMatchObject({
    ...client.context, bootId, method: rpc.CAPABILITY_CANCEL, payload: { requestId: requests[2]?.requestId },
  })
  expect(signals.map(item => item.aborted)).toEqual([false, false, true])
  answer.resolve('过期回复')
  release.resolve()
  expect((await done).done).toBe(true)
})
