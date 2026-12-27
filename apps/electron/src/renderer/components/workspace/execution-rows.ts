import type { SDKMessage, SDKToolUseBlock } from '@proma/shared'
import { isSubmittedAssistant, matchToolResults, toolFailed } from '../agent/command-runs'
import { getInputSummary, getToolDisplayName } from '../agent/tool-utils'

interface ExecutionRow {
  id: string
  title: string
  detail: string | null
  name: string
  status: 'done' | 'failed' | 'active' | 'unknown'
}

/** 只显示公开工具调用。完成和失败以 tool_result 为准，不把整轮结束推断为工具成功。 */
export function executionRows(messages: SDKMessage[], live: SDKMessage[], running: boolean): ExecutionRow[] {
  // 与主消息区保持一致。同一 UUID 的实时快照替代旧快照，工具 ID 可以跨调用重复。
  const snapshots = new Map<string | SDKMessage, SDKMessage>()
  const current = new Set(live)
  for (const message of [...messages, ...live]) {
    const uuid = 'uuid' in message && typeof message.uuid === 'string' ? message.uuid : undefined
    snapshots.set(uuid ? message.type + ':uuid:' + uuid : message, message)
  }
  const all = [...snapshots.values()]
  const results = matchToolResults(all)
  const rows: ExecutionRow[] = []
  for (const [index, message] of all.entries()) {
    if (!isSubmittedAssistant(message)) continue
    const content = message.message?.content
    if (!Array.isArray(content)) continue
    for (const [offset, block] of content.entries()) {
      if (block.type !== 'tool_use' || typeof block.name !== 'string' || typeof block.id !== 'string') continue
      const tool = block as SDKToolUseBlock
      const failed = toolFailed(results, tool)
      rows.push({
        id: JSON.stringify([message.uuid || index, offset, tool.id]),
        name: tool.name,
        title: getToolDisplayName(tool.name),
        detail: tool.input && typeof tool.input === 'object' ? getInputSummary(tool.name, tool.input) : null,
        status: failed !== undefined ? failed ? 'failed' : 'done' : running && current.has(message) ? 'active' : 'unknown',
      })
    }
  }
  return rows
}
