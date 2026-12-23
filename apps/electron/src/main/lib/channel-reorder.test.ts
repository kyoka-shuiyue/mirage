import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'
import { getConfigDirName } from './config-paths'
import { serializeCodexCredentials } from '@proma/shared'

type ChannelManagerModule = typeof import('./channel-manager')

let channelManager: ChannelManagerModule
let tempHome: string
const originalHome = process.env.HOME
const originalPromaDev = process.env.PROMA_DEV
// 配置目录名由改版身份决定（见 config-paths），测试从代码派生而不是写死 .proma
const configDirName = getConfigDirName()

mock.module('electron', () => ({
  app: {
    isPackaged: true,
    getPath: () => join(process.env.HOME ?? tempHome, 'Library', 'Application Support'),
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString('utf-8'),
  },
  shell: {
    openExternal: async () => undefined,
  },
}))

mock.module('node:os', () => ({
  ...os,
  homedir: () => tempHome,
}))

function writeChannels(channels: unknown[]): void {
  const configDir = join(tempHome, configDirName)
  mkdirSync(configDir, { recursive: true })
  writeFileSync(
    join(configDir, 'channels.json'),
    JSON.stringify({ version: 5, channels }),
    'utf-8',
  )
}

beforeAll(async () => {
  tempHome = mkdtempSync(join(os.tmpdir(), 'mirage-channel-reorder-'))
  process.env.HOME = tempHome
  process.env.PROMA_DEV = '0'
  channelManager = await import('./channel-manager')
})

beforeEach(() => {
  rmSync(join(tempHome, configDirName), { recursive: true, force: true })
})

afterAll(() => {
  if (originalHome === undefined) {
    delete process.env.HOME
  } else {
    process.env.HOME = originalHome
  }
  if (originalPromaDev === undefined) {
    delete process.env.PROMA_DEV
  } else {
    process.env.PROMA_DEV = originalPromaDev
  }
  rmSync(tempHome, { recursive: true, force: true })
})


function seed(): void {
  writeChannels(['a', 'b', 'c'].map((id, index) => ({
    id, name: id, provider: index === 0 ? 'deepseek' : 'custom', baseUrl: 'https://example.com', apiKey: 'fixture-key',
    models: [], enabled: true, pinned: index === 0, createdAt: 1, updatedAt: 1,
  })))
}

describe('供应商拖拽顺序持久化', () => {
  test('Given 旧置顶项 When 从首位拖到末位 Then 重读仍按新顺序且凭据保留', () => {
    seed()
    expect(channelManager.reorderChannels('a', 2).map(c => c.id)).toEqual(['b', 'c', 'a'])
    const saved = channelManager.listChannels()
    expect(saved.map(c => c.id)).toEqual(['b', 'c', 'a'])
    expect(saved.every(c => !c.pinned)).toBe(true)
    expect(saved.every(c => c.apiKey === 'fixture-key')).toBe(true)
  })
  test('Given 末位供应商 When 拖到首位 Then 跨过旧置顶项且其余相对顺序不变', () => {
    seed()
    expect(channelManager.reorderChannels('c', 0).map(c => c.id)).toEqual(['c', 'a', 'b'])
  })
  test('Given 原位置 When 原地释放 Then 保留原顺序及置顶状态', () => {
    seed()
    expect(channelManager.reorderChannels('a', 0)[0]?.pinned).toBe(true)
  })
  test('Given 越界、小数或不存在的渠道 When 排序 Then 拒绝且不改顺序', () => {
    seed()
    for (const index of [-1, 3, 0.5, NaN]) expect(() => channelManager.reorderChannels('a', index)).toThrow()
    expect(() => channelManager.reorderChannels('missing', 0)).toThrow()
    expect(channelManager.listChannels().map(c => c.id)).toEqual(['a', 'b', 'c'])
  })
})

