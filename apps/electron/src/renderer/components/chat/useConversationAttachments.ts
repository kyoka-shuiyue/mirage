import * as React from 'react'
import { atom, useAtom, useStore } from 'jotai'
import type { PendingAttachment } from '@/atoms/chat-atoms'
import { currentWorkspaceAtom } from '@/atoms/workspace-layout'
import { currentItem, workspacePaneFor } from '@/lib/workspace-layout'

const emptyAttachments: PendingAttachment[] = []
const drafts = atom(new Map<string, PendingAttachment[]>())

export function releaseAttachments(attachments: PendingAttachment[]): void {
  for (const item of attachments) {
    if (item.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(item.previewUrl)
    globalThis.window?.__pendingAttachmentData?.delete(item.id)
  }
}

export function conversationAttachments(id: string) {
  return atom(
    get => get(drafts).get(id) ?? emptyAttachments,
    (get, set, update: React.SetStateAction<PendingAttachment[]>) => {
      const all = get(drafts)
      const previous = all.get(id) ?? emptyAttachments
      const next = typeof update === 'function' ? update(previous) : update
      if (previous === next || (!next.length && !all.has(id))) return
      const result = new Map(all)
      if (next.length) result.set(id, next)
      else result.delete(id)
      set(drafts, result)
    },
  )
}

/** 合并为同栏标签会卸载非当前 Chat。保留其附件至重新显示或关闭，后者回收预览与临时数据。 */
export function watchHiddenAttachments(store: ReturnType<typeof useStore>, id: string): void {
  const files = conversationAttachments(id)
  if (!store.get(files).length) return
  const check = (): boolean => {
    const layout = store.get(currentWorkspaceAtom)
    const pane = layout && workspacePaneFor(layout, { type: 'chat', sessionId: id })
    if (pane) {
      const visible = currentItem(pane)
      return visible?.type === 'chat' && visible.sessionId === id
    }
    releaseAttachments(store.get(files))
    store.set(files, [])
    return true
  }
  if (check()) return
  const unsubscribe = store.sub(currentWorkspaceAtom, () => {
    if (check()) unsubscribe()
  })
}

export function useConversationAttachments(id: string) {
  const store = useStore()
  const files = React.useMemo(() => conversationAttachments(id), [id])
  React.useEffect(() => () => watchHiddenAttachments(store, id), [id, store])
  return useAtom(files)
}
