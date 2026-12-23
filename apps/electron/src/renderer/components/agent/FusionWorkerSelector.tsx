/**
 * FusionWorkerSelector — Fusion 模式下的「子 Agent 模型」选择器
 *
 * 紧凑触发按钮「子 Agent｜模型名 ▾」，点击向上展开与主模型选择器同款的面板（搜索 + 按渠道分组），
 * 列出所有已启用渠道里已启用的模型（可与主模型不同供应商），列表最上方是「跟随主模型」（= 清除设置）。
 * 面板底部固定一行提示：子 Agent 默认最高思考强度。
 *
 * 选择走 updateSessionFusionWorker：先乐观更新会话列表里的 fusionWorker，失败时只回滚这一个字段并 toast 报错
 * （不整条替换元数据，避免覆盖期间其他字段的更新）。
 */

import * as React from 'react'
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai'
import { Brain, Link2, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { channelsAtom, channelsLoadedAtom } from '@/atoms/chat-atoms'
import { agentSessionsAtom, sessionAllowsCollaborationAtom } from '@/atoms/agent-atoms'
import { saveSessionSetting } from '@/lib/agent-session-settings'
import { buildModelOptions } from '@/components/chat/ModelSelector'
import { ModelPickerPanel, modelPickerPopoverClass } from '@/components/chat/ModelPickerPanel'
import { ModelTriggerContent } from '@/components/chat/ModelTriggerContent'
import { compactModelName } from '@/components/chat/compact-model-name'
import { inputToolbarControlHeightClass } from '@/components/ai-elements/input-toolbar-styles'
import { getModelLogo } from '@/lib/model-logo'
import { cn } from '@/lib/utils'
import type { ModelOption } from '@proma/shared'
import {
  FUSION_WORKER_FOLLOW_DESCRIPTION,
  FUSION_WORKER_FOLLOW_LABEL,
  FUSION_WORKER_LABEL,
  FUSION_WORKER_THINKING_HINT,
  describeFusionWorkerTrigger,
  isSameModelRef,
  normalizeFusionWorker,
  resolveFusionWorker,
  toFusionWorkerPayload,
  updateSessionsFusionWorker,
} from './fusion-worker'

interface FusionWorkerSelectorProps {
  sessionId: string
  /** 主模型的显示名，仅用于「跟随主模型」的悬停提示 */
  mainModelName?: string
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function FusionWorkerSelector({ sessionId, mainModelName }: FusionWorkerSelectorProps): React.ReactElement | null {
  const store = useStore()
  const [channels, setChannels] = useAtom(channelsAtom)
  const channelsLoaded = useAtomValue(channelsLoadedAtom)
  const sessions = useAtomValue(agentSessionsAtom)
  const setSessions = useSetAtom(agentSessionsAtom)
  const [open, setOpen] = React.useState(false)
  const [tooltipOpen, setTooltipOpen] = React.useState(false)

  const worker = normalizeFusionWorker(sessions.find((item) => item.id === sessionId)?.fusionWorker)
  const options = React.useMemo(() => buildModelOptions(channels), [channels])
  const resolution = React.useMemo(() => resolveFusionWorker(worker, options), [worker, options])
  const loading = !channelsLoaded && resolution.kind === 'unavailable' && Boolean(worker?.modelId && worker.channelId)
  const trigger = loading && worker ? { label: worker.modelId, tooltip: '正在读取子 Agent 模型', warning: false }
    : describeFusionWorkerTrigger(resolution, mainModelName)

  // 每次打开面板时刷新渠道列表，确保最新（与主模型选择器一致）
  React.useEffect(() => {
    if (!open) return
    let active = true
    window.electronAPI.listChannels().then(result => {
      if (active) setChannels(result)
    }).catch((error: unknown) => {
      if (active) toast.error('子 Agent 模型列表刷新失败', { description: getErrorMessage(error) })
    })
    return () => { active = false }
  }, [open, setChannels])

  // 面板打开时不显示悬停提示，避免与面板互相遮挡
  React.useEffect(() => {
    if (open) setTooltipOpen(false)
  }, [open])

  const handleSelect = React.useCallback((option: ModelOption | null): void => {
    setOpen(false)
    if (!store.get(sessionAllowsCollaborationAtom(sessionId))) return
    const next = toFusionWorkerPayload(option)
    if (next === null ? worker === null : isSameModelRef(next, worker)) return

    void saveSessionSetting(store, sessionId, 'worker', {
      previous: worker,
      next,
      apply: value => setSessions(prev => updateSessionsFusionWorker(prev, sessionId, value)),
      save: async () => normalizeFusionWorker((await window.electronAPI.updateSessionFusionWorker(sessionId, next)).fusionWorker),
    }).catch((error: unknown) => {
      toast.error('子 Agent 模型切换失败', { description: getErrorMessage(error) })
    })
  }, [sessionId, setSessions, store, worker])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip
        open={tooltipOpen}
        onOpenChange={(nextOpen) => setTooltipOpen(nextOpen && !open)}
      >
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={trigger.tooltip}
              data-fusion-worker-trigger={loading ? 'loading' : resolution.kind}
              className={cn(
                'model-selector-trigger flex min-w-0 items-center gap-1.5 rounded-control px-2 text-xs transition-colors',
                trigger.warning ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground',
                'hover:bg-accent hover:text-foreground focus:outline-none focus-visible:bg-accent focus-visible:text-foreground',
                inputToolbarControlHeightClass,
              )}
            >
              <ModelTriggerContent
                roleLabel={FUSION_WORKER_LABEL}
                name={compactModelName(trigger.label)}
                icon={resolution.kind === 'model' ? (
                  <img src={getModelLogo(resolution.option.modelId, resolution.option.provider)} alt="" className="size-4 shrink-0 rounded object-cover" />
                ) : trigger.warning ? (
                  <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
                ) : <Link2 className="size-3.5 shrink-0" aria-hidden />}
              />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="top">{trigger.tooltip}</TooltipContent>
      </Tooltip>

      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        collisionPadding={12}
        className={modelPickerPopoverClass}
        aria-label="选择子 Agent 模型"
      >
        {trigger.warning && (
          <p role="status" className="shrink-0 break-all border-b px-3.5 py-2 text-xs text-amber-700 dark:text-amber-300">{trigger.tooltip}</p>
        )}
        <ModelPickerPanel
          channels={channels}
          options={options}
          selected={resolution.kind === 'model' ? resolution.option : null}
          onSelect={handleSelect}
          leadingOption={{
            label: FUSION_WORKER_FOLLOW_LABEL,
            description: FUSION_WORKER_FOLLOW_DESCRIPTION,
            selected: resolution.kind === 'follow',
            onSelect: () => handleSelect(null),
            icon: <Link2 className="size-3.5" />,
          }}
          footer={(
            <div className="flex shrink-0 items-center gap-1.5 border-t border-border/60 px-3.5 py-2 text-xs text-muted-foreground">
              <Brain className="size-3.5 shrink-0" aria-hidden />
              <span>{FUSION_WORKER_THINKING_HINT}</span>
            </div>
          )}
        />
      </PopoverContent>
    </Popover>
  )
}
