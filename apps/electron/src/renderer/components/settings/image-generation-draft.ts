/**
 * 生图设置页的草稿模型（纯函数，不依赖 React / Electron）。
 *
 * 设置页里的所有编辑都落在「草稿」上，点保存时才整体提交：
 * - 草稿 ↔ 保存格式：由 ImageGenerationSettingsView 生成草稿，再由草稿生成 ImageGenerationSettingsUpdate；
 * - 脏状态：与已保存的草稿比较，忽略界面内部 key 与无意义的空白差异；
 * - 默认供应商 / 默认模型的联动：默认模型必须属于默认供应商已启用的模型，否则为空。
 */

import type {
  ImageGenerationModel,
  ImageGenerationProviderUpdate,
  ImageGenerationSettingsUpdate,
  ImageGenerationSettingsView,
} from '@proma/shared'

/** 与主进程 image-generation-settings-model.ts 的上限保持一致 */
export const MAX_IMAGE_PROVIDERS = 20
export const MAX_MODELS_PER_PROVIDER = 200
export const MAX_MODEL_ID_LENGTH = 300

/** 草稿里的单个供应商 */
export interface ImageProviderDraft {
  /** 界面内稳定标识：新增时为临时 key，保存后沿用，避免卡片重新挂载丢焦点 */
  key: string
  /** 已保存供应商的 id；新增的没有 */
  id?: string
  name: string
  baseUrl: string
  /** 本次输入的新 Key；空表示保留已保存的 Key */
  apiKey: string
  hasApiKey: boolean
  /** 明确移除已保存的 Key（输入新 Key 会取消移除） */
  clearApiKey: boolean
  enabledModels: string[]
}

export interface ImageGenerationDraft {
  enabled: boolean
  /** 默认供应商的界面 key；没有供应商时为空字符串 */
  defaultProviderKey: string
  /** 必须是默认供应商已启用的模型，或为空 */
  defaultModel: string
  /** 空字符串表示交给接口默认值 */
  defaultSize: string
  providers: ImageProviderDraft[]
}

/** 默认模型下拉里的一组（一个供应商） */
export interface DefaultModelGroup {
  providerKey: string
  providerName: string
  models: string[]
}

/** 供应商卡片里的模型清单行 */
export interface ModelRow {
  id: string
  /** 名称像生图模型（仅提示） */
  imageHint: boolean
  /** 不在接口返回的清单里：手动添加，或尚未获取模型 */
  manual: boolean
}

function unique(models: readonly string[]): string[] {
  const seen = new Set<string>()
  for (const model of models) {
    const id = model.trim()
    if (id && id.length <= MAX_MODEL_ID_LENGTH) seen.add(id)
  }
  return Array.from(seen).slice(0, MAX_MODELS_PER_PROVIDER)
}

function hostOf(baseUrl: string): string {
  try { return new URL(baseUrl.trim()).host } catch { return '' }
}

/** 界面上显示的供应商名：名称 → URL 域名 → 序号 */
export function providerDisplayName(provider: Pick<ImageProviderDraft, 'name' | 'baseUrl'>, index: number): string {
  return provider.name.trim() || hostOf(provider.baseUrl) || `供应商 ${index + 1}`
}

/**
 * 由后端视图生成草稿。
 * keys 用于保存后沿用原来的界面 key（供应商顺序与提交时一致）；长度不符则忽略。
 */
export function draftFromView(view: ImageGenerationSettingsView, keys?: readonly string[]): ImageGenerationDraft {
  const source = Array.isArray(view.providers) ? view.providers : []
  const reuse = keys && keys.length === source.length ? keys : undefined
  const providers: ImageProviderDraft[] = source.map((provider, index) => ({
    key: reuse?.[index] ?? provider.id,
    id: provider.id,
    name: provider.name,
    baseUrl: provider.baseUrl,
    apiKey: '',
    hasApiKey: provider.hasApiKey,
    clearApiKey: false,
    enabledModels: [...provider.enabledModels],
  }))
  const defaultProvider = providers.find((provider) => provider.id === view.defaultProviderId) ?? providers[0]
  const defaultModel = defaultProvider && defaultProvider.enabledModels.includes(view.defaultModel) ? view.defaultModel : ''
  return {
    enabled: view.enabled && providers.length > 0,
    defaultProviderKey: defaultProvider?.key ?? '',
    defaultModel,
    defaultSize: view.defaultSize,
    providers,
  }
}

/** 新增供应商用的临时 key，保证与现有 key 不冲突 */
export function nextProviderKey(draft: ImageGenerationDraft): string {
  const used = new Set(draft.providers.map((provider) => provider.key))
  let index = 1
  while (used.has(`new-${index}`)) index += 1
  return `new-${index}`
}

export function createProviderDraft(key: string): ImageProviderDraft {
  return { key, name: '', baseUrl: '', apiKey: '', hasApiKey: false, clearApiKey: false, enabledModels: [] }
}

/** 新增一个空供应商；还没有默认供应商时，它自动成为默认 */
export function addProvider(draft: ImageGenerationDraft, key: string = nextProviderKey(draft)): ImageGenerationDraft {
  if (draft.providers.length >= MAX_IMAGE_PROVIDERS) return draft
  return {
    ...draft,
    defaultProviderKey: draft.defaultProviderKey || key,
    providers: [...draft.providers, createProviderDraft(key)],
  }
}

/** 新增的、什么都没填的供应商：删除时不必确认 */
export function isProviderBlank(provider: ImageProviderDraft): boolean {
  return !provider.id && !provider.name.trim() && !provider.baseUrl.trim() && !provider.apiKey.trim() && provider.enabledModels.length === 0
}

function patchProvider(draft: ImageGenerationDraft, key: string, patch: Partial<ImageProviderDraft>): ImageGenerationDraft {
  if (!draft.providers.some((provider) => provider.key === key)) return draft
  return { ...draft, providers: draft.providers.map((provider) => (provider.key === key ? { ...provider, ...patch } : provider)) }
}

/** 修改名称 / URL */
export function setProviderField(draft: ImageGenerationDraft, key: string, field: 'name' | 'baseUrl', value: string): ImageGenerationDraft {
  return patchProvider(draft, key, { [field]: value })
}

/** 输入新 Key：自动取消「移除 Key」 */
export function setProviderApiKey(draft: ImageGenerationDraft, key: string, apiKey: string): ImageGenerationDraft {
  return patchProvider(draft, key, { apiKey, ...(apiKey ? { clearApiKey: false } : {}) })
}

/**
 * 标记移除已保存的 Key（restore=true 撤销）。
 * 移除默认供应商的 Key 后它无法生图，同时关闭启用开关。
 */
export function setProviderKeyCleared(draft: ImageGenerationDraft, key: string, cleared: boolean): ImageGenerationDraft {
  const next = patchProvider(draft, key, { clearApiKey: cleared, ...(cleared ? { apiKey: '' } : {}) })
  return cleared && key === draft.defaultProviderKey ? { ...next, enabled: false } : next
}

/** 默认供应商切换后，默认模型沿用仍然可用的，否则取它的第一个已启用模型 */
function reconcileDefaultModel(draft: ImageGenerationDraft): ImageGenerationDraft {
  const provider = draft.providers.find((item) => item.key === draft.defaultProviderKey)
  if (!provider) return { ...draft, defaultProviderKey: '', defaultModel: '', enabled: false }
  if (draft.defaultModel && provider.enabledModels.includes(draft.defaultModel)) return draft
  return { ...draft, defaultModel: provider.enabledModels[0] ?? '' }
}

/** 整体替换某个供应商的已启用模型；若影响到默认供应商，默认模型随之校正 */
export function setProviderModels(draft: ImageGenerationDraft, key: string, models: readonly string[]): ImageGenerationDraft {
  const next = patchProvider(draft, key, { enabledModels: unique(models) })
  return key === draft.defaultProviderKey ? reconcileDefaultModel(next) : next
}

/** 勾选 / 取消勾选一批模型（保持原有顺序，新增的追加在后） */
export function toggleProviderModels(draft: ImageGenerationDraft, key: string, ids: readonly string[], on: boolean): ImageGenerationDraft {
  const provider = draft.providers.find((item) => item.key === key)
  if (!provider) return draft
  const touched = new Set(ids)
  const next = on
    ? [...provider.enabledModels, ...ids.filter((id) => !provider.enabledModels.includes(id))]
    : provider.enabledModels.filter((id) => !touched.has(id))
  return setProviderModels(draft, key, next)
}

/** 手动添加一个模型 ID；空、过长、已存在时原样返回 */
export function addManualModel(draft: ImageGenerationDraft, key: string, rawId: string): ImageGenerationDraft {
  const id = rawId.trim()
  const provider = draft.providers.find((item) => item.key === key)
  if (!provider || !id || id.length > MAX_MODEL_ID_LENGTH || provider.enabledModels.includes(id)) return draft
  return toggleProviderModels(draft, key, [id], true)
}

/** 设为默认供应商；默认模型校正为该供应商可用的模型 */
export function setDefaultProvider(draft: ImageGenerationDraft, key: string): ImageGenerationDraft {
  if (!draft.providers.some((provider) => provider.key === key)) return draft
  return reconcileDefaultModel({ ...draft, defaultProviderKey: key })
}

/** 在默认模型下拉里选择「供应商 + 模型」；模型必须已在该供应商启用 */
export function selectDefaultModel(draft: ImageGenerationDraft, providerKey: string, model: string): ImageGenerationDraft {
  const provider = draft.providers.find((item) => item.key === providerKey)
  if (!provider || !provider.enabledModels.includes(model)) return draft
  return { ...draft, defaultProviderKey: providerKey, defaultModel: model }
}

/**
 * 删除供应商。删除的是默认供应商时，默认改给 successorKey（缺省取剩下的第一个）；
 * 一个都不剩则清空默认并关闭启用。
 */
export function removeProvider(draft: ImageGenerationDraft, key: string, successorKey?: string): ImageGenerationDraft {
  if (!draft.providers.some((provider) => provider.key === key)) return draft
  const providers = draft.providers.filter((provider) => provider.key !== key)
  if (providers.length === 0) return { ...draft, providers, enabled: false, defaultProviderKey: '', defaultModel: '' }
  if (key !== draft.defaultProviderKey) return { ...draft, providers }
  const successor = providers.find((provider) => provider.key === successorKey) ?? providers[0]!
  return reconcileDefaultModel({ ...draft, providers, defaultProviderKey: successor.key, defaultModel: '' })
}

/** 默认模型下拉的数据：只含已启用的模型，按供应商分组，没有模型的供应商不出现 */
export function listDefaultModelGroups(draft: ImageGenerationDraft): DefaultModelGroup[] {
  return draft.providers
    .map((provider, index): DefaultModelGroup => ({
      providerKey: provider.key,
      providerName: providerDisplayName(provider, index),
      models: provider.enabledModels,
    }))
    .filter((group) => group.models.length > 0)
}

/** Select 的值需要是单个字符串：把「供应商 + 模型」编码进去 */
export function encodeModelChoice(providerKey: string, model: string): string {
  return JSON.stringify([providerKey, model])
}

export function decodeModelChoice(value: string): { providerKey: string; model: string } | null {
  try {
    const parsed: unknown = JSON.parse(value)
    if (Array.isArray(parsed) && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') return { providerKey: parsed[0], model: parsed[1] }
  } catch { /* 无效值按未选择处理 */ }
  return null
}

/** 当前默认选择对应的 Select 值；默认模型为空时返回空字符串（显示占位符） */
export function currentModelChoice(draft: ImageGenerationDraft): string {
  return draft.defaultProviderKey && draft.defaultModel ? encodeModelChoice(draft.defaultProviderKey, draft.defaultModel) : ''
}

/**
 * 供应商卡片里的模型清单：接口返回的在前（疑似生图的排最前、其余保持接口顺序），
 * 已启用但不在接口清单里的（手动添加）追加在后。
 */
export function buildModelRows(fetched: readonly ImageGenerationModel[], enabled: readonly string[]): ModelRow[] {
  const known = new Set(fetched.map((model) => model.id))
  const fromApi: ModelRow[] = fetched.map((model) => ({ id: model.id, imageHint: model.imageHint, manual: false }))
  const hinted = fromApi.filter((row) => row.imageHint)
  const others = fromApi.filter((row) => !row.imageHint)
  const manual: ModelRow[] = enabled.filter((id) => !known.has(id)).map((id) => ({ id, imageHint: false, manual: true }))
  return [...hinted, ...others, ...manual]
}

/** 按关键字过滤（不区分大小写，空关键字返回全部） */
export function filterModelRows(rows: readonly ModelRow[], query: string): ModelRow[] {
  const keyword = query.trim().toLowerCase()
  return keyword ? rows.filter((row) => row.id.toLowerCase().includes(keyword)) : [...rows]
}

function hasUsableKey(provider: ImageProviderDraft): boolean {
  return Boolean(provider.apiKey.trim()) || (provider.hasApiKey && !provider.clearApiKey)
}

/** 启用前还缺什么（与后端校验一致，只用来给出提前提示；最终以后端为准） */
export function describeEnableBlockers(draft: ImageGenerationDraft): string[] {
  const provider = draft.providers.find((item) => item.key === draft.defaultProviderKey)
  if (!provider) return ['先添加一个供应商']
  const issues: string[] = []
  if (!provider.baseUrl.trim()) issues.push('填写默认供应商的 API URL')
  if (!hasUsableKey(provider)) issues.push('填写默认供应商的 API Key')
  if (!draft.defaultModel.trim()) issues.push('选择默认模型')
  return issues
}

/** 由草稿生成提交给主进程的更新：整体替换供应商列表，空 Key 表示保留已保存的 */
export function buildSettingsUpdate(draft: ImageGenerationDraft): ImageGenerationSettingsUpdate {
  const providers: ImageGenerationProviderUpdate[] = draft.providers.map((provider) => {
    const apiKey = provider.apiKey.trim()
    return {
      ...(provider.id ? { id: provider.id } : {}),
      name: provider.name.trim(),
      baseUrl: provider.baseUrl.trim(),
      ...(apiKey ? { apiKey } : {}),
      ...(provider.clearApiKey && !apiKey ? { clearApiKey: true } : {}),
      enabledModels: unique(provider.enabledModels),
    }
  })
  const defaultIndex = draft.providers.findIndex((provider) => provider.key === draft.defaultProviderKey)
  const defaultProvider = draft.providers[defaultIndex]
  return {
    enabled: draft.enabled,
    defaultModel: draft.defaultModel.trim(),
    defaultSize: draft.defaultSize,
    providers,
    // 已保存的供应商用 id；新增的还没有 id，用它在列表里的下标
    ...(defaultProvider?.id ? { defaultProviderId: defaultProvider.id } : defaultIndex >= 0 ? { defaultProviderIndex: defaultIndex } : {}),
  }
}

/** 脏状态比较用的规范化形式：去掉界面 key，模型当集合比较，默认供应商用下标表示 */
function comparable(draft: ImageGenerationDraft): string {
  return JSON.stringify({
    enabled: draft.enabled,
    defaultModel: draft.defaultModel.trim(),
    defaultSize: draft.defaultSize,
    defaultIndex: draft.providers.findIndex((provider) => provider.key === draft.defaultProviderKey),
    providers: draft.providers.map((provider) => ({
      id: provider.id ?? null,
      name: provider.name.trim(),
      baseUrl: provider.baseUrl.trim(),
      apiKey: provider.apiKey.trim(),
      clearApiKey: provider.clearApiKey && !provider.apiKey.trim(),
      models: [...unique(provider.enabledModels)].sort(),
    })),
  })
}

/** 草稿相对已保存状态是否有改动 */
export function isDraftDirty(saved: ImageGenerationDraft, draft: ImageGenerationDraft): boolean {
  return comparable(saved) !== comparable(draft)
}

/** 去掉 Electron IPC 给错误加的前缀，只留下主进程抛出的中文原因 */
export function extractErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const message = raw.replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '').trim()
  return message || fallback
}
