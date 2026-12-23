import { applyReasoningRequestPolicy, resolveReasoningCapability, resolveReasoningProfile, type ReasoningTransport } from '@proma/shared'
import type { StreamRequestInput } from './types'

/** Chat 与 Agent 复用能力和协议约束；不依赖 Electron。 */
export function applyChatReasoning(payload: unknown, input: StreamRequestInput, transport: ReasoningTransport): unknown {
  const profile = resolveReasoningProfile({ modelId: input.modelId, transport })
  const capability = input.reasoningCapability ?? resolveReasoningCapability({ profile })
  return applyReasoningRequestPolicy(payload, capability, transport, input.thinkingEnabled ? input.thinkingLevel : 'off', profile)
}
