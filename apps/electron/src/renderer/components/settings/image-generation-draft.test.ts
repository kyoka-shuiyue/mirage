import { describe, expect, test } from 'bun:test'
import type { ImageGenerationSettingsView } from '@proma/shared'
import {
  MAX_IMAGE_PROVIDERS,
  MAX_MODELS_PER_PROVIDER,
  addManualModel,
  addProvider,
  buildModelRows,
  buildSettingsUpdate,
  currentModelChoice,
  decodeModelChoice,
  describeEnableBlockers,
  draftFromView,
  encodeModelChoice,
  extractErrorMessage,
  filterModelRows,
  isDraftDirty,
  isProviderBlank,
  listDefaultModelGroups,
  nextProviderKey,
  providerDisplayName,
  removeProvider,
  selectDefaultModel,
  setDefaultProvider,
  setProviderApiKey,
  setProviderField,
  setProviderKeyCleared,
  setProviderModels,
  toggleProviderModels,
} from './image-generation-draft'

/** 迁移后的单供应商视图：一个以域名命名的供应商，已保存 Key，启用了默认模型 */
function migratedView(): ImageGenerationSettingsView {
  return {
    enabled: true,
    baseUrl: 'https://api.alpha.test/v1',
    defaultModel: 'gpt-image-1',
    defaultSize: '',
    hasApiKey: true,
    defaultProviderId: 'default',
    providers: [{ id: 'default', name: 'api.alpha.test', baseUrl: 'https://api.alpha.test/v1', hasApiKey: true, enabledModels: ['gpt-image-1'] }],
  }
}

function twoProviderView(): ImageGenerationSettingsView {
  return {
    enabled: true,
    baseUrl: 'https://api.alpha.test/v1',
    defaultModel: 'gpt-image-1',
    defaultSize: '1024x1024',
    hasApiKey: true,
    defaultProviderId: 'p1',
    providers: [
      { id: 'p1', name: 'Alpha', baseUrl: 'https://api.alpha.test/v1', hasApiKey: true, enabledModels: ['gpt-image-1', 'dall-e-3'] },
      { id: 'p2', name: 'Beta', baseUrl: 'https://api.beta.test/v1', hasApiKey: false, enabledModels: ['flux-pro'] },
    ],
  }
}

describe('由后端视图生成草稿', () => {
  test('迁移后的单供应商：生成一个默认供应商，Key 只保留「已保存」状态', () => {
    const draft = draftFromView(migratedView())
    expect(draft.providers).toHaveLength(1)
    expect(draft.providers[0]).toMatchObject({ key: 'default', id: 'default', name: 'api.alpha.test', apiKey: '', hasApiKey: true, clearApiKey: false })
    expect(draft.defaultProviderKey).toBe('default')
    expect(draft.defaultModel).toBe('gpt-image-1')
    expect(draft.enabled).toBe(true)
  })

  test('没有供应商时：草稿为空且不能处于启用状态', () => {
    const draft = draftFromView({ enabled: true, baseUrl: '', defaultModel: '', defaultSize: '', hasApiKey: false, providers: [] })
    expect(draft.providers).toEqual([])
    expect(draft.defaultProviderKey).toBe('')
    expect(draft.enabled).toBe(false)
  })

  test('视图缺少默认供应商 id 时，取第一个；默认模型不属于它则清空', () => {
    const view = { ...twoProviderView(), defaultProviderId: undefined, defaultModel: 'not-enabled' }
    const draft = draftFromView(view)
    expect(draft.defaultProviderKey).toBe('p1')
    expect(draft.defaultModel).toBe('')
  })

  test('保存后沿用原界面 key；数量对不上时退回使用 id', () => {
    const view = twoProviderView()
    expect(draftFromView(view, ['new-1', 'p2']).providers.map((provider) => provider.key)).toEqual(['new-1', 'p2'])
    expect(draftFromView(view, ['new-1']).providers.map((provider) => provider.key)).toEqual(['p1', 'p2'])
    expect(draftFromView(view, ['new-1', 'p2']).defaultProviderKey).toBe('new-1')
  })
})

describe('由草稿生成保存请求', () => {
  test('已保存的供应商带 id；Key 留空时不提交 apiKey，默认供应商用 id 表示', () => {
    const update = buildSettingsUpdate(draftFromView(migratedView()))
    expect(update).toEqual({
      enabled: true,
      defaultModel: 'gpt-image-1',
      defaultSize: '',
      providers: [{ id: 'default', name: 'api.alpha.test', baseUrl: 'https://api.alpha.test/v1', enabledModels: ['gpt-image-1'] }],
      defaultProviderId: 'default',
    })
    expect('apiKey' in update.providers![0]!).toBe(false)
    expect('clearApiKey' in update.providers![0]!).toBe(false)
  })

  test('新增供应商不带 id；它是默认时用 defaultProviderIndex 指向它在列表里的位置', () => {
    let draft = draftFromView(migratedView())
    draft = addProvider(draft, 'new-1')
    draft = setProviderField(draft, 'new-1', 'name', ' Beta ')
    draft = setProviderField(draft, 'new-1', 'baseUrl', ' https://api.beta.test/v1 ')
    draft = setProviderApiKey(draft, 'new-1', '  sk-beta  ')
    draft = toggleProviderModels(draft, 'new-1', ['flux-pro', 'flux-dev'], true)
    draft = setDefaultProvider(draft, 'new-1')
    draft = selectDefaultModel(draft, 'new-1', 'flux-dev')
    const update = buildSettingsUpdate(draft)
    expect(update.providers).toHaveLength(2)
    expect(update.providers![0]).toMatchObject({ id: 'default' })
    expect(update.providers![1]).toEqual({ name: 'Beta', baseUrl: 'https://api.beta.test/v1', apiKey: 'sk-beta', enabledModels: ['flux-pro', 'flux-dev'] })
    expect('id' in update.providers![1]!).toBe(false)
    expect(update.defaultProviderIndex).toBe(1)
    expect('defaultProviderId' in update).toBe(false)
    expect(update.defaultModel).toBe('flux-dev')
  })

  test('移除 Key 才提交 clearApiKey；同时输入了新 Key 时只提交新 Key', () => {
    let draft = draftFromView(twoProviderView())
    draft = setProviderKeyCleared(draft, 'p1', true)
    expect(buildSettingsUpdate(draft).providers![0]).toMatchObject({ id: 'p1', clearApiKey: true })
    draft = setProviderApiKey(draft, 'p1', 'sk-new')
    const provider = buildSettingsUpdate(draft).providers![0]!
    expect(provider.apiKey).toBe('sk-new')
    expect('clearApiKey' in provider).toBe(false)
  })

  test('没有供应商时：不带默认供应商字段，列表为空（整体替换即删除全部）', () => {
    const update = buildSettingsUpdate(draftFromView({ enabled: false, baseUrl: '', defaultModel: '', defaultSize: '', hasApiKey: false, providers: [] }))
    expect(update.providers).toEqual([])
    expect('defaultProviderId' in update).toBe(false)
    expect('defaultProviderIndex' in update).toBe(false)
  })

  test('模型 ID 去空白、去重；删除供应商 = 它不在提交的列表里', () => {
    let draft = draftFromView(twoProviderView())
    draft = setProviderModels(draft, 'p2', [' flux-pro ', 'flux-pro', '', 'flux-dev'])
    draft = removeProvider(draft, 'p1')
    const update = buildSettingsUpdate(draft)
    expect(update.providers).toEqual([{ id: 'p2', name: 'Beta', baseUrl: 'https://api.beta.test/v1', enabledModels: ['flux-pro', 'flux-dev'] }])
    expect(update.defaultProviderId).toBe('p2')
  })
})

describe('脏状态', () => {
  const saved = draftFromView(twoProviderView())

  test('未改动、只改空白、只调换模型顺序：不算改动', () => {
    expect(isDraftDirty(saved, draftFromView(twoProviderView()))).toBe(false)
    expect(isDraftDirty(saved, setProviderField(saved, 'p1', 'name', ' Alpha '))).toBe(false)
    expect(isDraftDirty(saved, setProviderModels(saved, 'p1', ['dall-e-3', 'gpt-image-1']))).toBe(false)
  })

  test('改了任何一项都算改动：开关、尺寸、名称、URL、模型、默认选择、输入的 Key、移除 Key', () => {
    expect(isDraftDirty(saved, { ...saved, enabled: false })).toBe(true)
    expect(isDraftDirty(saved, { ...saved, defaultSize: '1536x1024' })).toBe(true)
    expect(isDraftDirty(saved, setProviderField(saved, 'p1', 'name', 'Alpha 2'))).toBe(true)
    expect(isDraftDirty(saved, setProviderField(saved, 'p2', 'baseUrl', 'https://other.test/v1'))).toBe(true)
    expect(isDraftDirty(saved, toggleProviderModels(saved, 'p2', ['flux-dev'], true))).toBe(true)
    expect(isDraftDirty(saved, selectDefaultModel(saved, 'p1', 'dall-e-3'))).toBe(true)
    expect(isDraftDirty(saved, selectDefaultModel(saved, 'p2', 'flux-pro'))).toBe(true)
    expect(isDraftDirty(saved, setProviderApiKey(saved, 'p2', 'sk-x'))).toBe(true)
    expect(isDraftDirty(saved, setProviderKeyCleared(saved, 'p1', true))).toBe(true)
  })

  test('新增、删除供应商算改动；改回去后恢复为未改动', () => {
    const added = addProvider(saved)
    expect(isDraftDirty(saved, added)).toBe(true)
    expect(isDraftDirty(saved, removeProvider(added, 'new-1'))).toBe(false)
    expect(isDraftDirty(saved, removeProvider(saved, 'p2'))).toBe(true)
    const toggled = toggleProviderModels(toggleProviderModels(saved, 'p2', ['flux-dev'], true), 'p2', ['flux-dev'], false)
    expect(isDraftDirty(saved, toggled)).toBe(false)
  })

  test('保存后以新的草稿为基准：沿用界面 key 不会被当成改动', () => {
    const draft = addProvider(saved, 'new-1')
    const view = { ...twoProviderView(), providers: [...twoProviderView().providers, { id: 'p3', name: '', baseUrl: '', hasApiKey: false, enabledModels: [] }] }
    const afterSave = draftFromView(view, draft.providers.map((provider) => provider.key))
    expect(afterSave.providers[2]).toMatchObject({ key: 'new-1', id: 'p3' })
    expect(isDraftDirty(afterSave, afterSave)).toBe(false)
  })
})

describe('默认供应商与默认模型联动', () => {
  const base = draftFromView(twoProviderView())

  test('设为默认供应商：默认模型沿用仍可用的，否则取它的第一个已启用模型', () => {
    const switched = setDefaultProvider(base, 'p2')
    expect(switched.defaultProviderKey).toBe('p2')
    expect(switched.defaultModel).toBe('flux-pro')
    const noModels = setDefaultProvider(setProviderModels(base, 'p2', []), 'p2')
    expect(noModels.defaultModel).toBe('')
    const sameModel = setDefaultProvider(toggleProviderModels(base, 'p2', ['gpt-image-1'], true), 'p2')
    expect(sameModel.defaultModel).toBe('gpt-image-1')
  })

  test('从下拉里选择「供应商 + 模型」同时改变默认供应商与默认模型', () => {
    const picked = selectDefaultModel(base, 'p2', 'flux-pro')
    expect(picked).toMatchObject({ defaultProviderKey: 'p2', defaultModel: 'flux-pro' })
  })

  test('选了未启用的模型或不存在的供应商：忽略', () => {
    expect(selectDefaultModel(base, 'p2', 'dall-e-3')).toBe(base)
    expect(selectDefaultModel(base, 'ghost', 'x')).toBe(base)
    expect(setDefaultProvider(base, 'ghost')).toBe(base)
  })

  test('取消勾选默认模型：改用该供应商剩下的第一个；全取消则为空', () => {
    const one = toggleProviderModels(base, 'p1', ['gpt-image-1'], false)
    expect(one.defaultModel).toBe('dall-e-3')
    const none = toggleProviderModels(one, 'p1', ['dall-e-3'], false)
    expect(none.defaultModel).toBe('')
    expect(none.defaultProviderKey).toBe('p1')
  })

  test('默认供应商还没有默认模型时，勾选第一个模型会自动成为默认模型', () => {
    let draft = draftFromView({ enabled: false, baseUrl: '', defaultModel: '', defaultSize: '', hasApiKey: false, providers: [] })
    draft = addProvider(draft, 'new-1')
    expect(draft.defaultProviderKey).toBe('new-1')
    draft = addManualModel(draft, 'new-1', ' gpt-image-1 ')
    expect(draft.defaultModel).toBe('gpt-image-1')
    draft = addManualModel(draft, 'new-1', 'dall-e-3')
    expect(draft.defaultModel).toBe('gpt-image-1')
  })

  test('非默认供应商的模型变化不影响默认选择', () => {
    const next = toggleProviderModels(base, 'p2', ['flux-pro'], false)
    expect(next.defaultProviderKey).toBe('p1')
    expect(next.defaultModel).toBe('gpt-image-1')
  })

  test('当前默认选择的 Select 值：默认模型为空时是空字符串', () => {
    expect(currentModelChoice(base)).toBe(encodeModelChoice('p1', 'gpt-image-1'))
    expect(currentModelChoice({ ...base, defaultModel: '' })).toBe('')
  })
})

describe('删除供应商', () => {
  const base = draftFromView(twoProviderView())

  test('删除非默认供应商：默认选择不变', () => {
    const next = removeProvider(base, 'p2')
    expect(next.providers.map((provider) => provider.key)).toEqual(['p1'])
    expect(next).toMatchObject({ defaultProviderKey: 'p1', defaultModel: 'gpt-image-1', enabled: true })
  })

  test('删除默认供应商：默认改给指定的接任者，并校正默认模型', () => {
    const next = removeProvider(base, 'p1', 'p2')
    expect(next).toMatchObject({ defaultProviderKey: 'p2', defaultModel: 'flux-pro', enabled: true })
  })

  test('删除默认供应商且未指定接任者：取剩下的第一个', () => {
    expect(removeProvider(base, 'p1').defaultProviderKey).toBe('p2')
  })

  test('删光所有供应商：清空默认并关闭启用', () => {
    const next = removeProvider(removeProvider(base, 'p2'), 'p1')
    expect(next).toMatchObject({ providers: [], defaultProviderKey: '', defaultModel: '', enabled: false })
  })

  test('只有新增且什么都没填的供应商才算空白（删除时免确认）', () => {
    expect(isProviderBlank(addProvider(base, 'new-1').providers[2]!)).toBe(true)
    expect(isProviderBlank(setProviderField(addProvider(base, 'new-1'), 'new-1', 'name', 'x').providers[2]!)).toBe(false)
    expect(isProviderBlank(base.providers[0]!)).toBe(false)
  })
})

describe('Key 的状态', () => {
  const base = draftFromView(twoProviderView())

  test('输入新 Key 会取消「移除 Key」', () => {
    const cleared = setProviderKeyCleared(base, 'p2', true)
    expect(cleared.providers[1]!.clearApiKey).toBe(true)
    expect(setProviderApiKey(cleared, 'p2', 'sk-x').providers[1]).toMatchObject({ apiKey: 'sk-x', clearApiKey: false })
  })

  test('移除默认供应商的 Key 会同时关闭启用；撤销移除不改动启用状态', () => {
    const cleared = setProviderKeyCleared(base, 'p1', true)
    expect(cleared.enabled).toBe(false)
    expect(setProviderKeyCleared(cleared, 'p1', false).providers[0]!.clearApiKey).toBe(false)
  })

  test('移除非默认供应商的 Key 不影响启用', () => {
    expect(setProviderKeyCleared(base, 'p2', true).enabled).toBe(true)
  })
})

describe('新增供应商与上限', () => {
  test('临时 key 不与现有 key 冲突', () => {
    let draft = addProvider(draftFromView(twoProviderView()))
    draft = addProvider(draft)
    expect(draft.providers.map((provider) => provider.key)).toEqual(['p1', 'p2', 'new-1', 'new-2'])
    expect(nextProviderKey(draft)).toBe('new-3')
  })

  test('达到上限后不再新增', () => {
    let draft = draftFromView({ enabled: false, baseUrl: '', defaultModel: '', defaultSize: '', hasApiKey: false, providers: [] })
    for (let index = 0; index < MAX_IMAGE_PROVIDERS + 3; index += 1) draft = addProvider(draft)
    expect(draft.providers).toHaveLength(MAX_IMAGE_PROVIDERS)
  })
})

describe('手动添加模型', () => {
  const base = draftFromView(twoProviderView())

  test('空白、已存在、过长的 ID 被忽略', () => {
    expect(addManualModel(base, 'p1', '   ')).toBe(base)
    expect(addManualModel(base, 'p1', 'dall-e-3')).toBe(base)
    expect(addManualModel(base, 'p1', 'x'.repeat(301))).toBe(base)
    expect(addManualModel(base, 'ghost', 'x')).toBe(base)
  })

  test('有效 ID 去空白后追加在末尾', () => {
    expect(addManualModel(base, 'p2', ' flux-dev ').providers[1]!.enabledModels).toEqual(['flux-pro', 'flux-dev'])
  })

  test('全选超过单个供应商的上限时只保留前面的', () => {
    const ids = Array.from({ length: MAX_MODELS_PER_PROVIDER + 20 }, (_, index) => `model-${index}`)
    expect(toggleProviderModels(base, 'p2', ids, true).providers[1]!.enabledModels).toHaveLength(MAX_MODELS_PER_PROVIDER)
  })
})

describe('默认模型下拉的数据', () => {
  test('按供应商分组，只含已启用的模型，没有模型的供应商不出现', () => {
    let draft = addProvider(draftFromView(twoProviderView()))
    draft = setProviderField(draft, 'new-1', 'baseUrl', 'https://api.gamma.test/v1')
    expect(listDefaultModelGroups(draft)).toEqual([
      { providerKey: 'p1', providerName: 'Alpha', models: ['gpt-image-1', 'dall-e-3'] },
      { providerKey: 'p2', providerName: 'Beta', models: ['flux-pro'] },
    ])
  })

  test('供应商名为空时依次用域名、序号显示', () => {
    expect(providerDisplayName({ name: '', baseUrl: 'https://api.gamma.test/v1' }, 0)).toBe('api.gamma.test')
    expect(providerDisplayName({ name: ' ', baseUrl: '' }, 2)).toBe('供应商 3')
    expect(providerDisplayName({ name: ' Alpha ', baseUrl: 'https://x.test' }, 0)).toBe('Alpha')
  })

  test('Select 值编码后可无损还原，包含特殊字符的模型 ID 也一样', () => {
    const value = encodeModelChoice('new-1', 'vendor/模型:v1 "x"')
    expect(decodeModelChoice(value)).toEqual({ providerKey: 'new-1', model: 'vendor/模型:v1 "x"' })
    expect(decodeModelChoice('not json')).toBeNull()
    expect(decodeModelChoice('[1,2]')).toBeNull()
  })
})

describe('供应商卡片的模型清单', () => {
  const fetched = [
    { id: 'text-embedding', imageHint: false },
    { id: 'gpt-image-1', imageHint: true },
    { id: 'chat-4', imageHint: false },
    { id: 'dall-e-3', imageHint: true },
  ]

  test('疑似生图的排最前，接口其余模型保持原顺序，手动添加的追加在后', () => {
    const rows = buildModelRows(fetched, ['dall-e-3', 'my-private-model'])
    expect(rows.map((row) => row.id)).toEqual(['gpt-image-1', 'dall-e-3', 'text-embedding', 'chat-4', 'my-private-model'])
    expect(rows.map((row) => row.manual)).toEqual([false, false, false, false, true])
    expect(rows[0]!.imageHint).toBe(true)
  })

  test('还没获取模型时：清单就是已启用的模型（都标为手动）', () => {
    expect(buildModelRows([], ['a', 'b']).map((row) => [row.id, row.manual])).toEqual([['a', true], ['b', true]])
  })

  test('关键字搜索不区分大小写，空关键字返回全部', () => {
    const rows = buildModelRows(fetched, [])
    expect(filterModelRows(rows, 'IMAGE').map((row) => row.id)).toEqual(['gpt-image-1'])
    expect(filterModelRows(rows, '  ')).toHaveLength(4)
    expect(filterModelRows(rows, 'zzz')).toEqual([])
  })
})

describe('启用前的提示', () => {
  test('完整配置没有缺项', () => {
    expect(describeEnableBlockers(draftFromView(migratedView()))).toEqual([])
  })

  test('没有供应商：提示先添加', () => {
    expect(describeEnableBlockers(draftFromView({ enabled: false, baseUrl: '', defaultModel: '', defaultSize: '', hasApiKey: false, providers: [] }))).toEqual(['先添加一个供应商'])
  })

  test('默认供应商缺 URL、Key、默认模型时逐项列出；输入了新 Key 就不缺 Key', () => {
    let draft = addProvider(draftFromView({ enabled: false, baseUrl: '', defaultModel: '', defaultSize: '', hasApiKey: false, providers: [] }), 'new-1')
    expect(describeEnableBlockers(draft)).toEqual(['填写默认供应商的 API URL', '填写默认供应商的 API Key', '选择默认模型'])
    draft = setProviderApiKey(draft, 'new-1', 'sk-x')
    expect(describeEnableBlockers(draft)).toEqual(['填写默认供应商的 API URL', '选择默认模型'])
  })

  test('已保存的 Key 被标记移除后算缺 Key', () => {
    const draft = setProviderKeyCleared(draftFromView(migratedView()), 'default', true)
    expect(describeEnableBlockers(draft)).toEqual(['填写默认供应商的 API Key'])
  })
})

describe('错误信息', () => {
  test('去掉 Electron IPC 的前缀，保留主进程的中文原因', () => {
    const error = new Error("Error invoking remote method 'image-generation:update-settings': Error: 启用生图前请为默认供应商填写 API URL、Key，并选择默认模型")
    expect(extractErrorMessage(error, '保存失败')).toBe('启用生图前请为默认供应商填写 API URL、Key，并选择默认模型')
  })

  test('普通错误原样返回；没有信息时用兜底文案', () => {
    expect(extractErrorMessage(new Error('接口超时'), '保存失败')).toBe('接口超时')
    expect(extractErrorMessage('网络不可用', '保存失败')).toBe('网络不可用')
    expect(extractErrorMessage(undefined, '保存失败')).toBe('保存失败')
    expect(extractErrorMessage(new Error(''), '保存失败')).toBe('保存失败')
  })
})
