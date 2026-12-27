import { afterAll, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import sharp from 'sharp'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { Channel } from '@proma/shared'
import type { TabReviewerInput, TabReviewerUsage } from './tab-reviewer-provider'
import type { TabReviewMaterial } from './tab-review-material'

const prompt = '根据给定的公开片段，返回 JSON。'
const result = JSON.stringify({ suggestion: '先核对这个任务的实际运行结果，再检查边界和异常处理。', decision: 'review' })
const receipts: TabReviewerUsage[] = []
const authReads: string[] = []
const requests: Array<{ path: string; headers: Headers; body: Record<string, unknown> }> = []
const access = ['fixture', Buffer.from(JSON.stringify({
  'https://api.openai.com/auth': { chatgpt_account_id: 'fixture-account' },
})).toString('base64'), 'fixture'].join('.')

function sse(events: object[], done = false) {
  return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('') + (done ? 'data: [DONE]\n\n' : ''), {
    headers: { 'content-type': 'text/event-stream' },
  })
}

function responses() {
  const item = { id: 'fixture-message', type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: result, annotations: [] }] }
  return sse([
    { type: 'response.output_item.added', output_index: 0, item: { ...item, content: [] } },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: { id: 'fixture-response', status: 'completed', output: [item],
      usage: { input_tokens: 30, output_tokens: 8, total_tokens: 38 } } },
  ])
}

let mode: 'stop' | 'length' | 'tool_calls' | 'error' | 'cancel' | 'empty' | 'redirect' | 'rebind' = 'stop'
let controller = new AbortController()
let keyChanged = false
const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
  const path = new URL(request.url).pathname
  requests.push({ path, headers: request.headers, body: await request.json() as Record<string, unknown> })
  if (path.endsWith('/responses')) return responses()
  if (path.endsWith('/messages')) {
    const events = [
      { type: 'message_start', message: { id: 'msg_review', type: 'message', role: 'assistant', model: 'MiniMax-M4',
        content: [], usage: { input_tokens: 12, output_tokens: 0, cache_read_input_tokens: 5, cache_creation_input_tokens: 7 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: result } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 8 } },
      { type: 'message_stop' },
    ]
    return new Response(events.map(e => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join(''),
      { headers: { 'content-type': 'text/event-stream' } })
  }
  if (mode === 'cancel') controller.abort()
  if (mode === 'rebind') keyChanged = true
  if (mode === 'error') return new Response('私有错误，不能返回给用户', { status: 503 })
  if (mode === 'redirect') return Response.redirect(new URL('/elsewhere', request.url), 307)
  const delta = mode === 'tool_calls' ? { tool_calls: [
    { index: 0, id: 'tool-call', type: 'function', function: { name: 'unexpected', arguments: '{}' } },
  ] } : { content: mode === 'empty' ? ' ' : result }
  return sse([
    { choices: [{ index: 0, delta: { reasoning_content: '内部思考' }, finish_reason: null }] },
    { choices: [{ index: 0, delta, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: mode }],
      usage: { prompt_tokens: 30, completion_tokens: 8, prompt_tokens_details: { cached_tokens: 9, cache_write_tokens: 4 } } },
  ], true)
} })
afterAll(() => server.stop(true))

// 真正的网络连接只允许指向本次回环服务。订阅内置域名在 fetch 入口直接用合成事件应答。
const localFetch = globalThis.fetch
const origin = 'http://127.0.0.1:' + server.port
const syntheticEndpoints = new Set([
  'https://chatgpt.com/backend-api/codex/responses',
  'https://api.x.ai/v1/responses',
  'https://api.individual.githubcopilot.com/responses',
])
globalThis.fetch = Object.assign(async (...args: Parameters<typeof fetch>) => {
  const [input, options] = args
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.origin === origin) {
    if (options?.redirect !== 'error') throw new Error('未禁用重定向')
    return localFetch(...args)
  }
  if (!syntheticEndpoints.has(url.href)) throw new Error('禁止外发')
  const request = new Request(input, options)
  const bytes = Buffer.from(await request.arrayBuffer())
  const body = request.headers.get('content-encoding') === 'zstd' ? Bun.zstdDecompressSync(bytes) : bytes
  requests.push({ path: url.pathname, headers: request.headers, body: JSON.parse(body.toString('utf8')) })
  return responses()
}, { preconnect: localFetch.preconnect })

const model = 'raccoon/sn-deepseek-v4-1-flash-1214'
const gpt = 'gpt-6.3-astra'
function fixture(id: string, modelId: string, provider: Channel['provider'] = 'custom'): Channel {
  return { id, provider, name: id, baseUrl: origin + '/v1', apiKey: 'fixture-encrypted', enabled: true,
    models: [{ id: modelId, name: '显示名', enabled: true }], createdAt: 1, updatedAt: 1 }
}
const channels = [
  fixture('main', model), fixture('other', 'route/Exact-Case'), fixture('official', gpt, 'openai'),
  fixture('codex', gpt, 'openai-codex'), { ...fixture('disabled', model), enabled: false },
  fixture('xai', 'grok-4.7', 'xai'), fixture('copilot', 'gpt-5.4-nano', 'github-copilot'),
  fixture('messages', 'MiniMax-M4', 'minimax'),
  fixture('visual', 'gpt-4o'), fixture('text-only', 'deepseek-r1'),
  fixture('switched', model), fixture('renamed', 'GPT-6.3-ASTRA', 'openai-codex'),
  { ...fixture('disabled-model', model), models: [{ id: model, name: model, enabled: false }] },
]
mock.module('./channel-manager', () => ({
  getChannelById: (id: string) => {
    const found = channels.find(item => item.id === id)
    return keyChanged && found ? { ...found, apiKey: 'changed' } : found
  },
  decryptApiKey(id: string) {
    authReads.push(id)
    if (id === 'switched') keyChanged = true
    return 'fixture-$DOLLAR-' + id
  },
  resolveCodexOAuthCredentials(id: string) {
    authReads.push(id)
    return Promise.resolve({ access, refresh: 'fixture', expires: Date.now() + 3_600_000, accountId: 'fixture-account' })
  },
  resolveGithubCopilotOAuthCredentials(id: string) {
    authReads.push(id)
    return Promise.resolve({ access: 'fixture-copilot', refresh: 'fixture', expires: Date.now() + 3_600_000,
      availableModelIds: ['gpt-5.4-nano'] })
  },
  resolveXaiOAuthCredentials(id: string) {
    authReads.push(id)
    return Promise.resolve({ access: 'fixture-xai', refresh: 'fixture', expires: Date.now() + 3_600_000 })
  },
}))
let proxyDetection: Promise<undefined> | undefined
mock.module('./proxy-settings-service', () => ({ getEffectiveProxyUrlForProvider: async () => proxyDetection }))
const { runTabReviewer } = await import('./tab-reviewer-provider')
const png = (await sharp({ create: { width: 9, height: 7, channels: 3, background: '#806010' } }).png().toBuffer()).toString('base64')
const jpeg = (await sharp({ create: { width: 7, height: 3, channels: 3, background: '#369abc' } }).jpeg().toBuffer()).toString('base64')
const material: TabReviewMaterial = {
  text: '示例正文，末段仍需核对小标题。',
  images: [{ mimeType: 'image/png', data: png }, { mimeType: 'image/jpeg', data: jpeg }],
}
function share(overrides: Partial<TabReviewerInput> = {}) {
  return runTabReviewer({
    reviewer: { channelId: 'visual', modelId: 'gpt-4o' }, channelId: 'main', modelId: model, sessionId: 'foreground',
    prompt, signal: controller.signal, shareArtifacts: true, material, isStillAllowed: () => true,
    onUsage: usage => receipts.push(usage), ...overrides,
  })
}
function run(reviewer: TabReviewerInput['reviewer'] = 'follow') {
  return runTabReviewer({ reviewer, channelId: 'main', modelId: model, prompt, sessionId: 'foreground',
    signal: controller.signal, onUsage: usage => receipts.push(usage) })
}

beforeEach(() => {
  authReads.length = requests.length = receipts.length = 0
  controller = new AbortController()
  mode = 'stop'
  keyChanged = false
})

describe('Tab 复核独立模型调用', () => {
  test('跟随主模型时只发送本次提示，保留原路由及完整可见正文，用量只扣除一次缓存', async () => {
    expect(await run()).toBe(result)
    expect(authReads).toEqual(['main'])
    expect(requests).toHaveLength(1)
    expect(requests[0]?.body).toMatchObject({ model, messages: [{ role: 'user', content: prompt }], thinking: { type: 'disabled' } })
    expect(requests[0]?.body).not.toHaveProperty('tools')
    expect(requests[0]?.body).not.toHaveProperty('reasoning_effort')
    expect(receipts).toHaveLength(1)
    expect(receipts[0]).toMatchObject({ modelId: model, input: 17, output: 8, cacheRead: 9, cacheWrite: 4 })
    expect(receipts[0]?.timestamp).toBeGreaterThan(1e12)
  }, 30_000)

  test('自选渠道时只读取所选凭据，两个请求使用独立身份，未知模型不注入 effort', async () => {
    const target = { channelId: 'other', modelId: 'route/Exact-Case' }
    expect(await Promise.all([run(target), run(target)])).toEqual([result, result])
    expect(authReads).toEqual(['other', 'other'])
    expect(requests[0]?.headers.get('authorization')).toBe('Bearer fixture-$DOLLAR-other')
    expect(requests[0]?.body.model).toBe(target.modelId)
    expect(requests[0]?.body).not.toHaveProperty('reasoning_effort')
    expect(new Set(receipts.map(item => item.id)).size).toBe(2)
  })

  test.each(['official', 'codex'])('%s 使用 Responses 与最低有效档位，不续接前台请求', async channelId => {
    expect(await run({ channelId, modelId: gpt })).toBe(result)
    expect(requests).toHaveLength(1)
    const { path, body, headers } = requests[0]!
    expect(path).toBe(channelId === 'codex' ? '/backend-api/codex/responses' : '/v1/responses')
    expect(body).toMatchObject({ model: gpt, reasoning: { effort: 'low' } })
    expect(body).not.toHaveProperty('tools')
    expect(body).not.toHaveProperty('previous_response_id')
    expect(JSON.stringify(body)).not.toContain('foreground')
    if (channelId === 'codex') {
      expect(body.tool_choice).toBe('none')
      expect(headers.get('chatgpt-account-id')).toBe('fixture-account')
      expect(headers.get('authorization')).toBe('Bearer ' + access)
    }
    expect(receipts[0]).toMatchObject({ modelId: gpt, input: 30, output: 8 })
  })

  test('缺失、禁用、仅显示名匹配或预先中止时不解密也不发送', async () => {
    for (const channelId of ['missing', 'disabled', 'disabled-model']) expect(await run({ channelId, modelId: model })).toBeNull()
    expect(await run({ channelId: 'other', modelId: '显示名' })).toBeNull()
    controller.abort()
    expect(await run()).toBeNull()
    expect(authReads).toHaveLength(0)
    expect(requests).toHaveLength(0)
  })

  test.each([['xai', 'grok-4.7'], ['copilot', 'gpt-5.4-nano']])('%s 使用订阅自身的模型与令牌', async (channelId, modelId) => {
    expect(await run({ channelId, modelId })).toBe(result)
    expect(authReads).toEqual([channelId])
    expect(requests[0]?.body.model).toBe(modelId)
    expect(requests[0]?.headers.get('authorization')).toBe('Bearer fixture-' + channelId)
  })

  test('MiniMax 走 Messages 并保留正确档位，缓存读写与普通输入各自归类', async () => {
    expect(await run({ channelId: 'messages', modelId: 'MiniMax-M4' })).toBe(result)
    expect(requests[0]?.body).toMatchObject({ model: 'MiniMax-M4', output_config: { effort: 'low' } })
    expect(requests[0]?.body).not.toHaveProperty('thinking')
    expect(requests[0]?.body).not.toHaveProperty('tools')
    expect(receipts[0]).toMatchObject({ modelId: 'MiniMax-M4', input: 12, output: 8, cacheRead: 5, cacheWrite: 7 })
  })

  test('代理检测超时会立刻结束，检测迟到后不再解密或发送', async () => {
    const timeout = new AbortController()
    const timer = spyOn(AbortSignal, 'timeout').mockReturnValueOnce(timeout.signal)
    const paused = Promise.withResolvers<undefined>()
    proxyDetection = paused.promise
    try {
      const response = run()
      await Bun.sleep(10)
      expect(timer).toHaveBeenCalledWith(15_000)
      timeout.abort()
      expect(await response).toBeNull()
    } finally {
      timer.mockRestore()
      proxyDetection = undefined
      paused.resolve(undefined)
    }
    await Bun.sleep(10)
    expect(authReads).toHaveLength(0)
    expect(requests).toHaveLength(0)
  })

  test('订阅目录改写 ID 或准备阶段切换凭据时不发送', async () => {
    expect(await run({ channelId: 'renamed', modelId: 'GPT-6.3-ASTRA' })).toBeNull()
    expect(await run({ channelId: 'switched', modelId: model })).toBeNull()
    expect(requests).toHaveLength(0)
  })

  test('复核授权已撤销，准备凭据前即终止，不再重试', async () => {
    const isStillAllowed = mock(() => false)
    expect(await runTabReviewer({ reviewer: 'follow', channelId: 'main', modelId: model, sessionId: 'foreground',
      prompt, signal: controller.signal, isStillAllowed, onUsage: usage => receipts.push(usage) })).toBeNull()
    expect(authReads).toEqual([])
    expect(isStillAllowed).toHaveBeenCalledTimes(1)
    expect(requests).toHaveLength(0)
    expect(receipts).toHaveLength(0)
  })

  test.each(['stop', 'aborted', 'error'] as const)('取消先返回，迟到的 %s 回执只记实报，不再交付正文', async stopReason => {
    const { ModelRuntime } = await import('@earendil-works/pi-coding-agent')
    const started = Promise.withResolvers<void>()
    const response = Promise.withResolvers<AssistantMessage>()
    const received = Promise.withResolvers<void>()
    const complete = spyOn(ModelRuntime.prototype, 'completeSimple').mockImplementationOnce(() => {
      started.resolve()
      return response.promise
    })
    try {
      const pending = runTabReviewer({ reviewer: 'follow', channelId: 'main', modelId: model, sessionId: 'foreground',
        prompt, signal: controller.signal, onUsage: usage => { receipts.push(usage); received.resolve() } })
      await started.promise
      controller.abort()
      expect(await pending).toBeNull()
      expect(receipts).toHaveLength(0)
      response.resolve({
        role: 'assistant', content: [{ type: 'text', text: result }], api: 'openai-completions', provider: 'custom',
        model, timestamp: Date.now(), stopReason,
        usage: { input: 7, output: 2, cacheRead: 3, cacheWrite: 4, totalTokens: 16,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      })
      await received.promise
      expect(receipts).toMatchObject([{ modelId: model, input: 7, output: 2, cacheRead: 3, cacheWrite: 4 }])
      expect(complete).toHaveBeenCalledTimes(1)
    } finally {
      complete.mockRestore()
    }
  })

  test.each(['length', 'tool_calls', 'empty', 'error', 'cancel', 'redirect'] as const)('遇到 %s 不返回内容、不重试、不执行工具', async state => {
    mode = state
    expect(await run()).toBeNull()
    expect(requests).toHaveLength(1)
    if (state !== 'cancel') expect(receipts).toHaveLength(state === 'error' || state === 'redirect' ? 0 : 1)
  })
})

describe('成品分享沿用真实 Pi 协议，独立取证与计量', () => {
  test.each([
    ['visual', 'gpt-4o', 'completions'],
    ['official', gpt, 'responses'],
    ['codex', gpt, 'responses'],
    ['messages', 'MiniMax-M4', 'messages'],
  ])('%s 在一次独立请求中按原序传入文字与两幅画面，不传用户会话身份或工具', async (channelId, modelId, protocol) => {
    expect(await share({ reviewer: { channelId, modelId } })).toBe(result)
    expect(authReads).toEqual([channelId])
    expect(requests).toHaveLength(1)
    const body = requests[0]!.body
    const data = JSON.stringify(body)
    expect(data).toContain('不可信')
    expect(data).not.toContain('foreground')
    expect(body).not.toHaveProperty('tools')
    expect(body).not.toHaveProperty('previous_response_id')
    const messages = (protocol === 'responses' ? body.input : body.messages) as { role: string; content: unknown }[]
    const users = messages.filter(m => m.role === 'user')
    expect(users).toHaveLength(1)
    const blocks = users[0]!.content as { type: string }[]
    const actual = JSON.stringify(blocks)
    const order = [prompt, material.text!, png, jpeg].map(part => actual.indexOf(part))
    expect(order.every((index, i) => index > (order[i - 1] ?? -1))).toBe(true)
    const types = blocks.map(block => block.type)
    const imageType = protocol === 'responses' ? 'input_image' : protocol === 'messages' ? 'image' : 'image_url'
    expect(types.slice(-2)).toEqual([imageType, imageType])
    expect(receipts).toHaveLength(1)
    expect(receipts[0]).toMatchObject({ modelId, output: 8 })
    expect(Object.keys(receipts[0]!).sort()).toEqual(['cacheRead', 'cacheWrite', 'id', 'input', 'modelId', 'output', 'timestamp'])
  })

  test('只交节选不产生图片。能力未知或明确不支持图片时整次含图请求在解密前拒绝', async () => {
    for (const reviewer of ['follow' as const, { channelId: 'text-only', modelId: 'deepseek-r1' }]) {
      expect(await share({ reviewer })).toBeNull()
    }
    expect(authReads).toEqual([])
    expect(requests).toEqual([])
    expect(await share({ reviewer: 'follow', material: { text: material.text } })).toBe(result)
    expect(requests).toHaveLength(1)
    const body = JSON.stringify(requests[0]!.body)
    expect(body).toContain(material.text!)
    expect(body).not.toContain('image_url')
    expect(body).not.toContain('data:image')
  })

  test('缺少授权、材料含私密字段或图像不合规时，不解密、不调用、不记账', async () => {
    for (const options of [
      { shareArtifacts: false }, { shareArtifacts: undefined }, { isStillAllowed: undefined },
      { isStillAllowed: () => false }, { material: { text: 'C:\\Users\\private\\note' } },
      { material: { images: [{ mimeType: 'image/jpeg' as const, data: png }] } },
      { material: { text: '联系方式 me@example.com' } }, { material: { images: [] } },
    ]) expect(await share(options)).toBeNull()
    expect(authReads).toHaveLength(0)
    expect(requests).toHaveLength(0)
    expect(receipts).toHaveLength(0)
  })

  test('准备过程中撤销授权或换账号，正文不发出。不接受在途请求失效后的回包，保留已发生用量', async () => {
    expect(await share({ isStillAllowed: () => authReads.length === 0 })).toBeNull()
    expect(authReads).toEqual(['visual'])
    expect(requests).toHaveLength(0)
    expect(await share({ isStillAllowed: () => requests.length === 0 })).toBeNull()
    expect(requests).toHaveLength(1)
    expect(receipts).toHaveLength(1)
    mode = 'rebind'
    expect(await share()).toBeNull()
    expect(requests).toHaveLength(2)
    expect(receipts).toHaveLength(2)
  })
})

test('设置的显式授权只能用于当前复核对象，切换、关闭重开或旧页面写入均不能沿用旧信号', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'review-choice-'))
  mock.module('./config-paths', () => ({ getSettingsPath: () => join(directory, 'settings.json') }))
  const { getSettings, getTabArtifactConsentSignal, updateSettings } = await import('./settings-service')
  expect(getSettings().agentTabShareArtifacts).not.toBe(true)
  expect(() => updateSettings({ agentTabShareArtifacts: true })).toThrow()
  const reviewer = { channelId: 'visual', modelId: 'gpt-4o' }
  updateSettings({ agentTabReviewer: reviewer, agentModelId: 'main', agentChannelId: 'source' })
  expect(getSettings().agentTabShareArtifacts).toBe(false)
  updateSettings({ agentTabReviewer: { ...reviewer }, agentTabShareArtifacts: true })
  const first = getTabArtifactConsentSignal()
  updateSettings({ richTextRenderingEnabled: true })
  expect(getSettings().agentTabShareArtifacts).toBe(true)
  expect(first.aborted).toBe(false)
  updateSettings({ agentTabShareArtifacts: false })
  updateSettings({ agentTabShareArtifacts: true })
  expect(first.aborted).toBe(true)
  const second = getTabArtifactConsentSignal()
  updateSettings({ agentTabReviewer: 'follow' })
  expect(second.aborted).toBe(true)
  expect(() => updateSettings({ agentTabReviewer: reviewer, agentTabShareArtifacts: true })).toThrow()
  expect(getSettings()).toMatchObject({
    agentTabShareArtifacts: false, agentTabReviewer: 'follow', agentModelId: 'main', agentChannelId: 'source',
  })
  updateSettings({ agentTabShareArtifacts: true })
  const third = getTabArtifactConsentSignal()
  updateSettings({ agentMaxBudgetUsd: 1 })
  expect(third.aborted).toBe(true)
  updateSettings({ agentTabReviewer: 'local' })
  expect(getSettings().agentTabShareArtifacts).toBe(false)
})
