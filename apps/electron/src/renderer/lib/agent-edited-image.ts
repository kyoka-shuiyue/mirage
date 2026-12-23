import type { useStore } from 'jotai'
import { agentSessionPendingFilesAtom } from '@/atoms/agent-atoms'

/** 和已发送的附件一样，把编辑结果放回所属会话的输入框，原图继续保留。 */
export function addEditedImageToAgentDraft(store: ReturnType<typeof useStore>, sessionId: string, dataUrl: string): void {
  const base64 = dataUrl.split(',')[1]
  if (!base64) return
  const id = 'pending-' + crypto.randomUUID()
  const edited = {
    id,
    filename: 'edited_image_' + Date.now() + '.png',
    mediaType: 'image/png',
    size: Math.round(base64.length * 0.75),
    previewUrl: dataUrl,
  }
  window.__pendingAgentFileData ??= new Map()
  window.__pendingAgentFileData.set(id, base64)
  store.set(agentSessionPendingFilesAtom, previous => {
    const next = new Map(previous)
    next.set(sessionId, [...(previous.get(sessionId) ?? []), edited])
    return next
  })
}
