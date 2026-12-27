import { AGENT_RUNTIME_METHODS } from '@proma/shared'
import { resolveDelegationWaitSeconds } from '../main/lib/agent-collaboration-utils'

const DEFAULT_PARENT_REQUEST_TIMEOUT_MS = 120_000
const DELEGATION_RESPONSE_GRACE_MS = 30_000
export const IMAGE_GENERATION_TIMEOUT_MS = 5 * 60_000
// AskUserQuestion 属于用户主导的自由文本交互；两分钟不足以完成输入。
export const ASK_USER_QUESTION_TIMEOUT_MS = 15 * 60_000

/**
 * Utility Process 请求主进程的等待时间。
 * 长任务按各自的上限等待；协作留出汇总和传输结果的时间。
 */
export function getParentRequestTimeoutMs(method: string, payload: unknown): number {
  const tool = payload as { toolName?: unknown; input?: { timeoutSeconds?: unknown; waitForCompletion?: unknown } } | null
  if (method === AGENT_RUNTIME_METHODS.CAPABILITY_CUSTOM_TOOL) {
    if (tool?.toolName === 'GenerateImage') return IMAGE_GENERATION_TIMEOUT_MS
    if (
      tool?.toolName === 'mcp__collaboration__wait_for_delegations'
      || tool?.toolName === 'mcp__collaboration__continue_delegation'
      || (tool?.toolName === 'mcp__collaboration__delegate_agents' && tool.input?.waitForCompletion === true)
    ) {
      const waitMs = resolveDelegationWaitSeconds(tool.input?.timeoutSeconds) * 1000
      return Math.max(DEFAULT_PARENT_REQUEST_TIMEOUT_MS, waitMs + DELEGATION_RESPONSE_GRACE_MS)
    }
  }
  if (
    method === AGENT_RUNTIME_METHODS.CAPABILITY_CAN_USE_TOOL
    && tool?.toolName === 'AskUserQuestion'
  ) {
    return ASK_USER_QUESTION_TIMEOUT_MS
  }
  return DEFAULT_PARENT_REQUEST_TIMEOUT_MS
}
