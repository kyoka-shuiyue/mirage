import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { applyReasoningRequestPolicy, resolveReasoningProfile, type AgentThinkingLevel, type ReasoningCapability, type ReasoningTransport } from '@proma/shared'

export interface ReasoningRequestSettings {
  capability: ReasoningCapability
  modelId?: string
  transport: ReasoningTransport
  thinkingLevel?: AgentThinkingLevel
}

/** 放在其它请求扩展之后，避免旧设置或 SDK 默认值覆盖固定路由。 */
export function createReasoningCapabilityExtension(settings: ReasoningRequestSettings): (pi: ExtensionAPI) => void {
  const profile = resolveReasoningProfile({ modelId: settings.modelId, transport: settings.transport })
  return pi => {
    pi.on('before_provider_request', event => applyReasoningRequestPolicy(event.payload, settings.capability, settings.transport, settings.thinkingLevel, profile))
  }
}
