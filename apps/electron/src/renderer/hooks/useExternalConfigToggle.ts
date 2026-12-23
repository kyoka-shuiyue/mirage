/**
 * useExternalConfigToggle — 项目「禁用全部外部配置」开关
 *
 * 调用主进程 IPC 写入项目设置，再用返回的最新项目替换 agentWorkspacesAtom 中的同一项，
 * 并用 toast 告知结果。设置从该项目的下一轮 Agent 运行起生效。
 */

import * as React from 'react'
import { useSetAtom } from 'jotai'
import { toast } from 'sonner'
import { agentWorkspacesAtom } from '@/atoms/agent-atoms'
import { getExternalConfigSuccessMessage } from '@/lib/external-config-isolation'

/** 返回 (项目 ID, 目标状态) => Promise；失败时已 toast，不会抛出。 */
export function useExternalConfigToggle(): (workspaceId: string, disabled: boolean) => Promise<void> {
  const setWorkspaces = useSetAtom(agentWorkspacesAtom)

  return React.useCallback(async (workspaceId: string, disabled: boolean): Promise<void> => {
    try {
      const updated = await window.electronAPI.setWorkspaceExternalConfigDisabled(workspaceId, disabled)
      setWorkspaces((prev) => prev.map((workspace) => (workspace.id === updated.id ? updated : workspace)))
      toast.success(getExternalConfigSuccessMessage(disabled))
    } catch (error) {
      console.error('[侧边栏] 切换项目外部配置失败:', error)
      toast.error(error instanceof Error ? error.message : '切换外部配置失败')
    }
  }, [setWorkspaces])
}
