import type { SDKContentBlock, SDKMessage, SDKUserMessage } from '@proma/shared'

/** 结果存在即代表命令已结束，失败结果也必须计入完成状态。 */
export function getCommandResults(messages: SDKMessage[]): Map<string, boolean> {
  const results = new Map<string, boolean>()
  for (const message of messages) {
    if (message.type !== 'user') continue
    const content = (message as SDKUserMessage).message?.content
    if (!Array.isArray(content)) continue
    for (const block of content) {
      if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') results.set(block.tool_use_id, block.is_error === true)
    }
  }
  return results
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
