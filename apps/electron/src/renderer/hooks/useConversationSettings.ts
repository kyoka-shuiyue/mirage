/**
 * useConversationSettings — per-conversation 设置读写 hooks
 *
 * 从 Map atoms 中按 conversationId 读取，缺省时返回全局默认值。
 * 通过 ConversationContext 获取 conversationId，避免 props 透传。
 */

import * as React from 'react'
import { atom, useAtom, useAtomValue, useSetAtom, useStore } from 'jotai'
import { useConversationId, useConversationIdOptional } from '@/contexts/session-context'
import { WorkspacePaneContext } from '@/contexts/workspace-pane'
import {
  selectedModelAtom,
  contextLengthAtom,
  thinkingEnabledAtom,
  thinkingLevelAtom,
  conversationModelsAtom,
  conversationContextLengthAtom,
  conversationThinkingEnabledAtom,
  conversationThinkingLevelAtom,
  conversationParallelModeAtom,
} from '@/atoms/chat-atoms'
import type { SelectedModel, ContextLengthValue } from '@/atoms/chat-atoms'
import type { AgentThinkingLevel } from '@proma/shared'
import {
  selectedPromptIdAtom,
  conversationPromptIdAtom,
} from '@/atoms/system-prompt-atoms'

// ===== 通用 Map 读写辅助 =====

type MapAtom<T> = ReturnType<typeof import('jotai').atom<Map<string, T>>>

function useMapValue<T>(mapAtom: MapAtom<T>, key: string, defaultValue: T): T {
  const map = useAtomValue(mapAtom)
  return map.get(key) ?? defaultValue
}

function useMapSetter<T>(
  mapAtom: MapAtom<T>,
  key: string,
): (value: T | ((prev: T) => T)) => void {
  const setMap = useSetAtom(mapAtom)
  return React.useCallback(
    (value: T | ((prev: T) => T)) => {
      setMap((prev) => {
        const map = new Map(prev)
        if (typeof value === 'function') {
          const current = map.get(key)
          map.set(key, (value as (prev: T) => T)(current as T))
        } else {
          map.set(key, value)
        }
        return map
      })
    },
    [key, setMap],
  )
}

// ===== Per-conversation Hooks =====

/** 标题栏和正文可能由两个不同的 React 子树渲染。编辑器只在发起操作的会话里打开。 */
const promptSidebarOwnerAtom = atom<string | null>(null)

export function useConversationPromptSidebar(): [boolean, (open: boolean) => void] {
  const conversationId = useConversationId()
  const [owner, setOwner] = useAtom(promptSidebarOwnerAtom)
  const setOpen = React.useCallback((open: boolean) => {
    setOwner(current => open ? conversationId : current === conversationId ? null : current)
  }, [conversationId, setOwner])
  return [owner === conversationId, setOpen]
}

/** 固定已打开的聊天默认项，后续另一栏更换全局默认值只影响新会话。 */
export function useConversationPaneDefaults(): void {
  const id = useConversationId()
  const store = useStore()
  const { inWorkspace } = React.useContext(WorkspacePaneContext)
  const model = useAtomValue(selectedModelAtom)
  React.useEffect(() => {
    if (!inWorkspace) return
    const remember = <T>(target: MapAtom<T>, value: T): void => {
      store.set(target, current => current.has(id) ? current : new Map(current).set(id, value))
    }
    if (model) remember(conversationModelsAtom, model)
    remember(conversationThinkingLevelAtom, store.get(thinkingLevelAtom))
    remember(conversationThinkingEnabledAtom, store.get(thinkingEnabledAtom))
    remember(conversationContextLengthAtom, store.get(contextLengthAtom))
    remember(conversationPromptIdAtom, store.get(selectedPromptIdAtom))
  }, [id, inWorkspace, model, store])
}

/** 每个对话独立的模型选择 */
export function useConversationModel(): [SelectedModel | null, (m: SelectedModel | null) => void] {
  const conversationId = useConversationId()
  const defaultModel = useAtomValue(selectedModelAtom)
  const value = useMapValue(conversationModelsAtom, conversationId, defaultModel)
  const setter = useMapSetter(conversationModelsAtom, conversationId)
  return [value, setter]
}

/** 可选版本：在 Provider 外返回 null（ModelSelector 双模式用） */
export function useConversationModelOptional(): [SelectedModel | null, ((m: SelectedModel | null) => void) | null] {
  const conversationId = useConversationIdOptional()
  const defaultModel = useAtomValue(selectedModelAtom)
  const map = useAtomValue(conversationModelsAtom)
  const setMap = useSetAtom(conversationModelsAtom)

  const value = conversationId ? (map.get(conversationId) ?? defaultModel) : null

  const setter = React.useCallback(
    (model: SelectedModel | null) => {
      if (!conversationId) return
      setMap((prev) => {
        const m = new Map(prev)
        m.set(conversationId, model)
        return m
      })
    },
    [conversationId, setMap],
  )

  return [value, conversationId ? setter : null]
}

/** 每个对话独立的上下文长度 */
export function useConversationContextLength(): [ContextLengthValue, (v: ContextLengthValue) => void] {
  const conversationId = useConversationId()
  const defaultLength = useAtomValue(contextLengthAtom)
  const value = useMapValue(conversationContextLengthAtom, conversationId, defaultLength)
  const setter = useMapSetter(conversationContextLengthAtom, conversationId)
  return [value, setter]
}

/** 每个对话独立的思考模式 */
export function useConversationThinkingEnabled(): [boolean, (v: boolean) => void] {
  const conversationId = useConversationId()
  const defaultEnabled = useAtomValue(thinkingEnabledAtom)
  const value = useMapValue(conversationThinkingEnabledAtom, conversationId, defaultEnabled)
  const setter = useMapSetter(conversationThinkingEnabledAtom, conversationId)
  return [value, setter]
}

/**
 * 每个对话独立的思考深度，按渠道能力归一化。
 * 用户选择也同步为持久化默认值：重启后当前及新对话保持最近选择，
 * 同时在当前窗口内仍允许各对话独立切换。
 */
export function useConversationThinkingLevel(): [AgentThinkingLevel, (v: AgentThinkingLevel) => void] {
  const conversationId = useConversationId()
  const defaultLevel = useAtomValue(thinkingLevelAtom)
  const setDefaultLevel = useSetAtom(thinkingLevelAtom)
  const value = useMapValue(conversationThinkingLevelAtom, conversationId, defaultLevel)
  const setConversationLevel = useMapSetter(conversationThinkingLevelAtom, conversationId)
  const setter = React.useCallback((level: AgentThinkingLevel) => {
    setConversationLevel(level)
    setDefaultLevel(level)
  }, [setConversationLevel, setDefaultLevel])
  return [value, setter]
}

/** 每个对话独立的并排模式 */
export function useConversationParallelMode(): [boolean, (v: boolean) => void] {
  const conversationId = useConversationId()
  const value = useMapValue(conversationParallelModeAtom, conversationId, false)
  const setter = useMapSetter(conversationParallelModeAtom, conversationId)
  return [value, setter]
}

/** 每个对话独立的系统提示词 ID */
export function useConversationPromptId(): [string, (v: string) => void] {
  const conversationId = useConversationId()
  const defaultPromptId = useAtomValue(selectedPromptIdAtom)
  const value = useMapValue(conversationPromptIdAtom, conversationId, defaultPromptId)
  const setter = useMapSetter(conversationPromptIdAtom, conversationId)
  return [value, setter]
}
