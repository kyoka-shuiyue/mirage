import { afterAll, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'
import { getConfigDirName } from './config-paths'
import { writeJsonFileAtomic } from './safe-file'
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
  writeJsonFileAtomic(join(configDir, 'channels.json'), { version: 2, channels })
}

beforeAll(async () => {
  tempHome = mkdtempSync(join(os.tmpdir(), 'proma-channel-runtime-key-'))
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

describe('渠道运行时认证解析', () => {
  test('Given ChatGPT OAuth 渠道 When 解析运行时 key Then 返回 access token 而不是凭据 JSON', async () => {
    writeChannels([
      {
        id: 'codex-channel',
        name: 'ChatGPT',
        provider: 'openai-codex',
        baseUrl: '',
        apiKey: serializeCodexCredentials({
          access: 'oauth-access-token',
          refresh: 'oauth-refresh-token',
          expires: Date.now() + 3_600_000,
        }),
        models: [],
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
    ])

    await expect(channelManager.resolveChannelRuntimeApiKey('codex-channel'))
      .resolves.toBe('oauth-access-token')
  })

  test('Given 普通渠道 When 解析运行时 key Then 返回解密后的 API Key', async () => {
    writeChannels([
      {
        id: 'api-key-channel',
        name: 'Anthropic',
        provider: 'anthropic',
        baseUrl: 'https://api.anthropic.com',
        apiKey: 'plain-api-key',
        models: [],
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
    ])

    await expect(channelManager.resolveChannelRuntimeApiKey('api-key-channel'))
      .resolves.toBe('plain-api-key')
  })
})

describe('ChatGPT（Codex）订阅目录升级', () => {
  const astra = { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', enabled: true, source: 'fetched' as const }

  test('Given 新订阅渠道 When 加载 Pi 目录 Then 不探测代理且包含唯一的 6.3 Astra 和已有 6.2', async () => {
    const proxy = spyOn(await import('./proxy-settings-service'), 'getEffectiveProxyUrlForProvider').mockResolvedValue(undefined)
    try {
      const result = await channelManager.fetchModels({ provider: 'openai-codex', baseUrl: '', apiKey: '' })
      expect(proxy).not.toHaveBeenCalled()
      expect(result.success).toBe(true)
      expect(result.models.filter(model => model.id === astra.id)).toEqual([astra])
      expect(result.models.map(model => model.id)).toEqual(expect.arrayContaining(['gpt-6.2-astra', 'gpt-6.2-sol']))
    } finally {
      proxy.mockRestore()
    }
  })

  test('Given 旧订阅、手工停用项和独立 API Key 渠道 When 再次读取 Then 只为缺项的订阅追加一次', async () => {
    const saved = ['gpt-6-astra', 'gpt-6.2-astra', 'gpt-6.2-sol'].map(id => ({ id, name: id, enabled: false }))
    const manual = [...saved, { ...astra, name: '我的自定义名称', enabled: false, source: 'manual' as const }]
    const subscription = {
      id: 'subscription', name: '订阅', provider: 'openai-codex', baseUrl: '',
      apiKey: serializeCodexCredentials({ access: 'fixture-token', refresh: 'fixture-refresh', expires: Date.now() + 3_600_000 }),
      models: saved, enabled: true, createdAt: 1, updatedAt: 1,
    }
    writeChannels([
      subscription,
      { ...subscription, id: 'manual', models: manual, enabled: false },
      { ...subscription, id: 'api', provider: 'openai', apiKey: 'fixture-api' },
    ])
    expect(channelManager.getChannelById('subscription')?.models).toEqual([...saved, astra])
    expect(channelManager.getChannelById('manual')).toMatchObject({ models: manual, enabled: false })
    expect(channelManager.getChannelById('api')?.models).toEqual(saved)
    await expect(channelManager.resolveChannelRuntimeApiKey('subscription')).resolves.toBe('fixture-token')
    channelManager.updateChannel('subscription', { models: saved })
    expect(channelManager.getChannelById('subscription')?.models).toEqual(saved)
  })
})

describe('MiniMax 模型目录', () => {
  test('Given 已有 MiniMax 渠道 When 读取新版配置 Then 仅补入缺失候选且保留模型选择', () => {
    const models = [
      { id: 'MiniMax-M3', name: '之前的模型', enabled: true },
      { id: 'minimax-m4', name: '手动录入', enabled: false, source: 'manual' as const },
    ]
    writeChannels([{
      id: 'minimax-channel', name: 'MiniMax', provider: 'minimax', baseUrl: 'https://api.minimaxi.com/anthropic',
      apiKey: 'fixture', models, enabled: true, createdAt: 1, updatedAt: 1,
    }])
    expect(channelManager.getChannelById('minimax-channel')?.models).toEqual([
      ...models, { id: 'MiniMax-M3.1-Flash', name: 'MiniMax M3.1 Flash', enabled: true },
    ])
    channelManager.updateChannel('minimax-channel', { models })
    expect(channelManager.getChannelById('minimax-channel')?.models).toEqual(models)
  })

  test('Given MiniMax 目录返回新版与媒体型号 When 拉取 Then 新版对话模型优先且 ID 保持原样', async () => {
    const gateway = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request) {
        if (new URL(request.url).pathname !== '/anthropic/v1/models') return new Response(null, { status: 404 })
        if (request.headers.get('authorization') !== 'Bearer fixture') return new Response(null, { status: 401 })
        return Response.json({ data: [
          { id: 'MiniMax-M3' },
          { id: 'MiniMax-H3-Image' },
          { id: 'MiniMax-M3.1-Flash', reasoning: true },
          { id: 'gateway/MiniMax-M4.1-Preview' },
          { id: 'MiniMax-M4' },
        ] })
      },
    })
    try {
      const result = await channelManager.fetchModels({ provider: 'minimax', baseUrl: `${gateway.url}anthropic`, apiKey: 'fixture' })
      expect(result.success).toBe(true)
      expect(result.models.map(model => model.id)).toEqual([
        'gateway/MiniMax-M4.1-Preview', 'MiniMax-M4', 'MiniMax-M3.1-Flash', 'MiniMax-M3',
      ])
      expect(result.models.find(model => model.id === 'MiniMax-M3.1-Flash')?.reasoning).toBeUndefined()
    } finally {
      await gateway.stop(true)
    }
  })
})
