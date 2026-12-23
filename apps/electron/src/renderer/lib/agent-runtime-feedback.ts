import type {
  AgentInputReceipt,
  AgentRuntimeFeedback,
  AgentToolFeedback,
} from '@proma/shared'

const MAX_INPUT_RECEIPTS = 20

export interface AgentRuntimeFeedbackState {
  inputs: Record<string, AgentInputReceipt>
  tools: Record<string, AgentToolFeedback>
}

/** 收到真正的运行终态后收束展示，不由“停止请求已接受”提前调用。 */
export function finishRuntimeFeedback(previous: AgentRuntimeFeedbackState | undefined, timestamp = Date.now()): AgentRuntimeFeedbackState | undefined {
  if (!previous) return undefined
  return {
    tools: {},
    inputs: Object.fromEntries(Object.entries(previous.inputs).map(([id, receipt]) => [id,
      receipt.status === 'queued' ? { ...receipt, status: 'cancelled' as const, timestamp } : receipt,
    ])),
  }
}

const INPUT_STATUS_ORDER: Record<AgentInputReceipt['status'], number> = {
  queued: 0,
  consumed: 1,
  handled: 2,
  cancelled: 2,
}

function emptyState(): AgentRuntimeFeedbackState {
  return { inputs: {}, tools: {} }
}

function shouldApplyReceipt(previous: AgentInputReceipt | undefined, next: AgentInputReceipt): boolean {
  if (!previous) return true

  const previousOrder = INPUT_STATUS_ORDER[previous.status]
  const nextOrder = INPUT_STATUS_ORDER[next.status]
  if (nextOrder < previousOrder) return false
  if (nextOrder === previousOrder && next.timestamp < previous.timestamp) return false
  return true
}

function limitReceipts(inputs: Record<string, AgentInputReceipt>): Record<string, AgentInputReceipt> {
  const entries = Object.entries(inputs)
  if (entries.length <= MAX_INPUT_RECEIPTS) return inputs

  entries.sort(([, left], [, right]) => left.timestamp - right.timestamp)
  for (const [messageId] of entries.slice(0, entries.length - MAX_INPUT_RECEIPTS)) {
    delete inputs[messageId]
  }
  return inputs
}

/**
 * 合并一条 Agent 运行时反馈。输入按 messageId 去重，工具只保留仍运行的活动项。
 */
export function applyRuntimeFeedback(
  previous: AgentRuntimeFeedbackState | undefined,
  event: AgentRuntimeFeedback,
): AgentRuntimeFeedbackState {
  const current = previous ?? emptyState()

  if (event.kind === 'input') {
    const receipt = event.receipt
    const existing = current.inputs[receipt.messageId]
    if (!shouldApplyReceipt(existing, receipt)) return current

    const inputs = { ...current.inputs }
    delete inputs[receipt.messageId]
    inputs[receipt.messageId] = receipt
    return { inputs: limitReceipts(inputs), tools: current.tools }
  }

  const tool = event.tool
  const tools = { ...current.tools }
  if (tool.phase === 'completed') {
    if (!tools[tool.toolUseId]) return current
    delete tools[tool.toolUseId]
    return { inputs: current.inputs, tools }
  }

  // 重新插入以保留最新活动顺序，界面据此显示最近更新的运行工具。
  delete tools[tool.toolUseId]
  tools[tool.toolUseId] = tool
  return { inputs: current.inputs, tools }
}
