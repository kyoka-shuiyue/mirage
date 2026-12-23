/**
 * 会话元数据新增字段的落盘回环测试（本地改版：对话模式 / 目标模式）
 *
 * agent-session-manager 的 updateAgentSessionMeta 用的是显式字段允许清单，
 * 新字段没进清单就会"看起来存住了、重启就没了"。这里用真实存储读写一遍。
 */

import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'
import { getConfigDirName } from './config-paths'
import type { SessionGoal } from '@proma/shared'

type Manager = typeof import('./agent-session-manager')

let manager: Manager
let tempHome: string
let sessionId: string
const originalHome = process.env.HOME
const originalPromaDev = process.env.PROMA_DEV
// 配置目录名由改版身份决定（见 config-paths），测试从代码派生而不是写死 .proma
const configDirName = getConfigDirName()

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

const indexFile = (): string => join(tempHome, configDirName, 'agent-sessions.json')
const rawIndex = (): { sessions: Array<Record<string, unknown>> } =>
  JSON.parse(readFileSync(indexFile(), 'utf-8'))

const goal: SessionGoal = {
  objective: '把设置页方正的卡片改成圆角',
  status: 'active',
  roundsStarted: 3,
  maxRounds: 24,
  createdAt: 1,
  updatedAt: 1,
}

beforeAll(async () => {
  tempHome = mkdtempSync(join(os.tmpdir(), 'proma-meta-persist-'))
  process.env.HOME = tempHome
  process.env.PROMA_DEV = '0'
  manager = await import('./agent-session-manager')

  sessionId = 'session-meta-roundtrip'
  const dir = join(tempHome, configDirName)
  mkdirSync(join(dir, 'agent-sessions'), { recursive: true })
  writeFileSync(join(dir, 'agent-workspaces.json'), JSON.stringify({
    version: 2,
    workspaces: [{ id: 'ws-1', name: '默认工作区', slug: 'default', createdAt: 1, updatedAt: 1 }],
  }), 'utf-8')
  writeFileSync(indexFile(), JSON.stringify({
    version: 1,
    sessions: [{
      id: sessionId,
      title: '回环测试',
      workspaceId: 'ws-1',
      createdAt: 1,
      updatedAt: 1,
    }],
  }), 'utf-8')
})

afterAll(() => {
  rmSync(tempHome, { recursive: true, force: true })
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  if (originalPromaDev === undefined) delete process.env.PROMA_DEV
  else process.env.PROMA_DEV = originalPromaDev
})

describe('会话新增字段落盘', () => {
  test('Given 已存在的会话 When 写入对话模式 Then 重新读取得到同一个模式', () => {
    manager.updateAgentSessionMeta(sessionId, { chatMode: 'plan' })
    expect(manager.getAgentSessionMeta(sessionId)?.chatMode).toBe('plan')
  })

  test('Given 已写入对话模式 When 直接读索引文件 Then 磁盘上确实有这个字段', () => {
    const stored = rawIndex().sessions.find((item) => item.id === sessionId)
    expect(stored?.chatMode).toBe('plan')
  })

  test('Given 目标模式会话 When 写入目标 Then 目标整体原样落盘并可读回', () => {
    manager.updateAgentSessionMeta(sessionId, { chatMode: 'goal', goal })
    const readBack = manager.getAgentSessionMeta(sessionId)
    expect(readBack?.chatMode).toBe('goal')
    expect(readBack?.goal).toEqual(goal)
    expect(rawIndex().sessions.find((item) => item.id === sessionId)?.goal).toEqual(goal)
  })

  test('Given 已有目标 When 只改标题 Then 目标与模式不被顺手清掉', () => {
    manager.updateAgentSessionMeta(sessionId, { title: '改过名字' })
    const readBack = manager.getAgentSessionMeta(sessionId)
    expect(readBack?.title).toBe('改过名字')
    expect(readBack?.goal?.objective).toBe(goal.objective)
    expect(readBack?.chatMode).toBe('goal')
  })

  test('Given 清除目标 When 传 undefined Then 索引里不再留下旧目标', () => {
    manager.updateAgentSessionMeta(sessionId, { goal: undefined })
    expect(manager.getAgentSessionMeta(sessionId)?.goal).toBeUndefined()
  })

  test('新委派只落一次索引，前一份备份没有孤立会话，首次记录即含只读权限与本轮标识', () => {
    const options = { title: '独立校验', channelId: 'channel', modelId: 'worker', workspaceId: 'ws-1' }
    const delegated = {
      parentSessionId: sessionId, rootSessionId: sessionId, sourceDelegationId: 'delegation',
      delegationRole: 'review', delegationGoal: '核对成品', delegationUserMessageUuid: 'turn-1',
      permissionMode: 'plan', reasoningLevel: 'max',
    } as const
    const before = rawIndex()
    const child = manager.createDelegatedAgentSession(options, delegated)
    expect(JSON.parse(readFileSync(indexFile() + '.bak', 'utf8'))).toEqual(before)
    expect(rawIndex().sessions.find(item => item.id === child.id)).toMatchObject({
      ...options, ...delegated, chatMode: 'plan', delegationDepth: 1, delegationStatus: 'running',
      ultraMode: false, persistentMode: false,
    })
  })

  test('持久模式与普通档同时保存，更新子任务终态失败后不污染缓存或下一次写入', () => {
    const previous = { persistentMode: true, ultraMode: false, reasoningLevel: 'low', delegationStatus: 'running' } as const
    manager.updateAgentSessionMeta(sessionId, previous)
    expect(rawIndex().sessions.find(item => item.id === sessionId)).toMatchObject(previous)
    const blockedTemp = indexFile() + '.tmp'
    mkdirSync(blockedTemp)
    try {
      expect(() => manager.updateAgentSessionMeta(sessionId, { delegationStatus: 'completed', persistentMode: false }))
        .toThrow('写入 Agent 会话索引失败')
      expect(manager.getAgentSessionMeta(sessionId)).toMatchObject(previous)
    } finally {
      rmSync(blockedTemp, { recursive: true })
    }
    manager.updateAgentSessionMeta(sessionId, { title: '独立更新' })
    expect(rawIndex().sessions.find(item => item.id === sessionId)).toMatchObject(previous)
  })
})
