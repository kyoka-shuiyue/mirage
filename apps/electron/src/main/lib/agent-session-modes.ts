import { isDelegatedSession, migrateChatMode, permissionModeForChatMode } from '@proma/shared'
import type {
  AgentSendInput,
  AgentSessionMeta,
  AgentThinkingLevel,
  AgentThinkingSelection,
  PromaChatMode,
  PromaPermissionMode,
} from '@proma/shared'

const levels: readonly AgentThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/** 一次生成互斥的会话开关。启用增强模式不覆盖普通档，也不修改用户的默认值。 */
export function thinkingSelectionPatch(meta: AgentSessionMeta, selection: AgentThinkingSelection) {
  if (!selection || !['standard', 'ultra', 'persistent'].includes(selection.mode)) {
    throw new Error('无效的 Agent 协作模式')
  }
  if (selection.level !== undefined && (selection.mode !== 'standard' || !levels.includes(selection.level))) {
    throw new Error('无效的思考档位，增强模式保留原有普通档')
  }
  if (selection.mode !== 'standard' && isDelegatedSession(meta)) {
    throw new Error('协作子会话不能开启 Ultra 或 Persistent')
  }
  return {
    ultraMode: selection.mode === 'ultra',
    persistentMode: selection.mode === 'persistent',
    ...(selection.level !== undefined ? { reasoningLevel: selection.level } : {}),
  }
}

/** 以启动时的会话为准。恢复的子会话连旧版遗留的协作标记也不继承。 */
export function resolveRunModes(
  meta: AgentSessionMeta | undefined,
  input: Pick<AgentSendInput, 'triggeredBy' | 'permissionModeOverride' | 'automationContext'>,
) {
  const child = input.triggeredBy === 'delegation' || isDelegatedSession(meta)
  const storedMode = migrateChatMode(meta?.chatMode, meta?.permissionMode)
  const chatMode = child && storedMode === 'fusion' ? migrateChatMode(undefined, meta?.permissionMode) : storedMode
  const interactive = !input.automationContext && (!input.triggeredBy || input.triggeredBy === 'user')
  // 桌面队列旧版本可能带有入队时已失效的权限值。外部入口保留自己的显式约束。
  const permissionMode = child && chatMode === 'plan' ? 'plan'
    : (!interactive ? input.permissionModeOverride : undefined) ?? permissionModeForChatMode(chatMode)
  const persistentMode = interactive && !child && meta?.persistentMode === true
  const ultraMode = !child && (persistentMode || meta?.ultraMode === true)
  return { chatMode, permissionMode, ultraMode, persistentMode, child, interactive }
}

/** 首派与续跑使用同一份子会话边界。 */
export function childSessionOptions(permissionMode: PromaPermissionMode, reasoningLevel?: AgentThinkingLevel) {
  return {
    ultraMode: false,
    persistentMode: false,
    chatMode: permissionMode === 'plan' ? 'plan' as const : 'build' as const,
    permissionMode,
    ...(reasoningLevel ? { reasoningLevel } : {}),
  }
}

export function approvedChatMode(current: PromaChatMode | undefined, permission: PromaPermissionMode): PromaChatMode {
  if (permission === 'plan') return 'plan'
  return current === 'fusion' || current === 'goal' ? current : 'build'
}
