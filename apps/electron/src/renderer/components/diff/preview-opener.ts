/**
 * useOpenPreview — 统一的预览入口 Hook
 *
 * 把分散在 SidePanel / PreviewOpenButton / AgentView 等处的「打开预览」逻辑收敛到一处。
 * 文件、Markdown 与 Diff 一律在右侧工作区的预览 Tab 打开，不再占用主内容区。
 */

import * as React from 'react'
import { useStore } from 'jotai'
import type { BrowserPreviewOpenInput } from '@proma/shared'
import { toast } from 'sonner'
import {
  getPreviewFileId,
  previewFileMapAtom,
  previewFilesMapAtom,
  previewPanelOpenMapAtom,
  type PreviewFile,
} from '@/atoms/preview-atoms'
import {
  activeTabIdAtom,
  closeTab,
  isPreviewTab,
  sessionViewStateMapAtom,
  tabsAtom,
} from '@/atoms/tab-atoms'
import { agentDiffPanelTabAtom, agentSidePanelOpenAtomFamily, agentSessionPathMapAtom, getPreviewSidePanelTab } from '@/atoms/agent-atoms'
import { browserFocusRequestMapAtom, browserPanelOpenMapAtom, browserPanelMinimizedMapAtom, browserStateMapAtom } from '@/atoms/browser-atoms'
import { getPreviewFileAccess } from './preview-open-path'

/** Jotai store 类型（从 useStore 推导，避免直接 import 内部 Store 类型） */
type JotaiStore = ReturnType<typeof useStore>

/** 兼容旧调用方；右侧工作区方案下不再使用 mode。 */
export interface OpenPreviewOptions {
  mode?: 'tab' | 'split'
}

/** Agent 与手动成果预览共用主进程的 HTTP 页面及标签身份。 */
export async function openBrowserPreviewInStore(store: JotaiStore, input: BrowserPreviewOpenInput): Promise<void> {
  try {
    const state = await window.electronAPI.openAgentBrowserPreview(input)
    store.set(browserStateMapAtom, previous => new Map(previous).set(input.sessionId, state))
    store.set(browserPanelOpenMapAtom, previous => new Map(previous).set(input.sessionId, true))
    store.set(browserPanelMinimizedMapAtom, previous => { const next = new Map(previous); next.delete(input.sessionId); return next })
    store.set(browserFocusRequestMapAtom, previous => new Map(previous).set(input.sessionId, state.activeTabId))
    store.set(agentSidePanelOpenAtomFamily(input.sessionId), true)
  } catch (error) {
    console.error('[网页预览] 打开失败:', error)
    toast.error(error instanceof Error ? error.message : '无法打开网页预览')
  }
}

/**
 * 在指定会话的右侧工作区中打开并聚焦文件预览。
 *
 * 供 React Hook 和 IPC 事件处理器共同复用，保证计划审批等外部事件不会绕过预览 Tab 的状态约定。
 */
export function openPreviewInStore(store: JotaiStore, sessionId: string, file: PreviewFile): void {
  if (file.previewOnly && /\.html?$/i.test(file.filePath)) {
    const sessionPath = store.get(agentSessionPathMapAtom).get(sessionId) ?? ''
    void openBrowserPreviewInStore(store, { sessionId, path: file.filePath, access: getPreviewFileAccess(sessionId, file, sessionPath) })
    return
  }
  const previewId = getPreviewFileId(file)
  store.set(previewFilesMapAtom, (prev) => {
    const next = new Map(prev)
    const files = next.get(sessionId) ?? []
    // 同一预览身份再次打开时保留 Tab 顺序，但采用最新权限、根目录与解析上下文。
    // 否则先以只读/Skill 上下文打开后会永久复用过期元数据。
    const existingIndex = files.findIndex((item) => getPreviewFileId(item) === previewId)
    next.set(sessionId, existingIndex === -1
      ? [...files, file]
      : files.map((item, index) => index === existingIndex ? file : item))
    return next
  })
  store.set(previewFileMapAtom, (prev) => {
    const next = new Map(prev)
    next.set(sessionId, file)
    return next
  })
  store.set(previewPanelOpenMapAtom, (prev) => {
    const next = new Map(prev)
    next.set(sessionId, true)
    return next
  })
  // 所有入口都复用同一右侧工作区，并以会话为粒度隔离预览状态。
  store.set(agentSidePanelOpenAtomFamily(sessionId), true)
  store.set(agentDiffPanelTabAtom, (prev) => {
    const next = new Map(prev)
    next.set(sessionId, getPreviewSidePanelTab(previewId))
    return next
  })
}

export function useOpenPreview() {
  const store = useStore()

  return React.useCallback(
    (sessionId: string, file: PreviewFile, _options?: OpenPreviewOptions) => {
      openPreviewInStore(store, sessionId, file)
    },
    [store],
  )
}

/**
 * tearOffPreviewToSplit — 兼容旧 preview Tab：将其迁入右侧工作区预览。
 *
 * 保留此导出供旧的拖拽和预览 Tab 操作调用；新预览不会再创建主内容区 Tab。
 */
export function tearOffPreviewToSplit(store: JotaiStore, tabId: string): void {
  const tabs = store.get(tabsAtom)
  const tab = tabs.find((t) => t.id === tabId)
  if (!tab || !isPreviewTab(tab)) return

  const sessionId = tab.sessionId

  const agentTab = tabs.find((t) => t.type === 'agent' && t.sessionId === sessionId)
  if (!agentTab) return

  // 关闭旧 preview Tab，并激活对应 Agent 会话，让右侧工作区可见
  const closed = closeTab(store.get(tabsAtom), store.get(activeTabIdAtom), tabId)
  store.set(tabsAtom, closed.tabs)
  store.set(activeTabIdAtom, agentTab.id)

  // 标记会话视图为 session，避免切走再切回时重建 preview Tab
  store.set(sessionViewStateMapAtom, (prev) => {
    const m = new Map(prev)
    m.set(sessionId, { previewTabOpen: false, lastView: 'session' })
    return m
  })

  store.set(previewPanelOpenMapAtom, (prev) => {
    const next = new Map(prev)
    next.set(sessionId, true)
    return next
  })
  store.set(agentSidePanelOpenAtomFamily(sessionId), true)
  store.set(agentDiffPanelTabAtom, (prev) => {
    const next = new Map(prev)
    next.set(sessionId, 'preview')
    return next
  })
}
