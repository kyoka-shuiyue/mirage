/** 编辑器可能在分屏重排时重新挂载。旧实例卸载时只注销自己。 */
const pendingDraftSync = new Map<string, () => void>()

export function registerPendingDraftSync(sessionId: string, flush: () => void): () => void {
  pendingDraftSync.set(sessionId, flush)
  return () => {
    if (pendingDraftSync.get(sessionId) === flush) pendingDraftSync.delete(sessionId)
  }
}

/** 追加批注或撤回消息前，仅提交目标会话尚未同步的编辑。已提交的外部草稿保持不变。 */
export function flushPendingDraftSync(sessionId: string): void {
  pendingDraftSync.get(sessionId)?.()
}
