/**
 * ImageProviderCard - 生图供应商卡片
 *
 * 一个供应商一张卡片：名称、API URL、API Key（已保存 / 替换 / 移除）、
 * 以及该供应商启用的模型清单（获取模型、搜索、全选/清空、手动添加）。
 * 所有改动都通过 onEdit 落到页面的草稿上，卡片自己只保存搜索词与手动输入框。
 */

import * as React from 'react'
import { Loader2, RefreshCw, Search, Star, Trash2 } from 'lucide-react'
import type { ImageGenerationModel } from '@proma/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { CARD_CLASS, DESCRIPTION_CLASS, LABEL_CLASS } from './primitives'
import {
  MAX_MODEL_ID_LENGTH,
  addManualModel,
  buildModelRows,
  filterModelRows,
  providerDisplayName,
  setProviderApiKey,
  setProviderField,
  setProviderKeyCleared,
  toggleProviderModels,
} from './image-generation-draft'
import type { ImageGenerationDraft, ImageProviderDraft } from './image-generation-draft'

/** 模型多到这个数量才显示搜索框 */
const SEARCH_THRESHOLD = 6

type EditTransform = (draft: ImageGenerationDraft) => ImageGenerationDraft

interface ImageProviderCardProps {
  provider: ImageProviderDraft
  index: number
  isDefault: boolean
  /** 当前默认模型（仅当本卡片是默认供应商时有意义） */
  defaultModel: string
  /** 接口返回的模型清单；undefined 表示还没获取过 */
  catalog: ImageGenerationModel[] | undefined
  fetching: boolean
  /** 页面忙碌（读取 / 保存 / 获取中）或读取失败时整体禁用 */
  disabled: boolean
  /** 新增后自动聚焦名称输入框并滚动到可见处 */
  autoFocusName: boolean
  /** resetCatalog=true：URL / Key 变了，之前获取的模型清单作废 */
  onEdit: (transform: EditTransform, resetCatalog?: boolean) => void
  onSetDefault: () => void
  onDelete: () => void
  onFetchModels: () => void
}

type KeyTone = 'ok' | 'warn' | 'danger' | 'muted'

interface KeyStatus {
  label: string
  tone: KeyTone
}

const KEY_TONE_CLASS: Record<KeyTone, string> = {
  ok: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  warn: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  danger: 'bg-destructive/10 text-destructive',
  muted: 'bg-muted text-muted-foreground',
}

function describeKeyStatus(provider: ImageProviderDraft): KeyStatus {
  if (provider.clearApiKey) return { label: '将移除', tone: 'danger' }
  if (provider.apiKey) return { label: provider.hasApiKey ? '待替换' : '待保存', tone: 'warn' }
  if (provider.hasApiKey) return { label: '已保存', tone: 'ok' }
  return { label: '未设置', tone: 'muted' }
}

export function ImageProviderCard({
  provider,
  index,
  isDefault,
  defaultModel,
  catalog,
  fetching,
  disabled,
  autoFocusName,
  onEdit,
  onSetDefault,
  onDelete,
  onFetchModels,
}: ImageProviderCardProps): React.ReactElement {
  const uid = React.useId()
  const rootRef = React.useRef<HTMLElement>(null)
  const [query, setQuery] = React.useState('')
  const [manualId, setManualId] = React.useState('')
  const key = provider.key
  const displayName = providerDisplayName(provider, index)
  const keyStatus = describeKeyStatus(provider)
  const hasKey = Boolean(provider.apiKey.trim()) || (provider.hasApiKey && !provider.clearApiKey)
  const canFetch = Boolean(provider.baseUrl.trim()) && hasKey
  const rows = React.useMemo(() => buildModelRows(catalog ?? [], provider.enabledModels), [catalog, provider.enabledModels])
  const visibleRows = React.useMemo(() => filterModelRows(rows, query), [rows, query])
  const enabled = React.useMemo(() => new Set(provider.enabledModels), [provider.enabledModels])
  const allVisibleOn = visibleRows.length > 0 && visibleRows.every((row) => enabled.has(row.id))
  const anyVisibleOn = visibleRows.some((row) => enabled.has(row.id))

  React.useEffect(() => {
    if (autoFocusName) rootRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [autoFocusName])

  const submitManual = (event: React.FormEvent): void => {
    event.preventDefault()
    onEdit((draft) => addManualModel(draft, key, manualId))
    setManualId('')
  }

  return (
    <section
      ref={rootRef}
      role="group"
      aria-label={`生图供应商：${displayName}`}
      data-provider-key={key}
      data-default={isDefault ? 'true' : 'false'}
      className={cn(
        CARD_CLASS,
        'relative',
        // 默认供应商：左侧一道品牌色细条，圆角会把它裁得很干净
        isDefault && 'before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-primary/70',
      )}
    >
      <header className="flex flex-wrap items-center gap-2 px-4 pt-3.5">
        <Input
          aria-label="供应商名称"
          value={provider.name}
          disabled={disabled}
          maxLength={60}
          autoFocus={autoFocusName}
          placeholder="供应商名称（留空使用域名）"
          className="h-8 min-w-[10rem] flex-1 basis-48 font-medium"
          onChange={(event) => onEdit((draft) => setProviderField(draft, key, 'name', event.target.value))}
        />
        {isDefault ? (
          <span className="inline-flex h-6 items-center gap-1 rounded-full bg-primary/10 px-2.5 text-xs font-medium text-primary">
            <Star className="size-3 fill-current" aria-hidden="true" />
            默认
          </span>
        ) : (
          <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={onSetDefault} className="text-muted-foreground hover:text-foreground">
            <Star className="size-3.5" aria-hidden="true" />
            设为默认
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={disabled}
          aria-label={`删除供应商 ${displayName}`}
          title="删除供应商"
          onClick={onDelete}
          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 className="size-4" />
        </Button>
      </header>

      <div className="grid gap-3 px-4 pt-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        <div className="min-w-0 space-y-1.5">
          <label htmlFor={`${uid}-url`} className={cn(LABEL_CLASS, 'block')}>API URL</label>
          <Input
            id={`${uid}-url`}
            value={provider.baseUrl}
            disabled={disabled}
            placeholder="https://api.example.com/v1"
            onChange={(event) => onEdit((draft) => setProviderField(draft, key, 'baseUrl', event.target.value), true)}
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2">
            <label htmlFor={`${uid}-key`} className={LABEL_CLASS}>API Key</label>
            <span data-key-status={keyStatus.tone} className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium leading-none', KEY_TONE_CLASS[keyStatus.tone])}>
              {keyStatus.label}
            </span>
          </div>
          <Input
            id={`${uid}-key`}
            type="password"
            autoComplete="off"
            value={provider.apiKey}
            disabled={disabled}
            placeholder={provider.hasApiKey && !provider.clearApiKey ? '已安全保存，输入新 Key 可替换' : '输入生图服务的 API Key'}
            onChange={(event) => onEdit((draft) => setProviderApiKey(draft, key, event.target.value), true)}
          />
          <div className="flex min-h-[1.25rem] flex-wrap items-center justify-between gap-x-2 text-xs text-muted-foreground">
            <span>
              {provider.clearApiKey
                ? '保存后将移除已保存的 Key'
                : provider.hasApiKey && !provider.apiKey
                  ? '留空即保留原 Key'
                  : 'Key 由系统加密保存'}
            </span>
            {provider.clearApiKey ? (
              <button type="button" disabled={disabled} className="rounded-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" onClick={() => onEdit((draft) => setProviderKeyCleared(draft, key, false))}>
                撤销移除
              </button>
            ) : provider.hasApiKey && !provider.apiKey ? (
              <button type="button" disabled={disabled} className="rounded-sm text-destructive hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" onClick={() => onEdit((draft) => setProviderKeyCleared(draft, key, true), true)}>
                移除已保存的 Key
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="mt-3 space-y-2.5 border-t border-border/25 px-4 pb-4 pt-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <span id={`${uid}-models`} className={LABEL_CLASS}>启用的模型</span>
            <span className={cn(DESCRIPTION_CLASS, 'ml-2 text-xs')} data-model-count>
              已选 {provider.enabledModels.length}{catalog ? ` · 接口返回 ${catalog.length} 个` : ''}
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || !canFetch}
            title={canFetch ? undefined : '先填写 API URL 和 Key'}
            onClick={onFetchModels}
          >
            {fetching ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            获取模型
          </Button>
        </div>

        {isDefault && defaultModel && catalog && !catalog.some(model => model.id === defaultModel) && (
          <p role="status" className="text-xs leading-5 text-amber-600 dark:text-amber-400">
            默认模型「{defaultModel}」未出现在当前 Key 返回的模型列表中，请从接口返回的模型里重新选择。手动模型请先确认供应商支持该 ID。
          </p>
        )}
        {rows.length > 0 ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {rows.length > SEARCH_THRESHOLD ? (
                <div className="relative min-w-[10rem] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    type="search"
                    aria-label="搜索模型"
                    value={query}
                    disabled={disabled}
                    placeholder="搜索模型"
                    className="h-8 pl-8 text-sm"
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
              ) : <span className="flex-1" />}
              <div className="flex items-center gap-1 text-xs">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={disabled || visibleRows.length === 0 || allVisibleOn}
                  onClick={() => onEdit((draft) => toggleProviderModels(draft, key, visibleRows.map((row) => row.id), true))}
                >
                  {query.trim() ? '全选筛选结果' : '全选'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={disabled || !anyVisibleOn}
                  onClick={() => onEdit((draft) => toggleProviderModels(draft, key, visibleRows.map((row) => row.id), false))}
                >
                  {query.trim() ? '清空筛选结果' : '清空'}
                </Button>
              </div>
            </div>
            <div
              role="group"
              aria-labelledby={`${uid}-models`}
              className="max-h-56 divide-y divide-border/25 overflow-y-auto rounded-lg border border-border/50 bg-background/30 scrollbar-thin"
            >
              {visibleRows.length === 0 ? (
                <p className="px-3 py-4 text-center text-xs text-muted-foreground">没有匹配「{query.trim()}」的模型</p>
              ) : visibleRows.map((row) => {
                const checked = enabled.has(row.id)
                const isDefaultModel = isDefault && checked && row.id === defaultModel
                return (
                  <label key={row.id} data-model-row={row.id} className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm transition-colors hover:bg-muted/40 has-[:focus-visible]:bg-muted/50">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-primary"
                      checked={checked}
                      disabled={disabled}
                      onChange={(event) => onEdit((draft) => toggleProviderModels(draft, key, [row.id], event.target.checked))}
                    />
                    <span className="min-w-0 flex-1 truncate" title={row.id}>{row.id}</span>
                    {isDefaultModel ? <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">默认模型</span> : null}
                    {row.imageHint ? <span className="shrink-0 rounded bg-violet-500/10 px-1.5 py-0.5 text-[11px] text-violet-600 dark:text-violet-300">可能支持生图</span> : null}
                    {row.manual && catalog ? <span className="shrink-0 text-[11px] text-muted-foreground">手动添加</span> : null}
                  </label>
                )
              })}
            </div>
            {catalog?.some((model) => model.imageHint) ? (
              <p className="text-xs text-muted-foreground">「可能支持生图」仅按模型名称判断，请选择确实支持图片生成的模型。</p>
            ) : null}
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-border/60 px-3 py-4 text-center text-xs leading-relaxed text-muted-foreground">
            还没有启用的模型。点「获取模型」从接口读取，或在下方手动填写模型 ID。
          </p>
        )}

        <form onSubmit={submitManual} className="flex items-center gap-2">
          <Input
            aria-label="手动添加模型 ID"
            value={manualId}
            disabled={disabled}
            maxLength={MAX_MODEL_ID_LENGTH}
            placeholder="手动添加模型 ID（接口没有列出时）"
            className="h-8 flex-1 text-sm"
            onChange={(event) => setManualId(event.target.value)}
          />
          <Button type="submit" variant="outline" size="sm" disabled={disabled || !manualId.trim()}>添加</Button>
        </form>
      </div>
    </section>
  )
}
