/**
 * ImageGenerationSettings - 设置 → 生图模型
 *
 * 可添加多个生图供应商，各自选择启用的模型，再从中指定唯一的默认供应商与默认模型。
 * 页面上的所有编辑都落在草稿上，由底部的「保存」整体提交；
 * 草稿 ↔ 保存格式、脏状态、默认选择的联动都在 image-generation-draft.ts 里（有单元测试）。
 */

import * as React from 'react'
import { useSetAtom } from 'jotai'
import { Check, ImagePlus, Loader2, Maximize2, Plus, RotateCcw, Save } from 'lucide-react'
import { toast } from 'sonner'
import type { ImageGenerationModel } from '@proma/shared'
import { describeImageSizeProfile, resolveImageSizeProfile } from '@proma/shared'
import { channelFormDirtyAtom } from '@/atoms/settings-tab'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { DESCRIPTION_CLASS, LABEL_CLASS, SettingsCard, SettingsRow, SettingsSection } from './primitives'
import { ImageProviderCard } from './ImageProviderCard'
import {
  MAX_IMAGE_PROVIDERS,
  addProvider,
  buildSettingsUpdate,
  currentModelChoice,
  decodeModelChoice,
  describeEnableBlockers,
  draftFromView,
  encodeModelChoice,
  extractErrorMessage,
  isDraftDirty,
  isProviderBlank,
  listDefaultModelGroups,
  providerDisplayName,
  removeProvider,
  selectDefaultModel,
  setDefaultProvider,
} from './image-generation-draft'
import type { ImageGenerationDraft } from './image-generation-draft'

const EMPTY_DRAFT: ImageGenerationDraft = { enabled: false, defaultProviderKey: '', defaultModel: '', defaultSize: '', providers: [] }
/** Select 不接受空字符串值，用哨兵表示「接口默认」 */
const PROVIDER_DEFAULT_SIZE = '__provider_default__'

export function ImageGenerationSettings(): React.ReactElement {
  const [saved, setSaved] = React.useState<ImageGenerationDraft>(EMPTY_DRAFT)
  const [draft, setDraft] = React.useState<ImageGenerationDraft>(EMPTY_DRAFT)
  /** 各供应商（按界面 key）从接口获取到的模型清单；只在页面内存里，不保存 */
  const [catalogs, setCatalogs] = React.useState<Record<string, ImageGenerationModel[]>>({})
  const [loading, setLoading] = React.useState(true)
  const [saving, setSaving] = React.useState(false)
  const [fetchingKey, setFetchingKey] = React.useState<string | null>(null)
  const [loadError, setLoadError] = React.useState('')
  const [saveError, setSaveError] = React.useState('')
  const [lastAddedKey, setLastAddedKey] = React.useState('')
  const [pendingDeleteKey, setPendingDeleteKey] = React.useState<string | null>(null)
  const [successorKey, setSuccessorKey] = React.useState('')
  const setDirty = useSetAtom(channelFormDirtyAtom)

  const dirty = React.useMemo(() => isDraftDirty(saved, draft), [saved, draft])
  const busy = loading || saving || fetchingKey !== null
  const locked = busy || Boolean(loadError)
  const groups = React.useMemo(() => listDefaultModelGroups(draft), [draft])
  const blockers = React.useMemo(() => describeEnableBlockers(draft), [draft])
  const sizeProfile = React.useMemo(() => resolveImageSizeProfile(draft.defaultModel), [draft.defaultModel])

  React.useEffect(() => {
    let cancelled = false
    window.electronAPI.getImageGenerationSettings().then((value) => {
      if (cancelled) return
      const next = draftFromView(value)
      setSaved(next)
      setDraft(next)
    }).catch((error: unknown) => {
      if (!cancelled) setLoadError(extractErrorMessage(error, '生图设置读取失败'))
    }).finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => { cancelled = true }
  }, [])

  React.useEffect(() => {
    setDirty(dirty)
    return () => setDirty(false)
  }, [dirty, setDirty])

  const edit = React.useCallback((transform: (value: ImageGenerationDraft) => ImageGenerationDraft, resetCatalogOf?: string): void => {
    setDraft(transform)
    setSaveError('')
    if (resetCatalogOf) {
      setCatalogs((previous) => {
        if (!(resetCatalogOf in previous)) return previous
        const { [resetCatalogOf]: _stale, ...rest } = previous
        return rest
      })
    }
  }, [])

  const handleAddProvider = (): void => {
    const next = addProvider(draft)
    const created = next.providers[next.providers.length - 1]
    if (!created || next === draft) return
    setLastAddedKey(created.key)
    edit(() => next)
  }

  const discover = async (key: string): Promise<void> => {
    const provider = draft.providers.find((item) => item.key === key)
    if (!provider) return
    setFetchingKey(key)
    try {
      const result = await window.electronAPI.fetchImageGenerationModels({
        baseUrl: provider.baseUrl.trim(),
        // 已输入但尚未保存的 Key 优先；没输入时由主进程使用该供应商已保存的 Key
        apiKey: provider.clearApiKey ? '' : provider.apiKey.trim(),
        ...(provider.id && !provider.clearApiKey ? { providerId: provider.id } : {}),
      })
      setCatalogs((previous) => ({ ...previous, [key]: result }))
      if (result.length === 0) toast.info('接口没有返回可用模型，也可以手动填写模型 ID')
      else toast.success(`已识别 ${result.length} 个模型`)
    } catch (error) {
      toast.error(extractErrorMessage(error, '模型识别失败'))
    } finally {
      setFetchingKey(null)
    }
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    setSaveError('')
    try {
      const result = await window.electronAPI.updateImageGenerationSettings(buildSettingsUpdate(draft))
      // 供应商顺序与提交时一致：沿用界面 key，避免卡片重新挂载、丢失焦点与已获取的模型清单
      const next = draftFromView(result, draft.providers.map((provider) => provider.key))
      setSaved(next)
      setDraft(next)
      toast.success('生图设置已保存，Agent 下一次运行时生效')
    } catch (error) {
      const message = extractErrorMessage(error, '生图设置保存失败')
      setSaveError(message)
      toast.error(message)
    } finally {
      setSaving(false)
    }
  }

  const revert = (): void => {
    setDraft(saved)
    setSaveError('')
    setCatalogs({})
  }

  const deleteTarget = draft.providers.find((provider) => provider.key === pendingDeleteKey)
  const deleteTargetIndex = deleteTarget ? draft.providers.indexOf(deleteTarget) : -1
  const deleteIsDefault = deleteTarget?.key === draft.defaultProviderKey
  const successors = draft.providers.filter((provider) => provider.key !== pendingDeleteKey)

  const requestDelete = (key: string): void => {
    const target = draft.providers.find((provider) => provider.key === key)
    if (!target) return
    // 新增后什么都没填的供应商直接删，不打扰
    if (isProviderBlank(target)) {
      edit((value) => removeProvider(value, key), key)
      return
    }
    setSuccessorKey(draft.providers.find((provider) => provider.key !== key)?.key ?? '')
    setPendingDeleteKey(key)
  }

  const confirmDelete = (): void => {
    if (!deleteTarget) return
    const key = deleteTarget.key
    edit((value) => removeProvider(value, key, deleteIsDefault ? successorKey : undefined), key)
    setPendingDeleteKey(null)
  }

  if (loading) {
    return (
      <div className="space-y-8">
        <SettingsSection title="生图模型" description="为 Agent 接入独立的生图 API。">
          <SettingsCard>
            <div role="status" className="flex items-center justify-center gap-2 px-4 py-12 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              正在读取生图设置…
            </div>
          </SettingsCard>
        </SettingsSection>
      </div>
    )
  }

  const showBlockers = draft.enabled && blockers.length > 0

  return (
    <div className="space-y-8">
      <SettingsSection
        title="生图模型"
        description="为 Agent 接入独立的生图 API。启用后，它会按任务需要生成图片，再继续完成网页、文档或其他任务。"
      >
        {loadError ? <p role="alert" className="text-sm text-destructive">{loadError}</p> : null}
        <SettingsCard>
          <SettingsRow
            label="允许 Agent 按需生图"
            icon={<ImagePlus className="size-4 text-violet-500" />}
            description={
              <>
                使用下方选定的默认模型，每次生成一张图片。
                {showBlockers ? <span role="status" className="mt-1 block text-amber-600 dark:text-amber-400">保存前还需要：{blockers.join('；')}</span> : null}
              </>
            }
          >
            <Switch
              aria-label="允许 Agent 按需生图"
              checked={draft.enabled}
              disabled={locked || draft.providers.length === 0}
              onCheckedChange={(enabled) => edit((value) => ({ ...value, enabled }))}
            />
          </SettingsRow>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
            <div className="min-w-0 flex-1 basis-52">
              <div className={LABEL_CLASS}>默认生图模型</div>
              <div className={cn(DESCRIPTION_CLASS, 'mt-0.5')}>GenerateImage 固定使用此模型。</div>
            </div>
            <div className="w-full sm:w-80">
              <Select
                value={currentModelChoice(draft)}
                disabled={locked || groups.length === 0}
                onValueChange={(value) => {
                  const choice = decodeModelChoice(value)
                  if (choice) edit((current) => selectDefaultModel(current, choice.providerKey, choice.model))
                }}
              >
                <SelectTrigger aria-label="默认生图模型">
                  <SelectValue placeholder={draft.providers.length === 0 ? '先添加供应商' : groups.length === 0 ? '先在下方启用模型' : '选择默认模型'} />
                </SelectTrigger>
                <SelectContent>
                  {groups.map((group) => (
                    <SelectGroup key={group.providerKey}>
                      <SelectLabel className="text-xs font-medium text-muted-foreground">{group.providerName}</SelectLabel>
                      {group.models.map((model) => (
                        <SelectItem key={model} value={encodeModelChoice(group.providerKey, model)}>
                          <span>{model}</span>
                          <span className="text-muted-foreground"> · {group.providerName}</span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {draft.defaultModel.trim() ? (
            <div className="space-y-2 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="image-default-size" className="flex items-center gap-1.5 text-sm font-medium"><Maximize2 className="size-3.5 text-muted-foreground" />默认尺寸</label>
                {sizeProfile.maxSize ? <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">最大 {sizeProfile.maxSize}</span> : null}
              </div>
              {sizeProfile.mode === 'unknown'
                ? <Input id="image-default-size" value={draft.defaultSize} disabled={locked} placeholder="留空使用接口默认，或填写 宽x高" onChange={(event) => edit((value) => ({ ...value, defaultSize: event.target.value }))} />
                : (
                  <Select value={draft.defaultSize || PROVIDER_DEFAULT_SIZE} onValueChange={(size) => edit((value) => ({ ...value, defaultSize: size === PROVIDER_DEFAULT_SIZE ? '' : size }))} disabled={locked}>
                    <SelectTrigger id="image-default-size" aria-label="默认尺寸"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={PROVIDER_DEFAULT_SIZE}>按比例取最高画质（推荐）</SelectItem>
                      {[...new Set([...sizeProfile.sizes, ...(draft.defaultSize ? [draft.defaultSize] : [])])].map((size) => (
                        <SelectItem key={size} value={size}>{size}{size === sizeProfile.maxSize ? ' · 最大' : ''}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              <p className="text-xs leading-relaxed text-muted-foreground">{describeImageSizeProfile(sizeProfile)} Agent 只需给出比例，系统会按比例取最高画质；固定一个尺寸时，Agent 没指定比例和尺寸时才用它。画质越高越慢，费用也可能更高。</p>
            </div>
          ) : null}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title="供应商"
        description="每个供应商独立保存 URL 与 Key（系统加密，Agent 看不到），并各自启用模型。OpenAI 兼容接口均可，URL 填 Base URL 或完整的 /images/generations 地址。"
        action={
          <Button type="button" variant="outline" size="sm" disabled={locked || draft.providers.length >= MAX_IMAGE_PROVIDERS} onClick={handleAddProvider}>
            <Plus className="size-3.5" />
            添加供应商
          </Button>
        }
      >
        {draft.providers.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border/70 px-4 py-10 text-center">
            <ImagePlus className="size-6 text-muted-foreground" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-sm font-medium">还没有生图供应商</p>
              <p className="text-xs text-muted-foreground">添加一个后，选择启用的模型并设为默认，Agent 才能生成图片。</p>
            </div>
            <Button type="button" size="sm" disabled={locked} onClick={handleAddProvider}>
              <Plus className="size-3.5" />
              添加供应商
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {draft.providers.map((provider, index) => (
              <ImageProviderCard
                key={provider.key}
                provider={provider}
                index={index}
                isDefault={provider.key === draft.defaultProviderKey}
                defaultModel={draft.defaultModel}
                catalog={catalogs[provider.key]}
                fetching={fetchingKey === provider.key}
                disabled={locked}
                autoFocusName={provider.key === lastAddedKey}
                onEdit={(transform, resetCatalog) => edit(transform, resetCatalog ? provider.key : undefined)}
                onSetDefault={() => edit((value) => setDefaultProvider(value, provider.key))}
                onDelete={() => requestDelete(provider.key)}
                onFetchModels={() => void discover(provider.key)}
              />
            ))}
          </div>
        )}
      </SettingsSection>

      <div
        data-save-bar
        data-dirty={dirty ? 'true' : 'false'}
        className={cn(
          'proma-surface-solid sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border px-4 py-2.5 transition-[background-color,border-color,box-shadow] duration-200',
          // 始终是实底：吸底时不会让下面滚动的内容透出来；有改动时加深阴影提示
          'border-border/60 bg-card',
          dirty || saveError ? 'shadow-md' : 'shadow-sm',
        )}
      >
        <div aria-live="polite" className="flex min-w-0 flex-1 basis-48 items-center gap-2 text-sm text-muted-foreground">
          {saving ? (
            <><Loader2 className="size-3.5 shrink-0 animate-spin" />正在保存…</>
          ) : saveError ? (
            <span role="alert" className="min-w-0 break-words text-destructive dark:text-red-400">保存失败：{saveError}</span>
          ) : dirty ? (
            <><span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-amber-500" />有未保存的更改</>
          ) : (
            <><Check className="size-3.5 shrink-0 text-emerald-500" aria-hidden="true" />设置已保存</>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button type="button" variant="ghost" size="sm" disabled={locked || !dirty} onClick={revert}>
            <RotateCcw className="size-3.5" />
            还原
          </Button>
          <Button type="button" disabled={locked || !dirty} onClick={() => void save()}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            保存
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={deleteTarget !== undefined}
        onOpenChange={(open) => { if (!open) setPendingDeleteKey(null) }}
        title={deleteTarget ? `删除供应商「${providerDisplayName(deleteTarget, deleteTargetIndex)}」？` : '删除供应商？'}
        confirmLabel="删除"
        onConfirm={confirmDelete}
      >
        <div className="space-y-3 text-sm text-muted-foreground">
          <p>它的 API URL、已保存的 Key 与启用的模型，会在点击「保存」后一并移除；保存前可以用「还原」找回。</p>
          {deleteIsDefault && successors.length > 0 ? (
            <div className="space-y-1.5">
              <div className="font-medium text-foreground">它是默认供应商，删除后改用：</div>
              <Select value={successorKey} onValueChange={setSuccessorKey}>
                <SelectTrigger aria-label="新的默认供应商"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {successors.map((provider) => (
                    <SelectItem key={provider.key} value={provider.key}>{providerDisplayName(provider, draft.providers.indexOf(provider))}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs">默认模型会改为它已启用的第一个模型，请在保存前确认。</p>
            </div>
          ) : null}
          {deleteIsDefault && successors.length === 0 ? <p className="text-amber-600 dark:text-amber-400">它是唯一的供应商，删除后生图功能会被关闭。</p> : null}
        </div>
      </ConfirmDialog>
    </div>
  )
}
