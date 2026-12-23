/**
 * AgentModelControls — 输入区右下角的模型控件
 *
 * 普通模式：只有主模型选择器（行为与原来完全一致）。
 * Fusion 模式：并排两个紧凑选择器——「主模型」（同一个 ModelSelector，只多一个小标签）与「子 Agent」
 * （FusionWorkerSelector，可选「跟随主模型」或任意已启用渠道的任意模型）。
 * 两个触发按钮共享可用空间，使用统一的模型简称，完整名在悬停提示与面板里。
 */

import * as React from 'react'
import { ModelSelector } from '@/components/chat/ModelSelector'
import type { ModelOption } from '@proma/shared'
import { useDisplayedChatMode } from './ChatModeSelector'
import { FusionWorkerSelector } from './FusionWorkerSelector'
import { FUSION_MAIN_MODEL_LABEL, shouldShowFusionWorkerPicker } from './fusion-worker'

interface AgentModelControlsProps {
  sessionId: string
  /** 会话元数据是否已就绪：子 Agent 设置写在会话元数据里，没有它时不显示子 Agent 选择器 */
  hasSessionMeta: boolean
  externalSelectedModel: { channelId: string; modelId: string } | null
  onModelSelect: (option: ModelOption) => void
  /** 主模型的显示名，用于子 Agent「跟随主模型」的悬停提示 */
  mainModelName?: string
  /** 与同一个 AgentView 中的错误恢复和思考设置共享打开状态。 */
  useSharedOpenState: boolean
}

export function AgentModelControls({
  sessionId,
  hasSessionMeta,
  externalSelectedModel,
  onModelSelect,
  mainModelName,
  useSharedOpenState,
}: AgentModelControlsProps): React.ReactElement {
  const chatMode = useDisplayedChatMode(sessionId)
  const fusion = hasSessionMeta && shouldShowFusionWorkerPicker(chatMode)

  return (
    <div className="agent-model-controls flex min-w-0 items-center gap-1" data-fusion={fusion || undefined}>
      <ModelSelector
        externalSelectedModel={externalSelectedModel}
        onModelSelect={onModelSelect}
        compact
        useSharedOpenState={useSharedOpenState}
        triggerLabel={fusion ? FUSION_MAIN_MODEL_LABEL : undefined}
      />
      {fusion && (
        <>
          <span aria-hidden className="h-4 w-px shrink-0 bg-border/70" />
          <FusionWorkerSelector sessionId={sessionId} mainModelName={mainModelName} />
        </>
      )}
    </div>
  )
}
