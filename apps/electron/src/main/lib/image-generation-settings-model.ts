/**
 * 生图设置的数据模型（纯函数，不依赖 Electron）。
 *
 * v2 支持多个供应商：每个供应商有自己的 API URL、加密 Key 和启用的模型；
 * 全局只选一个「默认供应商 + 默认模型」，GenerateImage 固定使用它。
 * v1（单供应商）读入时自动迁移为一个名为「默认」的供应商，原数据不丢。
 */

import type {
  ImageGenerationProviderUpdate,
  ImageGenerationProviderView,
  ImageGenerationSettingsUpdate,
  ImageGenerationSettingsView,
} from '@proma/shared'

export interface StoredImageProvider {
  id: string
  name: string
  baseUrl: string
  apiKeyEncrypted?: string
  enabledModels: string[]
}

export interface StoredImageGenerationSettings {
  version: 2
  enabled: boolean
  defaultProviderId?: string
  defaultModel: string
  defaultSize: string
  providers: StoredImageProvider[]
  updatedAt?: number
}

const LEGACY_PROVIDER_ID = 'default'
const MAX_PROVIDERS = 20
const MAX_MODELS_PER_PROVIDER = 200

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function uniqueModels(models: unknown): string[] {
  if (!Array.isArray(models)) return []
  const seen = new Set<string>()
  for (const item of models) {
    const id = str(item).trim()
    if (id && id.length <= 300) seen.add(id)
  }
  return Array.from(seen).slice(0, MAX_MODELS_PER_PROVIDER)
}

/** 由 URL 生成默认显示名，例如 https://api.example.com/v1 → api.example.com */
export function providerNameFromUrl(baseUrl: string): string {
  try { return new URL(baseUrl).host || '默认' } catch { return '默认' }
}

/** 读入磁盘数据并迁移到 v2；任何字段缺失都给安全默认值。 */
export function migrateImageGenerationSettings(raw: unknown): StoredImageGenerationSettings {
  const stored = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const base = {
    enabled: stored.enabled === true,
    defaultModel: str(stored.defaultModel).trim(),
    defaultSize: str(stored.defaultSize),
    updatedAt: typeof stored.updatedAt === 'number' ? stored.updatedAt : undefined,
  }
  if (Array.isArray(stored.providers)) {
    const providers: StoredImageProvider[] = []
    for (const item of stored.providers) {
      if (!item || typeof item !== 'object') continue
      const entry = item as Record<string, unknown>
      const id = str(entry.id).trim()
      if (!id || providers.some((provider) => provider.id === id)) continue
      providers.push({
        id,
        name: str(entry.name).trim() || providerNameFromUrl(str(entry.baseUrl)),
        baseUrl: str(entry.baseUrl).trim(),
        ...(typeof entry.apiKeyEncrypted === 'string' && entry.apiKeyEncrypted ? { apiKeyEncrypted: entry.apiKeyEncrypted } : {}),
        enabledModels: uniqueModels(entry.enabledModels),
      })
    }
    const defaultProviderId = str(stored.defaultProviderId)
    return {
      version: 2,
      ...base,
      providers,
      ...(providers.some((provider) => provider.id === defaultProviderId) ? { defaultProviderId } : providers[0] ? { defaultProviderId: providers[0].id } : {}),
    }
  }
  // v1：单供应商
  const baseUrl = str(stored.baseUrl).trim()
  const apiKeyEncrypted = typeof stored.apiKeyEncrypted === 'string' && stored.apiKeyEncrypted ? stored.apiKeyEncrypted : undefined
  if (!baseUrl && !apiKeyEncrypted) return { version: 2, ...base, providers: [] }
  return {
    version: 2,
    ...base,
    defaultProviderId: LEGACY_PROVIDER_ID,
    providers: [{
      id: LEGACY_PROVIDER_ID,
      name: providerNameFromUrl(baseUrl),
      baseUrl,
      ...(apiKeyEncrypted ? { apiKeyEncrypted } : {}),
      enabledModels: base.defaultModel ? [base.defaultModel] : [],
    }],
  }
}

export function getDefaultImageProvider(settings: StoredImageGenerationSettings): StoredImageProvider | undefined {
  return settings.providers.find((provider) => provider.id === settings.defaultProviderId)
}

/** 给渲染层的视图：不含任何 Key；保留旧字段（默认供应商的 URL 与 Key 状态）以兼容旧调用。 */
export function toImageGenerationSettingsView(settings: StoredImageGenerationSettings): ImageGenerationSettingsView {
  const provider = getDefaultImageProvider(settings)
  const providers: ImageGenerationProviderView[] = settings.providers.map((item) => ({
    id: item.id,
    name: item.name,
    baseUrl: item.baseUrl,
    hasApiKey: Boolean(item.apiKeyEncrypted),
    enabledModels: [...item.enabledModels],
  }))
  return {
    enabled: settings.enabled,
    baseUrl: provider?.baseUrl ?? '',
    defaultModel: settings.defaultModel,
    defaultSize: settings.defaultSize,
    hasApiKey: Boolean(provider?.apiKeyEncrypted),
    ...(settings.updatedAt !== undefined ? { updatedAt: settings.updatedAt } : {}),
    ...(settings.defaultProviderId ? { defaultProviderId: settings.defaultProviderId } : {}),
    providers,
  }
}

export interface ApplyUpdateDeps {
  /** URL 规范化（校验协议等），失败时抛错 */
  normalizeBaseUrl: (url: string) => string
  /** 加密 Key */
  encrypt: (key: string) => string
  /** 默认尺寸按模型能力校正 */
  resolveDefaultSize: (size: string, model: string) => string
  /** 新供应商 ID */
  newId: () => string
  now: () => number
}

function applyProviderUpdates(previous: StoredImageProvider[], updates: ImageGenerationProviderUpdate[], deps: ApplyUpdateDeps): StoredImageProvider[] {
  if (!Array.isArray(updates)) throw new Error('生图供应商列表格式无效')
  if (updates.length > MAX_PROVIDERS) throw new Error(`生图供应商最多 ${MAX_PROVIDERS} 个`)
  const result: StoredImageProvider[] = []
  for (const update of updates) {
    if (!update || typeof update.name !== 'string' || typeof update.baseUrl !== 'string') throw new Error('生图供应商格式无效')
    const existing = update.id ? previous.find((item) => item.id === update.id) : undefined
    const id = existing?.id ?? deps.newId()
    const baseUrl = update.baseUrl.trim() ? deps.normalizeBaseUrl(update.baseUrl) : ''
    let apiKeyEncrypted = update.clearApiKey ? undefined : existing?.apiKeyEncrypted
    if (typeof update.apiKey === 'string' && update.apiKey.trim()) apiKeyEncrypted = deps.encrypt(update.apiKey.trim())
    result.push({
      id,
      name: update.name.trim().slice(0, 60) || providerNameFromUrl(baseUrl),
      baseUrl,
      ...(apiKeyEncrypted ? { apiKeyEncrypted } : {}),
      enabledModels: uniqueModels(update.enabledModels),
    })
  }
  return result
}

/**
 * 应用一次保存。新格式（带 providers）整体替换供应商列表；
 * 旧格式（只有 baseUrl/apiKey）只改默认供应商，兼容旧版设置页。
 */
export function applyImageGenerationSettingsUpdate(
  previous: StoredImageGenerationSettings,
  input: ImageGenerationSettingsUpdate,
  deps: ApplyUpdateDeps,
): StoredImageGenerationSettings {
  if (!input || typeof input.enabled !== 'boolean' || typeof input.defaultModel !== 'string') throw new Error('生图设置格式无效')
  const defaultModel = input.defaultModel.trim()
  if (defaultModel.length > 300) throw new Error('生图模型 ID 过长')

  let providers: StoredImageProvider[]
  let defaultProviderId: string | undefined
  if (Array.isArray(input.providers)) {
    providers = applyProviderUpdates(previous.providers, input.providers, deps)
    const requested = input.defaultProviderId
    const byIndex = typeof input.defaultProviderIndex === 'number' ? providers[input.defaultProviderIndex]?.id : undefined
    defaultProviderId = providers.find((item) => item.id === requested)?.id ?? byIndex ?? providers[0]?.id
  } else {
    if (typeof input.baseUrl !== 'string') throw new Error('生图设置格式无效')
    const current = getDefaultImageProvider(previous)
    const legacy: ImageGenerationProviderUpdate = {
      ...(current ? { id: current.id } : {}),
      name: current?.name ?? '',
      baseUrl: input.baseUrl,
      ...(input.apiKey !== undefined ? { apiKey: input.apiKey } : {}),
      ...(input.clearApiKey ? { clearApiKey: true } : {}),
      enabledModels: Array.from(new Set([...(current?.enabledModels ?? []), ...(defaultModel ? [defaultModel] : [])])),
    }
    const rest = previous.providers.filter((item) => item.id !== current?.id)
    const [updated] = applyProviderUpdates(current ? [current] : [], [legacy], deps)
    providers = updated && (updated.baseUrl || updated.apiKeyEncrypted) ? [updated, ...rest] : rest
    defaultProviderId = updated && providers.includes(updated) ? updated.id : providers[0]?.id
  }

  const provider = providers.find((item) => item.id === defaultProviderId)
  if (provider && defaultModel && !provider.enabledModels.includes(defaultModel)) {
    provider.enabledModels = [defaultModel, ...provider.enabledModels].slice(0, MAX_MODELS_PER_PROVIDER)
  }
  if (input.enabled && (!provider || !provider.baseUrl || !provider.apiKeyEncrypted || !defaultModel)) {
    throw new Error('启用生图前请为默认供应商填写 API URL、Key，并选择默认模型')
  }
  const defaultSize = deps.resolveDefaultSize(input.defaultSize ?? previous.defaultSize, defaultModel)
  return {
    version: 2,
    enabled: input.enabled,
    ...(defaultProviderId ? { defaultProviderId } : {}),
    defaultModel,
    defaultSize,
    providers,
    updatedAt: deps.now(),
  }
}
