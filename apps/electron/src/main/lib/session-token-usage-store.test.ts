/**
 * 会话 token 用量累计的验收测试（本地改版）
 *
 * 重点钉住三件容易出错的事：压缩用的内部 result 不能被计数、按模型归属的口径、
 * 没有 usage 的运行不能凭空造出一条记录。
 */

import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'
import type { SDKResultMessage } from '@proma/shared'
import { writeTextFileAtomic } from './safe-file'
import { createTabUsageRecorder } from './tab-review-usage'

type Store = typeof import('./session-token-usage-store')

let store: Store
let tempHome: string
const originalHome = process.env.HOME
const originalPromaDev = process.env.PROMA_DEV

mock.module('electron', () => ({
  app: {
    isPackaged: true,
    getPath: () => join(process.env.HOME ?? tempHome, 'AppData'),
  },
  BrowserWindow: class {},
  clipboard: {},
  dialog: {},
  nativeImage: { createFromPath: () => ({}) },
  nativeTheme: {},
  powerMonitor: {},
  powerSaveBlocker: {},
  screen: {},
  shell: {},
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString('utf-8'),
  },
}))

mock.module('node:os', () => ({
  ...os,
  homedir: () => tempHome,
}))

beforeAll(async () => {
  tempHome = mkdtempSync(join(os.tmpdir(), 'proma-token-usage-'))
  process.env.HOME = tempHome
  process.env.PROMA_DEV = '0'
  store = await import('./session-token-usage-store')
})

afterAll(() => {
  rmSync(tempHome, { recursive: true, force: true })
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  if (originalPromaDev === undefined) delete process.env.PROMA_DEV
  else process.env.PROMA_DEV = originalPromaDev
})

function result(input: {
  input?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
  modelId?: string
  contextWindow?: number
  synthetic?: boolean
  noUsage?: boolean
}): SDKResultMessage {
  const usage = input.noUsage
    ? undefined
    : {
        input_tokens: input.input ?? 0,
        output_tokens: input.output ?? 0,
        cache_read_input_tokens: input.cacheRead ?? 0,
        cache_creation_input_tokens: input.cacheWrite ?? 0,
      }
  return {
    usage,
    _channelModelId: input.modelId,
    isSyntheticCompactionResult: input.synthetic,
    modelUsage: input.modelId
      ? { [input.modelId]: { contextWindow: input.contextWindow } }
      : undefined,
  } as unknown as SDKResultMessage
}

describe('单会话 token 用量', () => {
  test('咨询请求按实际模型累计，主会话窗口与运行次数保持不变', async () => {
    const receipt = result({ modelId: 'main', contextWindow: 32000, input: 10, output: 2 })
    const usage = { id: 'x', modelId: 'reviewer', timestamp: Date.now(), input: 7, output: 3, cacheRead: 2, cacheWrite: 2 }
    store.recordSessionRunUsage('s-tab', { ...receipt, _tabReviewUsage: [usage, usage, { ...usage, id: 'y', modelId: 'main' }] })
    const view = await store.getSessionTokenUsage('s-tab', [])
    expect(view.runs).toBe(1)
    expect(view.contextWindow).toBe(32000)
    expect(view.total).toEqual({ input: 24, output: 8, cacheRead: 4, cacheWrite: 4 })
    expect(view.byModel.map(item => [item.modelId, item.used])).toEqual([['main', 26], ['reviewer', 14]])
  })
  test('同名的内置属性也应当作独立模型 ID，按传入的主模型与复核用量合计', async () => {
    const main = result({ modelId: 'constructor', input: 10, output: 2 })
    const review = { id: 'id', modelId: '__proto__', timestamp: Date.now(), input: 4, output: 1, cacheRead: 0, cacheWrite: 0 }
    store.recordSessionRunUsage('model-names', { ...main, _tabReviewUsage: [review] })
    const view = await store.getSessionTokenUsage('model-names', [])
    expect(view.byModel.map(item => [item.modelId, item.used])).toEqual([['constructor', 12], ['__proto__', 5]])
  })

  test('Given 全新会话 When 读取用量 Then 返回空视图而不是 undefined', async () => {
    const view = await store.getSessionTokenUsage('missing-session', [])
    expect(view.hasData).toBe(false)
    expect(view.runs).toBe(0)
    expect(view.byModel).toEqual([])
    expect(view.total).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
  })

  test('Given 两次运行 When 累计 Then 分类求和且 used 为四类 token 之和', async () => {
    store.recordSessionRunUsage('s-accumulate', result({ modelId: 'm-a', input: 100, output: 20, cacheRead: 300, cacheWrite: 5 }))
    store.recordSessionRunUsage('s-accumulate', result({ modelId: 'm-a', input: 50, output: 10, cacheRead: 100 }))
    const view = await store.getSessionTokenUsage('s-accumulate', [])
    expect(view.hasData).toBe(true)
    expect(view.runs).toBe(2)
    expect(view.total).toEqual({ input: 150, output: 30, cacheRead: 400, cacheWrite: 5 })
    expect(view.byModel[0]?.used).toBe(150 + 30 + 400 + 5)
  })

  test('Given 两个模型混用 When 排名 Then 用量多的排在前并可取到 contextWindow', async () => {
    store.recordSessionRunUsage('s-models', result({ modelId: 'big', input: 1000, cacheRead: 500, contextWindow: 200000 }))
    store.recordSessionRunUsage('s-models', result({ modelId: 'small', input: 10 }))
    const view = await store.getSessionTokenUsage('s-models', [])
    expect(view.byModel.map((item) => item.modelId)).toEqual(['big', 'small'])
    expect(view.byModel[0]?.contextWindow).toBe(200000)
    expect(view.contextWindow).toBe(200000)
  })

  test('Given Pi 压缩用的内部 result When 记录 Then 完全跳过不计入', async () => {
    store.recordSessionRunUsage('s-synthetic', result({ modelId: 'm', input: 10 }))
    store.recordSessionRunUsage('s-synthetic', result({ modelId: 'm', input: 9999, synthetic: true }))
    const view = await store.getSessionTokenUsage('s-synthetic', [])
    expect(view.runs).toBe(1)
    expect(view.total.input).toBe(10)
  })

  test('Given 没有 usage 的运行 When 记录 Then 不产生记录也不报错', async () => {
    store.recordSessionRunUsage('s-empty', result({ noUsage: true }))
    expect((await store.getSessionTokenUsage('s-empty', [])).hasData).toBe(false)
  })

  test('Given 拿不到渠道模型 ID When 记录 Then 归属到 modelUsage 首个键', async () => {
    const withoutChannelId = {
      usage: { input_tokens: 7, output_tokens: 1 },
      modelUsage: { 'fallback-model': { contextWindow: 128000 } },
    } as unknown as SDKResultMessage
    store.recordSessionRunUsage('s-fallback', withoutChannelId)
    expect((await store.getSessionTokenUsage('s-fallback', [])).byModel[0]?.modelId).toBe('fallback-model')
  })

  test('Given result 尚未注入渠道模型且没有 modelUsage（Pi 常态） When 显式传入本轮模型 Then 归属到该模型而不是「未知模型」', async () => {
    const piResult = { usage: { input_tokens: 7, output_tokens: 1 } } as unknown as SDKResultMessage
    store.recordSessionRunUsage('s-pi', piResult, 'qwen3.8-flash')
    expect((await store.getSessionTokenUsage('s-pi', [])).byModel[0]?.modelId).toBe('qwen3.8-flash')
  })
})

describe('独立复核回执的会话持久化', () => {
  const receipt = { id: 'r1', modelId: 'reviewer', timestamp: Date.now(), input: 7, output: 3, cacheRead: 2, cacheWrite: 2 }

  async function setup() {
    const { getAgentSessionMessagesPath, getConfigDir } = await import('./config-paths')
    expect(getConfigDir().startsWith(tempHome)).toBe(true)
    const manager = await import('./agent-session-manager')
    const { getSessionContextUsageRatio } = await import('./agent-session-usage')
    const { buildContextPrompt } = await import('./agent-session-context-prompt')
    const meta = manager.createAgentSession('用量测试', 'test-channel', undefined, 'main')
    const record = createTabUsageRecorder(meta.id, manager)
    return { manager, meta, id: meta.id, record, getSessionContextUsageRatio, buildContextPrompt,
      path: getAgentSessionMessagesPath(meta.id), configDir: getConfigDir() }
  }

  test('Given 空会话无 result When 复核已消耗但主请求停止 Then 当即记账且正文、标题和上下文仍为空', async () => {
    const { manager, meta, id, record, path, getSessionContextUsageRatio, buildContextPrompt } = await setup()
    expect((await store.getSessionTokenUsage(id, [meta])).hasData).toBe(false)
    record(receipt)
    record({ ...receipt })
    expect(readFileSync(path, 'utf8').trim().split('\n')).toHaveLength(1)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
      type: 'system', subtype: 'tab_review_usage', session_id: id, _createdAt: receipt.timestamp, _tabReviewUsage: [receipt],
    })
    expect(manager.getAgentSessionMeta(id)).toMatchObject({ updatedAt: meta.updatedAt, modelId: 'main' })
    expect(manager.getAgentSessionSDKMessages(id)).toEqual([])
    expect(manager.getAgentSessionMessages(id)).toEqual([])
    expect(await manager.getAgentSessionTitleContext(id)).toBeNull()
    expect(await manager.searchAgentSessionMessages(receipt.modelId)).toEqual([])
    expect(buildContextPrompt(id, '当前输入')).toBe('当前输入')
    expect(getSessionContextUsageRatio(id)).toBeUndefined()
    const view = await store.getSessionTokenUsage(id, [meta])
    expect(view.hasData).toBe(true)
    expect(view.runs).toBe(0)
    expect(view.contextWindow).toBeUndefined()
    expect(view.total).toEqual({ input: 7, output: 3, cacheRead: 2, cacheWrite: 2 })
    expect(view.byModel).toMatchObject([{ modelId: 'reviewer', used: 14, runs: 1 }])
  })

  test('Given 旧会话只有主模型运行汇总 When 收到复核回执 Then 保留主用量且多次读取均不重复累计', async () => {
    const { meta, id, record } = await setup()
    store.recordSessionRunUsage(id, result({ modelId: 'main', input: 10, output: 2, contextWindow: 32_000 }))
    record({ ...receipt, id: 'review-only' })
    for (let i = 0; i < 2; i++) {
      const view = await store.getSessionTokenUsage(id, [meta])
      expect(view.total).toEqual({ input: 17, output: 5, cacheRead: 2, cacheWrite: 2 })
      expect(view.byModel.map(bucket => [bucket.modelId, bucket.used])).toEqual([['reviewer', 14], ['main', 12]])
      expect(view.contextWindow).toBe(32_000)
      expect(view.runs).toBe(1)
    }
  })

  test.each([true, false])('Given 旧 result 及同 ID 的独立回执 When 旧记录在前为 %s Then 不与旧汇总重复累计', async legacyFirst => {
    const { manager, meta, id, record } = await setup()
    const legacy: SDKResultMessage = {
      type: 'result', subtype: 'success', usage: { input_tokens: 10, output_tokens: 2 }, _channelModelId: 'main',
      _tabReviewUsage: [receipt],
    }
    store.recordSessionRunUsage(id, legacy)
    if (legacyFirst) manager.appendSDKMessages(id, [legacy])
    record(receipt)
    if (!legacyFirst) manager.appendSDKMessages(id, [legacy])
    record({ ...receipt, id: 'next' })
    const view = await store.getSessionTokenUsage(id, [meta])
    expect(view.total).toEqual({ input: 24, output: 8, cacheRead: 4, cacheWrite: 4 })
    expect(view.byModel.map(bucket => [bucket.modelId, bucket.used])).toEqual([['reviewer', 28], ['main', 12]])
  })

  test('Given 主模型已返回 When 复核跨过下一条输入才回执 Then 对话顺序、上下文和主运行次数不变', async () => {
    const { manager, meta, id, record, getSessionContextUsageRatio, buildContextPrompt, configDir } = await setup()
    const main: SDKResultMessage = {
      type: 'result', subtype: 'success', _channelModelId: 'main', modelUsage: { main: { contextWindow: 32_000 } },
      usage: { input_tokens: 12, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 1 },
    }
    record({ ...receipt, id: 'before', modelId: 'main' })
    store.recordSessionRunUsage(id, main)
    manager.appendSDKMessages(id, [
      { type: 'assistant', uuid: 'a', _createdAt: receipt.timestamp, _channelModelId: 'main',
        message: { content: [{ type: 'text', text: '上轮答案' }], usage: main.usage } },
      main,
      { type: 'user', uuid: 'u', message: { content: [{ type: 'text', text: '当前输入' }] } },
    ])
    const ratio = getSessionContextUsageRatio(id)
    expect(ratio).toBeGreaterThan(0)
    const prompt = buildContextPrompt(id, '当前输入')
    expect(prompt).toContain('上轮答案')
    record({ ...receipt, id: 'late' })
    expect(buildContextPrompt(id, '当前输入')).toBe(prompt)
    expect(manager.getAgentSessionSDKMessages(id).map(row => row.type)).toEqual(['assistant', 'result', 'user'])
    expect(getSessionContextUsageRatio(id)).toBe(ratio)
    const view = await store.getSessionTokenUsage(id, [meta])
    expect(view.runs).toBe(1)
    expect(view.contextWindow).toBe(32_000)
    expect(view.total).toEqual({ input: 26, output: 8, cacheRead: 7, cacheWrite: 5 })
    expect(view.byModel.map(bucket => [bucket.modelId, bucket.used])).toEqual([['main', 32], ['reviewer', 14]])
    const { getTokenUsageReport } = await import('./token-usage-report')
    const report = await getTokenUsageReport(configDir, 'all')
    const current = report.sessions.find(row => row.sessionId === id)
    expect(current?.total).toBe(46)
    expect(current?.models.map(bucket => [bucket.modelId, bucket.total])).toEqual([['main', 32], ['reviewer', 14]])
  })

  test('Given 已删除会话 When 复核回执迟到 Then 不重建消息文件或会话索引项', async () => {
    const { manager, id, record, path } = await setup()
    manager.deleteAgentSession(id)
    record({ ...receipt, id: 'deleted' })
    expect(existsSync(path)).toBe(false)
    expect(manager.getAgentSessionMeta(id)).toBeUndefined()
    expect((await store.getSessionTokenUsage(id, [])).hasData).toBe(false)
  })
})

describe('主会话和子 Agent 用量', () => {
  test('Given 委派树包含共享历史、独立分支和旧记录 When 读取主会话 Then 合计、排名和模型用量一致', async () => {
    const { getAgentSessionMessagesPath } = await import('./config-paths')
    const at = Date.UTC(2026, 11, 4)
    const sessions = [
      { id: 'root', title: '主会话', createdAt: at },
      { id: 'big-child', title: '整理数据', parentSessionId: 'root', createdAt: at + 1 },
      { id: 'small-child', title: '检查结果', parentSessionId: 'root', createdAt: at + 2, archived: true },
      { id: 'nested', title: '历史子会话', parentSessionId: 'big-child', createdAt: at + 3 },
      { id: 'empty-child', title: '尚未运行', rootSessionId: 'root', createdAt: at + 4 },
      { id: 'unrelated', title: '探索分支', explorationParentSessionId: 'root', createdAt: at + 4 },
    ]
    const receipt = (session: string, uuid: string, t: number, model: string, input: number, output: number, read: number, write: number) => ({
      type: 'assistant', uuid, _createdAt: t, session_id: session, _channelModelId: model,
      message: { usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: write } },
    })
    const rootReceipt = receipt('root', 'r0', at, 'MiniMax-M4', 100, 30, 400, 20)
    const bigReceipt = receipt('big-child', 'r1', at + 1, 'MiniMax-M3.1-Flash', 220, 50, 800, 30)
    const log = (id: string, rows: unknown[]): void => writeFileSync(getAgentSessionMessagesPath(id), rows.map(row => JSON.stringify(row)).join('\n'))
    log('root', [rootReceipt])
    log('big-child', [rootReceipt, receipt('big-child', 'r1', at + 1, 'MiniMax-M3.1-Flash', 220, 0, 800, 30), bigReceipt])
    log('small-child', [receipt('small-child', 'r2', at + 2, 'MiniMax-M4', 40, 10, 70, 5)])
    log('unrelated', [receipt('unrelated', 'r3', at + 4, 'outside', 99999, 0, 0, 0)])
    store.recordSessionRunUsage('root', result({ modelId: 'MiniMax-M4', input: 100, output: 30, cacheRead: 400, cacheWrite: 20 }))
    store.recordSessionRunUsage('nested', result({ modelId: 'legacy-model', input: 13, output: 2 }))

    const root = await store.getSessionTokenUsage('root', sessions)
    expect(root.ownTotal).toEqual({ input: 100, output: 30, cacheRead: 400, cacheWrite: 20 })
    expect(root.total).toEqual({ input: 373, output: 92, cacheRead: 1270, cacheWrite: 55 })
    expect(root.children.map(child => [child.sessionId, child.title, child.total])).toEqual([
      ['big-child', '整理数据', 1100], ['small-child', '检查结果', 125], ['nested', '历史子会话', 15],
    ])
    expect(root.byModel.map(model => [model.modelId, model.used])).toEqual([
      ['MiniMax-M3.1-Flash', 1100], ['MiniMax-M4', 675], ['legacy-model', 15],
    ])
    const child = await store.getSessionTokenUsage('big-child', sessions)
    expect(child.total).toEqual({ input: 220, output: 50, cacheRead: 800, cacheWrite: 30 })
    expect(child.children).toEqual([])
    expect(child.ownHasSharedHistory).toBe(true)
  })

  test('Given 主会话尚无回执 When 子 Agent 结束 Then 主会话已能读取子 Agent 用量', async () => {
    store.recordSessionRunUsage('child-first', result({ modelId: 'model', input: 24, output: 6 }))
    const root = await store.getSessionTokenUsage('root-waiting', [
      { id: 'root-waiting', title: '主会话', createdAt: 1 },
      { id: 'child-first', title: '先完成', createdAt: 2, parentSessionId: 'root-waiting' },
    ])
    expect(root.hasData).toBe(true)
    expect(root.total).toEqual({ input: 24, output: 6, cacheRead: 0, cacheWrite: 0 })
    expect(root.children).toEqual([{ sessionId: 'child-first', title: '先完成', total: 30 }])
  })
})

describe('分叉会话的历史归属', () => {
  const at = Date.UTC(2026, 11, 5)
  const receipt = (uuid: string, input: number, session_id?: string, time = at) => ({
    type: 'assistant', uuid, _createdAt: time, session_id, _channelModelId: 'fork-model',
    message: { usage: { input_tokens: input } },
  })
  async function log(id: string, ...rows: ReturnType<typeof receipt>[]): Promise<void> {
    const { getAgentSessionMessagesPath } = await import('./config-paths')
    writeTextFileAtomic(getAgentSessionMessagesPath(id), rows.map(row => JSON.stringify(row)).join('\n'))
  }

  test('Given 探索分支又委派了子 Agent When 打开分支 Then 仅汇总本分支与子 Agent 的新增调用', async () => {
    const sessions = [
      { id: 'origin', title: '原会话', createdAt: at - 1 },
      { id: 'explore', title: '探索', createdAt: at + 1, explorationParentSessionId: 'origin' },
      { id: 'explore-child', title: '执行', createdAt: at + 3, parentSessionId: 'explore' },
    ]
    const shared = receipt('shared', 300)
    const branch = receipt('branch', 20, 'explore', at + 2)
    await log('origin', shared, receipt('later', 200, 'origin', at + 5))
    await log('explore', shared, branch)
    await log('explore-child', shared, branch, receipt('worker', 10, 'explore-child', at + 4))

    const view = await store.getSessionTokenUsage('explore', sessions)
    expect(view.ownHasSharedHistory).toBe(true)
    expect(view.ownTotal.input).toBe(20)
    expect(view.children).toEqual([{ sessionId: 'explore-child', title: '执行', total: 10 }])
    expect(view.total.input).toBe(30)
    expect(view.byModel.map(model => model.used)).toEqual([30])
    expect((await store.getSessionTokenUsage('explore-child', sessions)).total.input).toBe(10)
    expect((await store.getSessionTokenUsage('origin', sessions)).total.input).toBe(500)
  })

  test('Given 普通分叉只有复制回执 When 从目录、绑定或 Pi 会话编号确认来源 Then 不回填旧汇总', async () => {
    const source = { id: 'fork-source', title: '原会话', createdAt: at - 1, sdkSessionId: 'sdk-source', piEntryBindings: { copied: 'entry' } }
    const fork = { id: 'ordinary-fork', title: '普通分叉', createdAt: at + 1 }
    const shared = receipt('copied', 300, 'sdk-source')
    await log(source.id, shared)
    await log(fork.id, shared)
    store.recordSessionRunUsage(fork.id, result({ input: 999 }))
    for (const [origin, branch] of [
      [{ ...source, sdkSessionId: undefined }, { ...fork, forkSourceDir: join(tempHome, 'workspace', source.id) }],
      [{ ...source, sdkSessionId: undefined }, { ...fork, piEntryBindings: { copied: 'entry' } }],
      [source, { ...fork, forkSourceDir: join(tempHome, 'project') }],
      [source, { ...fork, sdkSessionId: source.sdkSessionId, piEntryBindings: { copied: 'entry' }, forkSourceDir: join(tempHome, 'project') }],
    ] as const) {
      const view = await store.getSessionTokenUsage(fork.id, [origin, branch])
      expect(view.ownHasSharedHistory).toBe(true)
      expect(view.total.input).toBe(0)
      expect(view.byModel).toEqual([])
    }
  })

  test('Given 缺乏来源或调用时间不同 When 查看分支 Then 保留无法确认重复的回执', async () => {
    const source = { id: 'independent', title: '其他会话', createdAt: at - 1, piEntryBindings: { same: 'other' } }
    const fork = { id: 'no-source', title: '无来源', createdAt: at + 2, piEntryBindings: { same: 'mine' } }
    await log(source.id, receipt('same', 300))
    await log(fork.id, receipt('same', 300))
    const unknown = await store.getSessionTokenUsage(fork.id, [source, { ...fork, explorationParentSessionId: '../independent' }])
    expect(unknown.total.input).toBe(300)
    expect(unknown.ownHasSharedHistory).toBe(false)
    await log(fork.id, receipt('same', 35, undefined, at + 1))
    const distinct = await store.getSessionTokenUsage(fork.id, [source, { ...fork, explorationParentSessionId: source.id }])
    expect(distinct.total.input).toBe(35)
    expect(distinct.ownHasSharedHistory).toBe(false)
  })
})

describe('全局用量汇总', () => {
  test('跨会话合并总量与模型，会话按总量降序，缺失标题的会话仍计入', async () => {
    const { buildTokenUsageOverview } = await import('./session-token-usage-store')
    const bucket = (modelId: string, input: number, output: number, runs: number) => ({ modelId, input, output, cacheRead: 0, cacheWrite: 0, runs })
    const overview = buildTokenUsageOverview({
      version: 1,
      sessions: {
        a: { total: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 }, byModel: { m1: bucket('m1', 100, 50, 2) }, runs: 2, updatedAt: 10 },
        b: { total: { input: 900, output: 100, cacheRead: 1000, cacheWrite: 0 }, byModel: { m1: bucket('m1', 300, 40, 1), m2: { ...bucket('m2', 600, 60, 1), cacheRead: 1000 } }, runs: 2, updatedAt: 20 },
      },
    }, (id) => (id === 'a' ? '会话 A' : undefined))
    expect(overview.total).toEqual({ input: 1000, output: 150, cacheRead: 1000, cacheWrite: 0 })
    expect(overview.runs).toBe(4)
    expect(overview.sessionCount).toBe(2)
    expect(overview.sessions.map(s => [s.sessionId, s.title, s.topModelId])).toEqual([['b', '已删除的会话', 'm2'], ['a', '会话 A', 'm1']])
    expect(overview.byModel.map(m => [m.modelId, m.used, m.runs])).toEqual([['m2', 1660, 1], ['m1', 490, 3]])
  })

  test('limit 只截断会话列表，不影响总量', async () => {
    const { buildTokenUsageOverview } = await import('./session-token-usage-store')
    const sessions = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`s${i}`, { total: { input: i + 1, output: 0, cacheRead: 0, cacheWrite: 0 }, byModel: {}, runs: 1, updatedAt: i }]))
    const overview = buildTokenUsageOverview({ version: 1, sessions }, () => 't', 2)
    expect(overview.sessions).toHaveLength(2)
    expect(overview.sessionCount).toBe(5)
    expect(overview.total.input).toBe(15)
  })
})
