import { isUserInputMessage } from '@proma/session-core'
import type { SDKAssistantMessage, SDKContentBlock, SDKMessage, SDKToolResultBlock, SDKUserMessage } from '@proma/shared'

export type ToolResults = ReadonlyMap<SDKContentBlock, SDKToolResultBlock>

// 重放和仍在拼接参数的快照都没有发起新调用。
export function isSubmittedAssistant(message: SDKMessage): message is SDKAssistantMessage {
  return message.type === 'assistant' && !message.isReplay && !('_partial' in message && message._partial === true)
}

/** 按调用块匹配同一父任务内的后续回执，允许上一次调用结束后复用 ID。 */
export function matchToolResults(messages: readonly SDKMessage[]): ToolResults {
  const results = new Map<SDKContentBlock, SDKToolResultBlock>()
  const pending = new Map<string, SDKContentBlock | null>()
  for (const message of messages) {
    if (message.type !== 'user' && !isSubmittedAssistant(message)) continue
    if (message.type === 'user' && isUserInputMessage(message as SDKUserMessage)) {
      pending.clear()
      continue
    }
    const row = message as SDKAssistantMessage | SDKUserMessage
    const content = row.message?.content
    if (!Array.isArray(content)) continue
    for (const block of content) {
      if (row.type === 'assistant' && block.type === 'tool_use' && typeof block.id === 'string' && block.id) {
        const key = JSON.stringify([row.parent_tool_use_id, block.id])
        const prior = pending.get(key)
        // 同号调用同时在途，回执归属不明确。保留未确认，不把一份结果套给两次调用。
        pending.set(key, prior === undefined || prior === block ? block : null)
      } else if (row.type === 'user' && block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
        const key = JSON.stringify([row.parent_tool_use_id, block.tool_use_id])
        const call = pending.get(key)
        if (!call) continue
        results.set(call, block as SDKToolResultBlock)
        pending.delete(key)
      }
    }
  }
  return results
}

/** 没有回执和成功要严格分开。 */
export function toolFailed(results: ToolResults, block: SDKContentBlock): boolean | undefined {
  const receipt = results.get(block)
  return receipt && receipt.is_error === true
}

/** 只合并相邻、同类的终端调用，说明与其他工具保留原有顺序。 */
export function groupCommandRuns(blocks: SDKContentBlock[]): number[][] {
  const runs: number[][] = []
  for (const [index, block] of blocks.entries()) {
    const previous = blocks[index - 1]
    const command = block.type === 'tool_use' && (block.name === 'Bash' || block.name === 'TerminalExecute')
    if (command && previous?.type === 'tool_use' && previous.name === block.name) {
      runs[runs.length - 1]!.push(index)
    } else {
      runs.push([index])
    }
  }
  return runs
}
