/** 只接收 Mirage 明确标记的短阶段，不透传 stdout、图片或工具原始内容。 */
export interface MirageToolProgress {
  label?: string
  elapsedSeconds?: number
}

export function readMirageToolProgress(partial: unknown): MirageToolProgress | undefined {
  if (!partial || typeof partial !== 'object') return undefined
  const details = (partial as Record<string, unknown>).details
  if (!details || typeof details !== 'object') return undefined
  const progress = (details as Record<string, unknown>).mirageProgress
  if (!progress || typeof progress !== 'object') return undefined
  const record = progress as Record<string, unknown>
  const label = typeof record.label === 'string'
    ? record.label.replace(/[\r\n\t\u0000-\u001f]/g, ' ').trim().slice(0, 160)
    : undefined
  const elapsedSeconds = typeof record.elapsedSeconds === 'number' && Number.isFinite(record.elapsedSeconds)
    ? Math.max(0, record.elapsedSeconds)
    : undefined
  return label || elapsedSeconds != null ? { label: label || undefined, elapsedSeconds } : undefined
}

export function toolProgressResult(progress: MirageToolProgress) {
  return { content: [], details: { mirageProgress: progress } }
}
