/**
 * 协作子 Agent 的目标模型与思考强度解析（纯函数）。
 *
 * 规则：
 * - Fusion 已选执行模型时，以本轮用户选择为准，工具不得临时换模型。
 * - 其余情况下跨渠道需同时传 channelId 和 modelId。
 * - 只传 modelId：按父会话渠道查找（兼容旧调用）。
 * - 都不传：Fusion 模式用会话里选的子 Agent 模型（未选则沿用主模型），其余模式沿用父会话模型。
 * - Fusion 模式下未指定思考强度时默认最高档（max，运行时按模型能力归一化）。
 */

import { isDelegatedSession, type AgentModelRef, type AgentThinkingLevel } from '@proma/shared'

/** 每轮构建工具时与系统提示共用的快照。 */
export interface DelegationPolicy {
  ultraMode: boolean
  fusionWorker?: AgentModelRef
}

export interface DelegationTargetInput {
  parentChannelId: string
  parentModelId?: string
  chatMode?: string
  ultraMode?: boolean
  fusionWorker?: AgentModelRef
  requestedChannelId?: string
  requestedModelId?: string
}

export interface DelegationTarget {
  channelId: string
  modelId?: string
  /** 未显式指定时的默认思考强度；undefined 表示沿用新会话默认值 */
  thinkingLevel?: AgentThinkingLevel
}

export function resolveDelegationTarget(input: DelegationTargetInput): DelegationTarget {
  const fusion = input.chatMode === 'fusion'
  const thinkingLevel: AgentThinkingLevel | undefined = fusion || input.ultraMode ? 'max' : undefined

  if (fusion && input.fusionWorker) {
    const channelId = input.fusionWorker.channelId?.trim()
    const modelId = input.fusionWorker.modelId?.trim()
    if (!channelId || !modelId) throw new Error('Fusion 执行模型信息不完整，请重新选择执行模型')
    if ((input.requestedChannelId && input.requestedChannelId !== channelId)
      || (input.requestedModelId && input.requestedModelId !== modelId)) {
      throw new Error('Fusion 只能使用用户本轮选择的执行模型，请省略 channelId 和 modelId 后重新委派')
    }
    return { channelId, modelId, thinkingLevel }
  }
  if (input.requestedChannelId && input.requestedChannelId !== input.parentChannelId) {
    if (!input.requestedModelId) {
      throw new Error('跨渠道委派需要同时指定 modelId：不同渠道的模型 ID 不通用，请先调用 list_available_agent_models')
    }
    return { channelId: input.requestedChannelId, modelId: input.requestedModelId, thinkingLevel }
  }
  if (input.requestedModelId) {
    return { channelId: input.parentChannelId, modelId: input.requestedModelId, thinkingLevel }
  }
  return { channelId: input.parentChannelId, modelId: input.parentModelId, thinkingLevel }
}

/** Ultra 的派发策略不传给子会话，最高思考档位由运行时保证。 */
export function resolveDelegationThinkingLevel(
  ultraMode: boolean | undefined,
  requested: AgentThinkingLevel | undefined,
  fallback: AgentThinkingLevel | undefined,
): AgentThinkingLevel | undefined {
  return ultraMode ? 'max' : requested ?? fallback
}

export function canOfferCollaboration(
  triggeredBy: string | undefined,
  parentSessionId?: string,
  delegationDepth = 0,
  sourceDelegationId?: string,
): boolean {
  return triggeredBy !== 'delegation' && !isDelegatedSession({ parentSessionId, delegationDepth, sourceDelegationId })
}
