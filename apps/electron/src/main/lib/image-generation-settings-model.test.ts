import { describe, expect, test } from 'bun:test'
import {
  applyImageGenerationSettingsUpdate,
  migrateImageGenerationSettings,
  toImageGenerationSettingsView,
  type ApplyUpdateDeps,
} from './image-generation-settings-model'

let seq = 0
const deps: ApplyUpdateDeps = {
  normalizeBaseUrl: (url) => url.trim().replace(/\/+$/, ''),
  encrypt: (key) => `enc(${key})`,
  resolveDefaultSize: (size) => size,
  newId: () => `p${++seq}`,
  now: () => 42,
}

const v1 = { enabled: true, baseUrl: 'https://relay.example.com/v1', defaultModel: 'gpt-image-2', defaultSize: '', apiKeyEncrypted: 'enc(old)', updatedAt: 1 }

describe('生图设置：多供应商', () => {
  test('Given 旧版单供应商配置 When 读取 Then 迁移为一个默认供应商且 Key、默认模型都保留', () => {
    const migrated = migrateImageGenerationSettings(v1)
    expect(migrated.providers).toEqual([{ id: 'default', name: 'relay.example.com', baseUrl: 'https://relay.example.com/v1', apiKeyEncrypted: 'enc(old)', enabledModels: ['gpt-image-2'] }])
    expect(migrated.defaultProviderId).toBe('default')
    const view = toImageGenerationSettingsView(migrated)
    expect(view.baseUrl).toBe('https://relay.example.com/v1')
    expect(view.hasApiKey).toBe(true)
    expect(JSON.stringify(view)).not.toContain('enc(old)')
  })

  test('Given 空配置 When 读取 Then 没有供应商且未启用', () => {
    const migrated = migrateImageGenerationSettings(undefined)
    expect(migrated.providers).toEqual([])
    expect(migrated.enabled).toBe(false)
  })

  test('Given 新增第二个供应商并设为默认 When 保存 Then 两个供应商各自保留 Key 与启用模型', () => {
    const previous = migrateImageGenerationSettings(v1)
    const next = applyImageGenerationSettingsUpdate(previous, {
      enabled: true,
      defaultModel: 'flux-2-pro',
      providers: [
        { id: 'default', name: '中转站', baseUrl: 'https://relay.example.com/v1', enabledModels: ['gpt-image-2', 'gpt-image-2.5'] },
        { name: 'Flux 官方', baseUrl: 'https://api.flux.example/v1/', apiKey: 'new-key', enabledModels: ['flux-2-pro'] },
      ],
      defaultProviderIndex: 1,
    }, deps)
    expect(next.providers[0]).toMatchObject({ id: 'default', name: '中转站', apiKeyEncrypted: 'enc(old)', enabledModels: ['gpt-image-2', 'gpt-image-2.5'] })
    expect(next.providers[1]).toMatchObject({ name: 'Flux 官方', baseUrl: 'https://api.flux.example/v1', apiKeyEncrypted: 'enc(new-key)', enabledModels: ['flux-2-pro'] })
    expect(next.defaultProviderId).toBe(next.providers[1]!.id)
    expect(next.defaultModel).toBe('flux-2-pro')
  })

  test('Given 默认模型不在默认供应商的启用列表 When 保存 Then 自动加入启用列表', () => {
    const next = applyImageGenerationSettingsUpdate(migrateImageGenerationSettings(v1), {
      enabled: true, defaultModel: 'gpt-image-2.5', defaultProviderId: 'default',
      providers: [{ id: 'default', name: 'r', baseUrl: 'https://relay.example.com/v1', enabledModels: ['gpt-image-2'] }],
    }, deps)
    expect(next.providers[0]!.enabledModels).toEqual(['gpt-image-2.5', 'gpt-image-2'])
  })

  test('Given 列表里去掉某个供应商 When 保存 Then 它被移除，默认改为剩下的第一个', () => {
    const two = applyImageGenerationSettingsUpdate(migrateImageGenerationSettings(v1), {
      enabled: false, defaultModel: '', providers: [
        { id: 'default', name: 'a', baseUrl: 'https://a.example', enabledModels: [] },
        { name: 'b', baseUrl: 'https://b.example', apiKey: 'k', enabledModels: ['m'] },
      ],
    }, deps)
    const removed = applyImageGenerationSettingsUpdate(two, { enabled: false, defaultModel: '', defaultProviderId: 'default', providers: [{ id: two.providers[1]!.id, name: 'b', baseUrl: 'https://b.example', enabledModels: ['m'] }] }, deps)
    expect(removed.providers.map((item) => item.name)).toEqual(['b'])
    expect(removed.defaultProviderId).toBe(two.providers[1]!.id)
  })

  test('Given 启用但默认供应商没有 Key When 保存 Then 拒绝', () => {
    expect(() => applyImageGenerationSettingsUpdate(migrateImageGenerationSettings(undefined), {
      enabled: true, defaultModel: 'm', providers: [{ name: 'x', baseUrl: 'https://x.example', enabledModels: ['m'] }],
    }, deps)).toThrow('启用生图前')
  })

  test('Given 旧版设置页只传 baseUrl/apiKey When 保存 Then 只更新默认供应商，其他供应商不受影响', () => {
    const two = applyImageGenerationSettingsUpdate(migrateImageGenerationSettings(v1), {
      enabled: true, defaultModel: 'gpt-image-2', defaultProviderId: 'default', providers: [
        { id: 'default', name: 'a', baseUrl: 'https://relay.example.com/v1', enabledModels: ['gpt-image-2'] },
        { name: 'b', baseUrl: 'https://b.example', apiKey: 'k', enabledModels: ['m'] },
      ],
    }, deps)
    const legacy = applyImageGenerationSettingsUpdate(two, { enabled: true, baseUrl: 'https://relay2.example.com/v1', defaultModel: 'gpt-image-2', apiKey: 'rotated' }, deps)
    expect(legacy.providers).toHaveLength(2)
    expect(legacy.providers[0]).toMatchObject({ id: 'default', baseUrl: 'https://relay2.example.com/v1', apiKeyEncrypted: 'enc(rotated)' })
    expect(legacy.providers[1]).toMatchObject({ name: 'b', apiKeyEncrypted: 'enc(k)' })
  })
})
