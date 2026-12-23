/**
 * Fusion 模式的「子 Agent 模型」选择：纯函数（标签文案、选中状态映射、乐观更新）。
 *
 * - 主模型走原有的 ModelSelector，这里只管子 Agent；
 * - 子 Agent 模型存在会话元数据的 fusionWorker 里（可跨渠道），未设置（null / undefined）表示「跟随主模型」；
 * - 所选模型后来被停用 / 渠道被删时，界面如实标成「不可用」，而不是悄悄显示成别的模型。
 */

import type { AgentModelRef, AgentSessionMeta, ModelOption, PromaChatMode } from '@proma/shared'

export const FUSION_MAIN_MODEL_LABEL = '主模型'
export const FUSION_WORKER_LABEL = '子 Agent'
export const FUSION_WORKER_FOLLOW_LABEL = '跟随主模型'
export const FUSION_WORKER_FOLLOW_DESCRIPTION = '子 Agent 与主模型使用同一个模型'
export const FUSION_WORKER_THINKING_HINT = '子 Agent 默认最高思考强度'

/** 只有 Fusion 模式才显示子 Agent 选择器 */
export function shouldShowFusionWorkerPicker(mode: PromaChatMode | undefined): boolean {
  return mode === 'fusion'
}

/** 仅确实未设置时跟随主模型。保留不完整的引用，让用户可以看见并清除失效设置。 */
export function normalizeFusionWorker(worker: AgentModelRef | null | undefined): AgentModelRef | null {
  if (worker == null) return null
  return {
    channelId: typeof worker.channelId === 'string' ? worker.channelId.trim() : '',
    modelId: typeof worker.modelId === 'string' ? worker.modelId.trim() : '',
  }
}

export function isSameModelRef(a: AgentModelRef | null | undefined, b: AgentModelRef | null | undefined): boolean {
  if (!a || !b) return false
  return a.channelId === b.channelId && a.modelId === b.modelId
}

export type FusionWorkerResolution =
  | { kind: 'follow' }
  | { kind: 'model'; option: ModelOption }
  | { kind: 'unavailable'; ref: AgentModelRef }

/** 当前子 Agent 设置在可选模型列表里的对应：跟随 / 具体模型 / 已不可用 */
export function resolveFusionWorker(
  worker: AgentModelRef | null | undefined,
  options: readonly ModelOption[],
): FusionWorkerResolution {
  const ref = normalizeFusionWorker(worker)
  if (!ref) return { kind: 'follow' }
  if (!ref.channelId || !ref.modelId) return { kind: 'unavailable', ref }
  const option = options.find((item) => isSameModelRef(item, ref))
  return option ? { kind: 'model', option } : { kind: 'unavailable', ref }
}

export interface FusionWorkerTriggerText {
  /** 触发按钮上的文字 */
  label: string
  /** 悬停提示 */
  tooltip: string
  /** 为 true 时按警示色展示（所选模型已不可用） */
  warning: boolean
}

/** 触发按钮上的文字与悬停提示 */
export function describeFusionWorkerTrigger(
  resolution: FusionWorkerResolution,
  mainModelName: string | undefined,
): FusionWorkerTriggerText {
  switch (resolution.kind) {
    case 'follow':
      return {
        label: FUSION_WORKER_FOLLOW_LABEL,
        tooltip: mainModelName
          ? `${FUSION_WORKER_LABEL}：跟随主模型（${mainModelName}）`
          : `${FUSION_WORKER_LABEL}：跟随主模型`,
        warning: false,
      }
    case 'model':
      return {
        label: resolution.option.modelName,
        tooltip: `${FUSION_WORKER_LABEL}：${resolution.option.channelName} · ${resolution.option.modelName}`,
        warning: false,
      }
    case 'unavailable':
      if (!resolution.ref.channelId || !resolution.ref.modelId) {
        return {
          label: '模型不可用',
          tooltip: `${FUSION_WORKER_LABEL}：模型信息不完整，请重新选择`,
          warning: true,
        }
      }
      return {
        label: `${resolution.ref.modelId}（已停用）`,
        tooltip: `${FUSION_WORKER_LABEL}：${resolution.ref.modelId}（模型已停用或渠道已删除，请重新选择）`,
        warning: true,
      }
  }
}

/** 选择器传给 IPC 的值：选了具体模型 → {channelId, modelId}；选了「跟随主模型」→ null */
export function toFusionWorkerPayload(option: ModelOption | null): AgentModelRef | null {
  return option ? { channelId: option.channelId, modelId: option.modelId } : null
}

/** 乐观更新：把某会话元数据的 fusionWorker 设成 / 清掉（null 时整个字段删掉，不改其他字段） */
export function applyFusionWorker(session: AgentSessionMeta, worker: AgentModelRef | null): AgentSessionMeta {
  const { fusionWorker: _previous, ...rest } = session
  return worker ? { ...rest, fusionWorker: { channelId: worker.channelId, modelId: worker.modelId } } : rest
}

/** 把会话列表里指定会话的 fusionWorker 乐观地改掉；会话不存在时原样返回同一个数组 */
export function updateSessionsFusionWorker(
  sessions: AgentSessionMeta[],
  sessionId: string,
  worker: AgentModelRef | null,
): AgentSessionMeta[] {
  let found = false
  const next = sessions.map((session) => {
    if (session.id !== sessionId) return session
    found = true
    return applyFusionWorker(session, worker)
  })
  return found ? next : sessions
}
