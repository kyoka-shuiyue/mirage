import { useContext } from 'react'
import { useAtomValue, type Atom } from 'jotai'
import { AgentViewContext } from '@/contexts/workspace-pane'

/** 消息或工具结果既可在会话里渲染，也可在独立预览中复用。 */
export function useAgentViewSessionId(fallback: Atom<string | null>): string | null {
  const owner = useContext(AgentViewContext)
  const activeSession = useAtomValue(fallback)
  return owner?.sessionId ?? activeSession
}
