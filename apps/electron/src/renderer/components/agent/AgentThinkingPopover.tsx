/**
 * AgentThinkingPopover — 输入工具栏的「思考强度」按钮 + 点击展开的面板
 *
 * - 点击档位按钮切换面板的开 / 关（受控 Radix Popover：Esc、点面板外部都会关闭；Enter / Space 由按钮原生点击触发）；
 *   悬停只出一个小 Tooltip，显示当前档位名，不再展开面板；
 * - 打开 / 关闭思考不再靠点工具栏图标：在面板里拖到滑条的「关闭」刻度（或非档位模型用面板里的开关）；
 * - 面板打开时把焦点放到滑条上，方向键 / Home / End 直接调档；关闭时 Radix 会把焦点还给档位按钮；
 * - 快速模式开启时，档位按钮右下角有一枚小闪电角标（tooltip / aria-label 里也写明「快速模式已开启」）；
 *   开关本身在面板头部左侧的闪电按钮里。
 */

import * as React from 'react'
import { PersistentGlass } from './PersistentGlass'
import { Brain, ChevronDown, Infinity as InfinityIcon, Zap } from 'lucide-react'
import type { AgentThinkingLevel, AgentThinkingSelection, ReasoningCapability } from '@proma/shared'
import { Button } from '@/components/ui/button'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { inputToolbarActiveButtonClass, inputToolbarButtonClass } from '@/components/ai-elements/input-toolbar-styles'
import { cn } from '@/lib/utils'
import { ThinkingCapabilityStatus, thinkingCapabilityLabel } from './ThinkingCapabilityStatus'
import { ThinkingLevelPicker, type ThinkingFastModeProps } from './ThinkingLevelPicker'
import {
  FAST_MODE_ENABLED_LABEL,
  PERSISTENT_LABEL,
  ULTRA_LABEL,
  describeThinkingTrigger,
  getThinkingLevelColor,
  getThinkingLevelHint,
  type ThinkingMode,
} from './thinking-level-style'

export const OPENAI_THINKING_LEVELS = ['off', 'low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly AgentThinkingLevel[]
export const OPENAI_STANDARD_THINKING_LEVELS = OPENAI_THINKING_LEVELS.slice(0, -1)
type OpenAIThinkingLevel = AgentThinkingLevel
export const OPENAI_THINKING_LABELS: Record<OpenAIThinkingLevel, string> = {
  off: '关闭',
  minimal: '最小',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最大',
}

function normalizeOpenAIThinkingLevel(
  level: AgentThinkingLevel | undefined,
  levels: readonly OpenAIThinkingLevel[],
): OpenAIThinkingLevel {
  return level && levels.includes(level) ? level : levels[0] ?? 'off'
}

export interface CodexThinkingConfig {
  thinkingLevel: AgentThinkingLevel
  levels: readonly OpenAIThinkingLevel[]
  /** 子会话不提供协作模式。 */
  mode?: ThinkingMode
  onThinkingCommit: (action: AgentThinkingSelection) => void
  /** 当前模型的默认档位，用于「恢复默认」 */
  defaultLevel?: AgentThinkingLevel
  /** Codex 快速模式开关；仅在当前模型支持时提供 */
  fastMode?: ThinkingFastModeProps
}

interface AgentThinkingPopoverProps {
  capability?: ReasoningCapability
  codexConfig?: CodexThinkingConfig
  /** 当前模型的显示名，展示在档位标题下方 */
  modelName?: string
  /** 点击模型名：关闭本浮层并打开模型选择器 */
  onOpenModelSelector?: () => void
}

/** 主星和亮面共用转轴。小星单独移动，不占用右下角的快速模式标记。 */
function UltraMark(): React.ReactElement {
  return (
    <span aria-hidden className="ultra-mark">
      <svg viewBox="0 0 24 24" className="!size-[18px] overflow-visible" focusable="false" fill="currentColor">
        <g className="ultra-star">
          <path d="M11.1 2.3Q12 0 12.9 2.3L14.6 7.3Q15.05 8.63 16.6 9.25L21.5 11Q24.25 12 21.5 13L16.6 14.75Q15.05 15.37 14.6 16.7L12.9 21.7Q12 24 11.1 21.7L9.4 16.7Q8.95 15.37 7.4 14.75L2.5 13Q-.25 12 2.5 11L7.4 9.25Q8.95 8.63 9.4 7.3Z" />
          <path className="ultra-facet" d="M12 2V12H21.8L15 9.5Z M12 22V12H2.2L8.9 14.5Z" />
        </g>
        <path className="ultra-spark" d="M18 2.8L19 5L21.3 6L19 6.8L18 9L17 6.8L14.6 6L17 5Z" />
      </svg>
      <span>{ULTRA_LABEL}</span>
    </span>
  )
}

export function AgentThinkingPopover({ capability, codexConfig, modelName, onOpenModelSelector }: AgentThinkingPopoverProps): React.ReactElement {
  const [open, setOpen] = React.useState(false)
  const [tooltipOpen, setTooltipOpen] = React.useState(false)
  const contentRef = React.useRef<HTMLDivElement>(null)
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  // 在两种协作模式间切换时，面板保持在同一个图标锚点上。
  const anchor = React.useRef({
    getBoundingClientRect(): DOMRect {
      const trigger = triggerRef.current
      if (!trigger) return new DOMRect()
      const rect = trigger.getBoundingClientRect()
      const { thinkingMode } = trigger.dataset
      return (thinkingMode === 'persistent' || thinkingMode === 'ultra') && rect.width > rect.height
        ? new DOMRect(rect.x, rect.y, rect.height, rect.height)
        : rect
    },
  })
  const isCodex = capability?.mode === 'adjustable' && Boolean(codexConfig)
  const thinkingLevels = codexConfig?.levels ?? OPENAI_STANDARD_THINKING_LEVELS
  const normalizedLevel = normalizeOpenAIThinkingLevel(
    codexConfig?.thinkingLevel,
    thinkingLevels,
  )
  const mode = codexConfig?.mode
  const enhanced = mode === 'ultra' || mode === 'persistent'
  const isEnabled = capability?.mode === 'fixed' ? capability.defaultLevel !== 'off'
    : isCodex || capability?.mode === 'toggle' ? enhanced || normalizedLevel !== 'off' : false
  const fastModeEnabled = codexConfig?.fastMode?.enabled === true
  const triggerText = describeThinkingTrigger({
    isCodex,
    enabled: isEnabled,
    mode,
    capabilityLabel: !isCodex && capability?.mode !== 'toggle' ? thinkingCapabilityLabel(capability) : undefined,
    level: normalizedLevel,
    labels: OPENAI_THINKING_LABELS,
    fastMode: fastModeEnabled,
  })

  // 面板打开时不再显示悬停提示，避免与面板互相遮挡
  React.useEffect(() => {
    if (open) setTooltipOpen(false)
  }, [open])

  // 点击模型名：先收起本浮层，再拉起模型选择器
  const handleOpenModelSelector = (): void => {
    setOpen(false)
    onOpenModelSelector?.()
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor virtualRef={anchor} />
      <Tooltip open={tooltipOpen} onOpenChange={(nextOpen) => setTooltipOpen(nextOpen && !open)}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              ref={triggerRef}
              aria-label={triggerText}
              data-thinking-mode={mode}
              className={cn(inputToolbarButtonClass, 'agent-thinking-trigger relative', !enhanced && isEnabled && !isCodex && inputToolbarActiveButtonClass, 'transition-colors duration-300 motion-reduce:transition-none')}
              style={!enhanced && isCodex && isEnabled ? { color: getThinkingLevelColor(normalizedLevel).solid } : undefined}
            >
              {!enhanced && <Brain className="thinking-brain size-5" />}
              {mode === 'ultra' && <UltraMark />}
              {mode === 'persistent' && (
                <>
                  <PersistentGlass />
                  <span aria-hidden className="persistent-mark hidden">
                    <InfinityIcon className="!size-5" strokeWidth={2.7} />
                    <span className="hidden">Persistent</span>
                  </span>
                  <span className="persistent-beacon" aria-hidden />
                </>
              )}
              {!enhanced && isCodex && (
                <span aria-hidden className="thinking-caption hidden">
                  {OPENAI_THINKING_LABELS[normalizedLevel]}
                  <ChevronDown className="!size-3.5" />
                </span>
              )}
              {fastModeEnabled && (
                <span
                  role="img"
                  aria-label={FAST_MODE_ENABLED_LABEL}
                  data-fast-mode-badge
                  className="pointer-events-none absolute bottom-[3px] right-[3px] flex size-[13px] items-center justify-center rounded-full bg-background shadow-[0_0_0_1px_hsl(var(--border)/0.7)]"
                >
                  <Zap className="!size-[9px] fill-current text-amber-500 dark:text-amber-400" strokeWidth={2.5} />
                </span>
              )}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="top"><p>{triggerText}</p></TooltipContent>
      </Tooltip>
      <PopoverContent
        ref={contentRef}
        side="top"
        align="center"
        sideOffset={8}
        className="agent-thinking-panel w-72 p-3"
        onOpenAutoFocus={(event) => {
          // 有滑条时让焦点直接落在滑条上（方向键即可调档）；没有（开关面板）就用 Radix 默认的第一个可聚焦元素
          const slider = contentRef.current?.querySelector<HTMLElement>('[role="slider"]')
          if (!slider) return
          event.preventDefault()
          slider.focus({ preventScroll: true })
        }}
      >
        <div className="flex flex-col gap-3">
          {isCodex && codexConfig ? (
            <ThinkingLevelPicker
              levels={thinkingLevels}
              value={normalizedLevel}
              labels={OPENAI_THINKING_LABELS}
              onCommit={codexConfig.onThinkingCommit}
              mode={mode}
              defaultLevel={codexConfig.defaultLevel}
              modelName={modelName}
              onOpenModelSelector={onOpenModelSelector ? handleOpenModelSelector : undefined}
              fastMode={codexConfig.fastMode}
            />
          ) : capability?.mode === 'toggle' ? (
            <div className="flex items-center justify-between gap-4">
              <span className="text-xs text-foreground/70">思考模式</span>
              <Switch
                aria-label="思考模式"
                checked={isEnabled}
                disabled={enhanced}
                onCheckedChange={checked => codexConfig?.onThinkingCommit({
                  mode: 'standard',
                  level: checked ? capability.levels.at(-1) ?? capability.defaultLevel : 'off',
                })}
                className="h-4 w-7 [&>span]:size-3 [&>span]:data-[state=checked]:translate-x-3"
              />
            </div>
          ) : <ThinkingCapabilityStatus capability={capability} />}
          {!isCodex && codexConfig && capability && mode && (
            <div className="space-y-3 border-t pt-3">
              {(['ultra', 'persistent'] as const).map((strategy) => {
                const label = strategy === 'ultra' ? 'Ultra 协作' : PERSISTENT_LABEL
                return (
                  <div key={strategy} className="flex items-center justify-between gap-3">
                    <div>
                      <p className={cn('text-xs font-medium', strategy === 'persistent' && mode === strategy && 'thinking-persistent-title')}>{label}</p>
                      <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{getThinkingLevelHint(strategy).text}</p>
                    </div>
                    <span className="relative inline-flex shrink-0 rounded-full" data-mode-switch={strategy}>
                      <Switch
                        data-strategy={strategy}
                        aria-label={label}
                        checked={mode === strategy}
                        onCheckedChange={enabled => codexConfig.onThinkingCommit({ mode: enabled ? strategy : 'standard' })}
                      />
                      {strategy === 'persistent' && mode === strategy && <PersistentGlass />}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
