import * as React from 'react'
import type { PrimitiveAtom } from 'jotai'

/** 分屏只改变全局快捷键的归属，不暂停非焦点会话的渲染或流式处理。 */
export const WorkspacePaneContext = React.createContext<{ active: boolean; inWorkspace: boolean }>({
  active: true,
  inWorkspace: false,
})

/** 每个 AgentView 都有自己的会话与模型弹层，包括同屏的临时 Agent。 */
export const AgentViewContext = React.createContext<{
  sessionId: string
  modelSelectorOpen: PrimitiveAtom<boolean>
} | null>(null)
