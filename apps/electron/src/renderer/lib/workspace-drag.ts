import { clearSessionReferenceDragState, setSessionReferenceDragData } from './session-reference-drag'
import { suspendWorkspaceSurfaces } from './workspace-surfaces'
import type { WorkspaceContent, WorkspaceDrop } from './workspace-layout'

const MIME = 'application/x-mirage-workspace-content'
let dragged: WorkspaceContent | null = null
let release: (() => void) | null = null

export function endWorkspaceDrag(): void {
  dragged = null
  clearSessionReferenceDragState()
  release?.()
  release = null
  window.removeEventListener('dragend', endWorkspaceDrag)
  window.removeEventListener('drop', endWorkspaceDrag)
}

export function beginWorkspaceDrag(transfer: DataTransfer, item: WorkspaceContent, title: string): void {
  endWorkspaceDrag()
  if (item.type === 'agent') setSessionReferenceDragData(transfer, { sessionId: item.sessionId, title })
  transfer.setData(MIME, item.type)
  transfer.effectAllowed = 'copyMove'
  dragged = item
  release = suspendWorkspaceSurfaces()
  window.addEventListener('dragend', endWorkspaceDrag)
  window.addEventListener('drop', endWorkspaceDrag)
}

/** 仅接受应用内部正在拖动的内容，不把外部文本或文件反序列化为会话。 */
export function workspaceDragItem(transfer: DataTransfer): WorkspaceContent | null {
  return Array.from(transfer.types).includes(MIME) ? dragged : null
}

export interface WorkspaceDragRequest {
  action: 'preview' | 'drop' | 'cancel' | 'open'
  item?: WorkspaceContent
  clientX?: number
  clientY?: number
  /** 移走一个右栏标签后，另一半仍有内容时保留右栏。 */
  keepRightPanel?: boolean
  where?: WorkspaceDrop
  accepted?: boolean
}

export const WORKSPACE_REQUEST = 'mirage:workspace-request'

export function requestWorkspaceAction(request: WorkspaceDragRequest): boolean {
  window.dispatchEvent(new CustomEvent(WORKSPACE_REQUEST, { detail: request }))
  return !!request.accepted
}
