/**
 * ModelPickerPanel - 模型选择面板主体（搜索栏 + 按渠道分组的模型列表）
 *
 * 从 ModelSelector 的弹层里抽出，供多处共用：
 * - ModelSelector：对话 / Agent 主模型；
 * - Fusion 子 Agent 选择器：列表最上方多一行「跟随主模型」（leadingOption），底部带一行提示（footer）。
 *
 * 面板自己持有搜索词与键盘高亮：随弹层内容挂载 / 卸载，每次打开都是干净状态。
 * 键盘：搜索框内 ↑↓ 移动高亮，Enter 选中高亮项（未高亮时选第一项）；「跟随」行也在这条导航链里。
 */

import * as React from 'react'
import { Check, Search } from 'lucide-react'
import { getModelLogo, getChannelLogo, DefaultLogo } from '@/lib/model-logo'
import { cn } from '@/lib/utils'
import type { Channel, ModelOption } from '@proma/shared'
import { ChannelPlanQuotaBadge } from './ChannelPlanQuotaBadge'
import { getModelSelectorOptionVisualState } from './model-selector-visual-state'

export const modelPickerPopoverClass =
  'flex max-h-[var(--radix-popover-content-available-height)] w-[min(400px,calc(100vw-24px))] flex-col p-0'

/** 渠道标题与模型项共享的三列栅格，确保左右边距和文字起点一致。 */
const MODEL_SELECTOR_ROW_LAYOUT =
  'mx-1 grid w-[calc(100%-0.5rem)] grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-2 px-3'

interface ModelSelectorListIconProps {
  src: string
}

/** 使用固定外框吸收不同 Logo 素材的透明留白差异，保持列表中的视觉尺寸稳定。 */
function ModelSelectorListIcon({ src }: ModelSelectorListIconProps): React.ReactElement {
  return (
    <span
      className="flex size-6 shrink-0 items-center justify-center justify-self-center overflow-hidden rounded-md bg-muted/50"
      aria-hidden="true"
    >
      <img src={src} alt="" className="size-5 rounded-md object-contain" />
    </span>
  )
}

/** 按渠道分组模型选项（保持渠道首次出现的顺序） */
function groupByChannel(options: ModelOption[]): Map<string, ModelOption[]> {
  const groups = new Map<string, ModelOption[]>()

  for (const option of options) {
    const key = option.channelId
    const group = groups.get(key) ?? []
    group.push(option)
    groups.set(key, group)
  }

  return groups
}

/** 列表最上方的特殊选项（如 Fusion 子 Agent 的「跟随主模型」） */
export interface ModelPickerLeadingOption {
  label: string
  /** 标签下方的一行小字说明 */
  description?: string
  selected: boolean
  onSelect: () => void
  /** 左侧图标；缺省是一个中性圆点占位 */
  icon?: React.ReactNode
}

export interface ModelPickerPanelProps {
  /** 全部渠道：用于渠道 Logo 与额度徽标 */
  channels: Channel[]
  /** 可选的模型（已按启用状态过滤的扁平列表） */
  options: ModelOption[]
  /** 当前选中的模型；null 表示没有选中任何具体模型 */
  selected: { channelId: string; modelId: string } | null
  onSelect: (option: ModelOption) => void
  /** 列表最上方的特殊选项；搜索词不匹配其文字时随之隐藏 */
  leadingOption?: ModelPickerLeadingOption
  /** 列表下方的固定区域（如提示文字） */
  footer?: React.ReactNode
}

export function ModelPickerPanel({
  channels,
  options,
  selected,
  onSelect,
  leadingOption,
  footer,
}: ModelPickerPanelProps): React.ReactElement {
  const [search, setSearch] = React.useState('')
  const grouped = React.useMemo(() => groupByChannel(options), [options])

  // 搜索过滤
  const filteredGrouped = React.useMemo(() => {
    if (!search.trim()) return grouped

    const query = search.toLowerCase()
    const filtered = new Map<string, ModelOption[]>()

    for (const [channelId, channelOptions] of grouped.entries()) {
      const matchedOptions = channelOptions.filter(
        (o) =>
          o.modelName.toLowerCase().includes(query) ||
          o.channelName.toLowerCase().includes(query)
      )
      if (matchedOptions.length > 0) {
        filtered.set(channelId, matchedOptions)
      }
    }

    return filtered
  }, [grouped, search])

  // 扁平化过滤后的模型列表，用于键盘导航
  const flatOptions = React.useMemo(() => {
    const result: ModelOption[] = []
    for (const channelOptions of filteredGrouped.values()) {
      result.push(...channelOptions)
    }
    return result
  }, [filteredGrouped])

  const showLeading = Boolean(leadingOption)
    && (!search.trim() || leadingOption!.label.toLowerCase().includes(search.trim().toLowerCase()))
  /** 「跟随」行占键盘导航的第 0 位，模型项依次后移 */
  const leadingCount = showLeading ? 1 : 0
  const navigableCount = leadingCount + flatOptions.length

  // 键盘高亮索引
  const [highlightIndex, setHighlightIndex] = React.useState(-1)
  const itemRefs = React.useRef<Map<number, HTMLButtonElement>>(new Map())

  // 搜索变化时重置高亮
  React.useEffect(() => {
    setHighlightIndex(-1)
  }, [search])

  // 高亮项变化时滚动到可见区域
  React.useEffect(() => {
    if (highlightIndex < 0) return
    const el = itemRefs.current.get(highlightIndex)
    el?.scrollIntoView({ block: 'nearest' })
  }, [highlightIndex])

  const selectNavigable = (index: number): void => {
    if (showLeading && index === 0) {
      leadingOption?.onSelect()
      return
    }
    const target = flatOptions[index - leadingCount]
    if (target) onSelect(target)
  }

  /** 搜索框键盘导航 */
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (navigableCount === 0) return

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlightIndex((prev) => (prev < navigableCount - 1 ? prev + 1 : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlightIndex((prev) => (prev > 0 ? prev - 1 : navigableCount - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      selectNavigable(highlightIndex >= 0 ? highlightIndex : 0)
    }
  }

  const setItemRef = (index: number) => (el: HTMLButtonElement | null): void => {
    if (el) itemRefs.current.set(index, el)
    else itemRefs.current.delete(index)
  }

  return (
    <>
      {/* 搜索栏 */}
      <div className="flex shrink-0 items-center gap-2 px-3.5 py-2.5 border-b border-border/60">
        <Search className="size-4 text-muted-foreground/60 flex-shrink-0" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={handleSearchKeyDown}
          placeholder="搜索模型..."
          className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/50"
          autoFocus
        />
      </div>

      {/* 模型列表 */}
      <div className="min-h-0 max-h-[min(360px,55vh)] overflow-y-auto scrollbar-thin">
        {showLeading && leadingOption && (
          <div className="border-b border-border/40 py-1">
            <button
              ref={setItemRef(0)}
              type="button"
              aria-pressed={leadingOption.selected}
              onClick={leadingOption.onSelect}
              onMouseEnter={() => setHighlightIndex(0)}
              className={cn(
                MODEL_SELECTOR_ROW_LAYOUT,
                'min-h-9 rounded-lg py-1.5 text-left transition-colors',
                'hover:bg-accent/60 focus:outline-none focus-visible:bg-accent/70',
                getModelSelectorOptionVisualState(leadingOption.selected, highlightIndex === 0) === 'highlighted' && 'bg-accent/60',
                leadingOption.selected && 'bg-accent',
              )}
            >
              <span
                className="flex size-6 shrink-0 items-center justify-center justify-self-center overflow-hidden rounded-md bg-muted/50 text-muted-foreground"
                aria-hidden="true"
              >
                {leadingOption.icon}
              </span>
              <span className="min-w-0">
                <span className={cn(
                  'block truncate text-sm',
                  leadingOption.selected ? 'font-medium text-foreground' : 'text-foreground/80',
                )}>
                  {leadingOption.label}
                </span>
                {leadingOption.description && (
                  <span className="block truncate text-xs text-muted-foreground/80">{leadingOption.description}</span>
                )}
              </span>
              <span className="flex size-5 items-center justify-center" aria-hidden="true">
                {leadingOption.selected ? <Check className="size-4 text-primary" strokeWidth={2.5} /> : null}
              </span>
            </button>
          </div>
        )}

        {filteredGrouped.size === 0 && !showLeading ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            未找到模型
          </div>
        ) : (
          (() => {
            let flatIndex = 0
            return Array.from(filteredGrouped.entries()).map(([channelId, channelOptions]) => {
              const first = channelOptions[0]
              if (!first) return null
              const channel = channels.find((c) => c.id === channelId)

              return (
                <div
                  key={channelId}
                  role="group"
                  aria-label={first.channelName}
                  className="border-b border-border/40 py-1 last:border-b-0"
                >
                  {/* 渠道标题与模型行共用栅格，仅通过字号和色阶区分层级。 */}
                  <div className={cn(MODEL_SELECTOR_ROW_LAYOUT, 'min-h-7 py-0.5')}>
                    <ModelSelectorListIcon
                      src={channel ? getChannelLogo(channel) : DefaultLogo}
                    />
                    <span className="min-w-0 truncate text-xs font-medium text-muted-foreground/80">
                      {first.channelName}
                    </span>
                    {channel ? <ChannelPlanQuotaBadge channel={channel} /> : null}
                  </div>

                  {/* 该渠道下的模型列表 */}
                  {channelOptions.map((option) => {
                    const isSelected =
                      selected?.channelId === option.channelId &&
                      selected?.modelId === option.modelId
                    const navigableIndex = leadingCount + flatIndex
                    flatIndex += 1
                    const isHighlighted = navigableIndex === highlightIndex
                    const visualState = getModelSelectorOptionVisualState(isSelected, isHighlighted)

                    return (
                      <button
                        key={`${option.channelId}:${option.modelId}`}
                        ref={setItemRef(navigableIndex)}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => onSelect(option)}
                        onMouseEnter={() => setHighlightIndex(navigableIndex)}
                        className={cn(
                          MODEL_SELECTOR_ROW_LAYOUT,
                          'min-h-9 rounded-lg py-1.5 text-left transition-colors',
                          'hover:bg-accent/60 focus:outline-none focus-visible:bg-accent/70',
                          visualState === 'highlighted' && 'bg-accent/60',
                          visualState === 'selected' && 'bg-accent',
                        )}
                      >
                        <ModelSelectorListIcon
                          src={getModelLogo(option.modelId, option.provider)}
                        />
                        <span className={cn(
                          'min-w-0 truncate text-sm',
                          isSelected ? 'font-medium text-foreground' : 'text-foreground/80',
                        )}>
                          {option.modelName}
                        </span>
                        <span className="flex size-5 items-center justify-center" aria-hidden="true">
                          {isSelected ? <Check className="size-4 text-primary" strokeWidth={2.5} /> : null}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )
            })
          })()
        )}
      </div>

      {footer}
    </>
  )
}
