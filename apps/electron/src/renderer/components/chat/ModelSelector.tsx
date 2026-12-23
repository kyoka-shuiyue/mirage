/**
 * ModelSelector - 模型选择器（锚定 Popover + 搜索）
 *
 * 现代化设计：
 * - 非模态 Popover 锚定触发按钮，向上展开（右对齐），避免 Dialog 全屏遮罩
 * - 按渠道分组，标题与模型项使用统一栅格对齐
 * - 选中项使用柔和底色与右侧勾选标记
 * - 触发按钮：模型 logo + 模型名 + Chevron
 */

import * as React from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { Cpu, TriangleAlert } from 'lucide-react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  conversationsAtom,
  selectedModelAtom,
  channelsAtom,
  channelsLoadedAtom,
  modelSelectorOpenAtom,
} from '@/atoms/chat-atoms'
import { useConversationModelOptional } from '@/hooks/useConversationSettings'
import { useConversationIdOptional } from '@/contexts/session-context'
import { AgentViewContext } from '@/contexts/workspace-pane'
import { inputToolbarControlHeightClass } from '@/components/ai-elements/input-toolbar-styles'
import { getModelLogo } from '@/lib/model-logo'
import { cn } from '@/lib/utils'
import type { Channel, ModelOption, ProviderType } from '@proma/shared'
import { ModelPickerPanel, modelPickerPopoverClass } from './ModelPickerPanel'
import { ModelTriggerContent } from './ModelTriggerContent'
import { compactModelName } from './compact-model-name'

/** 从渠道列表构建扁平化的模型选项 */
export function buildModelOptions(
  channels: Channel[],
  filterChannelId?: string,
  filterChannelIds?: string[],
  excludedProviders?: readonly ProviderType[],
): ModelOption[] {
  const options: ModelOption[] = []

  for (const channel of channels) {
    if (!channel.enabled) continue
    if (filterChannelId && channel.id !== filterChannelId) continue
    if (filterChannelIds && !filterChannelIds.includes(channel.id)) continue
    if (excludedProviders?.includes(channel.provider)) continue

    for (const model of channel.models) {
      if (!model.enabled) continue

      options.push({
        channelId: channel.id,
        channelName: channel.name,
        modelId: model.id,
        modelName: model.name,
        provider: channel.provider,
      })
    }
  }

  return options
}

/** ModelSelector 可选属性 */
interface ModelSelectorProps {
  /** 仅显示此渠道的模型 */
  filterChannelId?: string
  /** 仅显示这些渠道的模型（多渠道过滤） */
  filterChannelIds?: string[]
  /** 外部选中模型（不传则用内部 selectedModelAtom） */
  externalSelectedModel?: { channelId: string; modelId: string } | null
  /** 外部选择回调 */
  onModelSelect?: (option: ModelOption) => void
  /** 触发按钮是否显示「渠道 · 模型」（默认只显示模型名） */
  showChannelInTrigger?: boolean
  compact?: boolean
  /** 不在此选择器中显示的供应商（例如 Chat 暂不支持的协议） */
  excludedProviders?: readonly ProviderType[]
  /** 是否使用全局 modelSelectorOpenAtom 控制打开状态（用于外部拉起，如错误提示按钮） */
  useSharedOpenState?: boolean
  /** 触发按钮最前面的小标签（如 Fusion 模式下的「主模型」）；缺省不显示 */
  triggerLabel?: string
}

export function ModelSelector({
  filterChannelId,
  filterChannelIds,
  externalSelectedModel,
  onModelSelect,
  showChannelInTrigger = false,
  compact = false,
  excludedProviders,
  useSharedOpenState = false,
  triggerLabel,
}: ModelSelectorProps = {}): React.ReactElement {
  const [conversationModel, setConversationModel] = useConversationModelOptional()
  const conversationId = useConversationIdOptional()
  const setConversations = useSetAtom(conversationsAtom)
  const setGlobalModel = useSetAtom(selectedModelAtom)
  const channels = useAtomValue(channelsAtom)
  const channelsLoaded = useAtomValue(channelsLoadedAtom)
  const setChannels = useSetAtom(channelsAtom)
  const [localOpen, setLocalOpen] = React.useState(false)
  const agentView = React.useContext(AgentViewContext)
  const [sharedOpen, setSharedOpen] = useAtom(agentView?.modelSelectorOpen ?? modelSelectorOpenAtom)
  const open = useSharedOpenState ? sharedOpen : localOpen
  const setOpen = useSharedOpenState ? setSharedOpen : setLocalOpen
  const [tooltipOpen, setTooltipOpen] = React.useState(false)

  // 外部模型优先 → per-conversation 模型
  const selectedModel = externalSelectedModel !== undefined ? externalSelectedModel : conversationModel

  // 每次打开 Popover 时刷新渠道列表，确保最新
  React.useEffect(() => {
    if (open) {
      window.electronAPI.listChannels().then(setChannels).catch(console.error)
    }
  }, [open, setChannels])

  const modelOptions = React.useMemo(
    () => buildModelOptions(channels, filterChannelId, filterChannelIds, excludedProviders),
    [channels, filterChannelId, filterChannelIds, excludedProviders],
  )

  // 查找当前选中的模型信息
  const currentModelInfo = React.useMemo(() => {
    if (!selectedModel) return null
    return modelOptions.find(
      (o) => o.channelId === selectedModel.channelId && o.modelId === selectedModel.modelId
    ) ?? null
  }, [selectedModel, modelOptions])

  // 保持上次有效的模型信息，避免渠道未加载时闪烁"选择模型"
  const stableModelInfoRef = React.useRef(currentModelInfo)
  if (currentModelInfo) stableModelInfoRef.current = currentModelInfo
  const previousModel = stableModelInfoRef.current
  const sameModel = previousModel && selectedModel && previousModel.channelId === selectedModel.channelId && previousModel.modelId === selectedModel.modelId
  const unavailable = agentView && channelsLoaded && externalSelectedModel && !currentModelInfo ? externalSelectedModel : null
  const displayModelInfo = currentModelInfo ?? (!agentView || (!channelsLoaded && sameModel) ? previousModel : null)
  const fullName = unavailable ? `${unavailable.modelId}（模型或渠道不可用，请重新选择）`
    : displayModelInfo ? `${displayModelInfo.channelName} · ${displayModelInfo.modelName}` : '选择模型'
  const triggerName = displayModelInfo
    ? (showChannelInTrigger ? fullName : compact ? compactModelName(displayModelInfo.modelName) : displayModelInfo.modelName)
    : unavailable ? '模型不可用' : '选择模型'

  // Tooltip 必须始终保持 controlled 或 uncontrolled 之一。此前在 Popover 打开时传 false、关闭时传
  // undefined，Radix 会发出 controlled/uncontrolled 告警，且与模型 Popover 的 trigger 竞争焦点。
  React.useEffect(() => {
    if (open || (!displayModelInfo && !unavailable)) setTooltipOpen(false)
  }, [displayModelInfo, unavailable, open])

  /** 选择模型并持久化到当前对话 */
  const handleSelect = (option: ModelOption): void => {
    if (onModelSelect) {
      onModelSelect(option)
      setOpen(false)
      return
    }

    // Chat 模式：写入 per-conversation Map + 同步全局默认值
    if (setConversationModel) {
      setConversationModel({ channelId: option.channelId, modelId: option.modelId })
    }
    setGlobalModel({ channelId: option.channelId, modelId: option.modelId })
    setOpen(false)

    // 将模型/渠道选择保存到当前对话元数据
    if (conversationId) {
      window.electronAPI
        .updateConversationModel(conversationId, option.modelId, option.channelId)
        .then((updated) => {
          setConversations((prev) =>
            prev.map((c) => (c.id === updated.id ? updated : c))
          )
        })
        .catch(console.error)
    }
  }

  if (channelsLoaded && modelOptions.length === 0 && !unavailable) {
    return (
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground px-2 py-1">
        <Cpu className="size-3.5 shrink-0" />
        <span className="truncate">暂无可用模型</span>
      </div>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* 触发按钮 */}
      <Tooltip
        open={tooltipOpen}
        onOpenChange={(nextOpen) => setTooltipOpen(nextOpen && !open && Boolean(displayModelInfo || unavailable))}
      >
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={triggerLabel ? `${triggerLabel}：${fullName}` : fullName}
              className={cn(
                'model-selector-trigger flex min-w-0 items-center gap-1.5 rounded-control px-2 text-xs text-muted-foreground transition-colors',
                unavailable && 'text-amber-700 dark:text-amber-300',
                'hover:bg-accent hover:text-foreground focus:outline-none focus-visible:bg-accent focus-visible:text-foreground',
                inputToolbarControlHeightClass,
              )}
            >
              <ModelTriggerContent
                roleLabel={triggerLabel}
                name={triggerName}
                icon={unavailable ? <TriangleAlert aria-hidden className="size-3.5 shrink-0" /> : displayModelInfo ? (
                  <img src={getModelLogo(displayModelInfo.modelId, displayModelInfo.provider)} alt="" className="size-4 shrink-0 rounded object-cover" />
                ) : <Cpu aria-hidden className="size-3.5 shrink-0" />}
              />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="top">{fullName}</TooltipContent>
      </Tooltip>

      {/* 模型选择 Popover — 锚定触发按钮，向上展开（end 对齐，内容向左上延伸）。
          宽度优先让模型名称完整显示，并在窄窗口内保留 12px 的安全边距。 */}
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        collisionPadding={12}
        className={modelPickerPopoverClass}
        aria-label="选择模型"
      >
        {unavailable && (
          <p role="status" className="shrink-0 break-all border-b px-3.5 py-2 text-xs text-amber-700 dark:text-amber-300">{fullName}</p>
        )}
        <ModelPickerPanel
          channels={channels}
          options={modelOptions}
          selected={selectedModel ?? null}
          onSelect={handleSelect}
        />
      </PopoverContent>
    </Popover>
  )
}
