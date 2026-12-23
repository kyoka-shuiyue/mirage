import { convertLegacyMessage, extractUserText, isUserInputMessage, normalizeThinkTagsInContentBlocks } from '@proma/session-core'
import type { AgentMessage, AgentSessionMeta, SDKAssistantMessage, SDKMessage, SDKResultMessage, SDKUserMessage } from '@proma/shared'
import type { HeadlessAgentRunCallbacks } from './agent-headless-runner-registry'
import { buildDelegationPrompt } from './agent-collaboration-utils'
import { DelegationEvidenceCollector, type DelegationWorkEvidence } from './agent-collaboration-evidence'

type CompletionOptions = Parameters<HeadlessAgentRunCallbacks['onComplete']>[1]
export type DelegationOutcome =
  | { status: 'completed'; resultSummary: string; workEvidence?: DelegationWorkEvidence }
  | { status: 'failed'; error: string }
  | { status: 'cancelled' }

function resultError(subtype?: string, errors?: string[]): string | undefined {
  const detail = errors?.filter((error) => typeof error === 'string' && error.trim()).join('\n')
  return detail || (subtype && subtype !== 'success' ? `子会话运行失败（${subtype}）` : undefined)
}

/** 旧记录没有续跑标记，只兼容唯一输入带原始父会话、委派 ID 的首派。 */
export function resolvePersistedDelegationOutcome(messages: SDKMessage[], session: AgentSessionMeta): DelegationOutcome {
  const { delegationUserMessageUuid, parentSessionId, sourceDelegationId } = session
  if (delegationUserMessageUuid !== undefined) {
    return resolveDelegationOutcome(messages, undefined, delegationUserMessageUuid)
  }
  const input = messages.find((message): message is SDKUserMessage => {
    if (message?.type !== 'user' || ('_partial' in message && message._partial)) return false
    const user = message as SDKUserMessage
    return !user.isReplay && user.tool_use_result == null && isUserInputMessage(user)
  })
  const header = parentSessionId && sourceDelegationId && buildDelegationPrompt({
    parentSessionId, delegationId: sourceDelegationId, role: session.delegationRole ?? 'custom', task: '',
  }).split('\n', 1)[0]
  if (!input || !header || extractUserText(input)?.split(/\r?\n/, 1)[0] !== header) {
    return { status: 'failed', error: '无法核实旧委派的消息来源，不能回传子会话答复。' }
  }
  return resolveDelegationOutcome(messages)
}

/** 从本次委派的输入开始，到下一个独立用户输入之前，只取最后一次工具调用后的公开答复。 */
export function resolveDelegationOutcome(
  messages: readonly (AgentMessage | SDKMessage)[],
  options?: CompletionOptions,
  userMessageUuid?: string,
  readPersisted?: () => SDKMessage[],
): DelegationOutcome {
  if (options?.stoppedByUser) return { status: 'cancelled' }
  const failure = resultError(options?.resultSubtype, options?.resultErrors)
  if (failure) return { status: 'failed', error: failure }

  let inTurn = false
  let answer = ''
  let error: string | undefined
  // 旧委派仅能核验首派答复，不为没有 UUID 边界的记录推断工具行为。
  const evidence = userMessageUuid ? new DelegationEvidenceCollector() : undefined
  const history = messages.length ? messages : readPersisted?.() ?? []
  for (const row of history) {
    if (!row || typeof row !== 'object') continue
    if (userMessageUuid !== undefined && !inTurn && ('type' in row ? ('uuid' in row && row.uuid) : row.id) !== userMessageUuid) continue
    if (!('type' in row) && row.role === 'tool') {
      answer = ''
      continue
    }
    const message = 'type' in row ? row : convertLegacyMessage(row)
    if (('parent_tool_use_id' in message && message.parent_tool_use_id)
      || ('_partial' in message && message._partial) || ('isReplay' in message && message.isReplay)) continue
    if (message.type === 'user') {
      const user = message as SDKUserMessage
      if (user.isSynthetic) continue
      const content = user.message?.content
      if (user.tool_use_result != null || (Array.isArray(content) && content.some((block) => block.type === 'tool_result'))) {
        if (inTurn) evidence?.recordResults(user)
        answer = ''
      } else if (inTurn) {
        if (userMessageUuid === undefined) {
          return { status: 'failed', error: '旧委派包含多个用户轮次，无法确认最后一次委派，不能回传子会话答复。' }
        }
        break
      } else if (isUserInputMessage(user)) {
        inTurn = true
        answer = ''
        error = undefined
      }
      continue
    }
    if (!inTurn) continue
    if (message.type === 'result') {
      const result = message as SDKResultMessage
      if (!result.isSyntheticCompactionResult) error = resultError(result.subtype, result.errors) ?? error
      continue
    }
    if (message.type !== 'assistant') continue
    const assistant = message as SDKAssistantMessage
    const stop = assistant.message?.stop_reason
    error = assistant.error?.message || (assistant.error || stop === 'error' || stop === 'aborted' || stop === 'length'
      ? '子会话输出异常或提前结束' : undefined)
    const blocks = assistant.message?.content
    answer = ''
    if (!error) evidence?.recordCalls(assistant)
    if (error || !Array.isArray(blocks) || stop === 'toolUse' || blocks.some((block) => block.type === 'tool_use')) continue
    answer = normalizeThinkTagsInContentBlocks(blocks)
      .flatMap((block) => block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])
      .join('\n').trim()
  }

  if (error) return { status: 'failed', error }
  if (!inTurn || !answer) return { status: 'failed', error: '未找到对应委派轮次的最终答复，不能回传子会话记录。' }
  const workEvidence = evidence?.summary()
  return { status: 'completed', resultSummary: answer, ...(workEvidence && { workEvidence }) }
}
