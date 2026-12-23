/**
 * QuickTaskApp — 快速任务窗口根组件
 *
 * 当 URL 含 ?window=quick-task 时渲染此组件（替代主 App）。
 * 轻量级独立窗口：多行输入 + 附件粘贴 + 模式切换 + 默认模型展示。
 */

import React, { useState, useRef, useEffect, useCallback } from 'react'
import { fileToBase64, formatFileNames } from '@/lib/file-utils'
import { MAX_ATTACHMENT_SIZE } from '@proma/shared'
import { toast } from 'sonner'
import { detectIsMac } from '@/lib/platform'
import { isSubmitKey } from '@/lib/submit-key'

/** 任务模式 */
type TaskMode = 'chat' | 'agent'

/** 待上传附件（仅在快速任务窗口内使用） */
interface QuickAttachment {
  id: string
  filename: string
  mediaType: string
  base64?: string
  sourcePath?: string
  size: number
  previewUrl?: string
}

/** 模型展示信息 */
interface ModelInfo {
  mode: TaskMode
  channelId: string
  channelName: string
  modelId: string
}

export function QuickTaskApp(): React.ReactElement {
  const [mode, setMode] = useState<TaskMode>('agent')
  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<QuickAttachment[]>([])
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [sendWithCmdEnter, setSendWithCmdEnter] = useState<boolean>()
  const modifier = detectIsMac() ? '⌘' : 'Ctrl+'
  const submitKey = sendWithCmdEnter ? modifier + 'Enter' : 'Enter'
  const [loadedModel, setModelInfo] = useState<ModelInfo | null>(null)
  const modelInfo = loadedModel?.mode === mode ? loadedModel : null
  const canSend = mode === 'chat' && modelInfo !== null
  const submitLabel = canSend ? '发送' : '打开草稿'
  const [isDragOver, setIsDragOver] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // 设置透明背景
  useEffect(() => {
    document.body.style.background = 'transparent'
    document.documentElement.style.background = 'transparent'
  }, [])

  // 窗口常驻。每次显示或切换模式取最新设置，失焦隐藏时保留未提交的文字和附件。
  useEffect(() => {
    let revision = 0
    const refresh = (): void => {
      const id = ++revision
      requestAnimationFrame(() => textareaRef.current?.focus())
      setSendWithCmdEnter(undefined)
      setModelInfo(null)
      void window.electronAPI.getSettings().then(async settings => {
        if (id !== revision) return
        setSendWithCmdEnter(settings.sendWithCmdEnter ?? false)
        const selected = mode === 'agent'
          ? { channelId: settings.agentChannelId, modelId: settings.agentModelId }
          : JSON.parse(localStorage.getItem('proma-selected-model') || 'null') as { channelId: string; modelId: string } | null
        if (!selected?.channelId || !selected.modelId) return
        const channels = await window.electronAPI.listChannels()
        const channel = channels.find(item => item.id === selected.channelId && item.enabled)
        if (id === revision && channel?.models.some(model => model.id === selected.modelId && model.enabled)) {
          setModelInfo({ mode, channelId: channel.id, channelName: channel.name, modelId: selected.modelId })
        }
      }).catch(() => {
        if (id === revision) setModelInfo(null)
      })
    }
    refresh()
    const cleanup = window.electronAPI.onQuickTaskFocus(refresh)
    return () => {
      revision++
      cleanup()
    }
  }, [mode])

  // 自动调整 textarea 高度
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [text])

  // 全局键盘事件
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return
      if (e.key === 'Escape') {
        e.preventDefault()
        window.electronAPI.hideQuickTask()
        return
      }

      const mod = detectIsMac() ? e.metaKey : e.ctrlKey

      if (mod && e.key === '1') {
        e.preventDefault()
        setMode('chat')
        return
      }
      if (mod && e.key === '2') {
        e.preventDefault()
        setMode('agent')
        return
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // 添加文件为附件
  const addFiles = useCallback(async (files: File[]) => {
    const newAttachments: QuickAttachment[] = []
    const pathBackedFiles: string[] = []
    const rejectedLargeFiles: string[] = []

    for (const file of files) {
      try {
        if (file.size > MAX_ATTACHMENT_SIZE) {
          const sourcePath = mode === 'agent' ? window.electronAPI.getPathForFile(file) : ''
          if (!sourcePath) {
            rejectedLargeFiles.push(file.name)
            continue
          }

          const previewUrl = file.type.startsWith('image/')
            ? URL.createObjectURL(file)
            : undefined
          newAttachments.push({
            id: crypto.randomUUID(),
            filename: file.name,
            mediaType: file.type || 'application/octet-stream',
            sourcePath,
            size: file.size,
            previewUrl,
          })
          pathBackedFiles.push(file.name)
          continue
        }

        const base64 = await fileToBase64(file)
        const previewUrl = file.type.startsWith('image/')
          ? URL.createObjectURL(file)
          : undefined
        newAttachments.push({
          id: crypto.randomUUID(),
          filename: file.name,
          mediaType: file.type || 'application/octet-stream',
          base64,
          size: file.size,
          previewUrl,
        })
      } catch (err) {
        console.error('[快速任务] 读取文件失败:', err)
      }
    }
    if (pathBackedFiles.length > 0) {
      toast.success(`已将大文件作为附加文件引用：${formatFileNames(pathBackedFiles)}`)
    }
    if (rejectedLargeFiles.length > 0) {
      toast.error(`以下文件超过 100MB，已跳过：${formatFileNames(rejectedLargeFiles)}`, {
        description: mode === 'chat' ? 'Chat 附件暂不支持大文件。' : '无法取得本地路径，不能作为附加文件引用。',
      })
    }
    if (newAttachments.length > 0) {
      setAttachments((prev) => [...prev, ...newAttachments])
    }
  }, [mode])

  // 移除附件
  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => {
      const item = prev.find((a) => a.id === id)
      if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl)
      return prev.filter((a) => a.id !== id)
    })
  }, [])

  // 粘贴事件
  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files)
    if (files.length > 0) {
      e.preventDefault()
      addFiles(files)
    }
  }, [addFiles])

  // 拖拽事件
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(false)
  }, [])

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(false)
    const files = Array.from(e.dataTransfer.files)
    if (files.length > 0) addFiles(files)
  }, [addFiles])

  // 文件选择
  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    if (files.length > 0) addFiles(files)
    e.target.value = '' // 允许重复选择同一文件
  }, [addFiles])

  // 提交任务
  const handleSubmit = useCallback(async () => {
    const trimmed = text.trim()
    if ((!trimmed && attachments.length === 0) || isSubmitting) return
    const pathOnlyAttachments = attachments.filter((att) => att.sourcePath && !att.base64)
    if (mode === 'chat' && pathOnlyAttachments.length > 0) {
      toast.error(`Chat 暂不支持大文件附加，已保留在快速任务窗口：${formatFileNames(pathOnlyAttachments.map((att) => att.filename))}`)
      return
    }

    setIsSubmitting(true)
    try {
      await window.electronAPI.submitQuickTask({
        text: trimmed,
        mode,
        sendTo: canSend ? { channelId: modelInfo.channelId, modelId: modelInfo.modelId } : undefined,
        files: attachments.map(({ filename, mediaType, base64, sourcePath, size }) => ({
          filename, mediaType, base64, sourcePath, size,
        })),
      })
      for (const file of attachments) {
        if (file.previewUrl) URL.revokeObjectURL(file.previewUrl)
      }
      setText('')
      setAttachments([])
    } catch (err) {
      console.error('[快速任务] 提交失败:', err)
      toast.error('主窗口暂时无法接收任务，内容已保留，请稍后重试')
    } finally {
      setIsSubmitting(false)
    }
  }, [text, mode, attachments, isSubmitting, canSend, modelInfo])

  // 发送快捷键与主输入框保持一致。
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (isSubmitKey(e.nativeEvent, sendWithCmdEnter)) {
      e.preventDefault()
      if (!e.repeat) void handleSubmit()
    }
  }, [handleSubmit, sendWithCmdEnter])

  const hasContent = text.trim().length > 0 || attachments.length > 0

  return (
    <div
      className="flex h-screen w-screen items-start justify-center p-3 bg-transparent"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className={`quick-task-container flex w-full flex-col rounded-2xl bg-background transition-colors ${isDragOver ? 'ring-2 ring-primary/50' : ''}`}>
        {/* 顶栏：模式切换 + 模型信息 */}
        <div className="flex items-center justify-between px-4 pt-3 pb-1">
          <div className="flex items-center gap-2">
            {/* 模式切换器 */}
            <div className="flex gap-0.5 rounded-lg bg-muted/60 p-0.5">
              <button
                type="button"
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-all ${
                  mode === 'chat'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                aria-pressed={mode === 'chat'}
                disabled={isSubmitting}
                onClick={() => setMode('chat')}
              >
                Chat
              </button>
              <button
                type="button"
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-all ${
                  mode === 'agent'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                aria-pressed={mode === 'agent'}
                disabled={isSubmitting}
                onClick={() => setMode('agent')}
              >
                Agent
              </button>
            </div>

            {/* 模型信息 */}
            {modelInfo && (
              <span className="text-[11px] text-muted-foreground/70 truncate max-w-[280px]">
                {modelInfo.channelName} / {modelInfo.modelId}
              </span>
            )}
          </div>

          {/* 快捷键提示 */}
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground/80">
            <span>{modifier}1 Chat</span>
            <span>{modifier}2 Agent</span>
            <span>Esc 关闭</span>
          </div>
        </div>

        {/* 输入区域 */}
        <div className="flex-1 px-4 py-2">
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            aria-label={mode === 'agent' ? '任务草稿' : '聊天消息'}
            placeholder={mode === 'agent' ? '描述任务，在 Agent 中确认后发送' : canSend ? '输入消息，直接发送到新对话' : '先写草稿，打开 Chat 后选择模型并手动发送'}
            className="w-full resize-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/50 leading-relaxed"
            style={{ minHeight: '60px', maxHeight: '160px' }}
            disabled={isSubmitting}
            rows={3}
          />
        </div>

        {/* 附件预览区 */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 px-4 pb-2">
            {attachments.map((att) => (
              <AttachmentChip
                key={att.id}
                filename={att.filename}
                mediaType={att.mediaType}
                previewUrl={att.previewUrl}
                onRemove={() => removeAttachment(att.id)}
              />
            ))}
          </div>
        )}

        {/* 底栏：附件按钮 + 发送 */}
        <div className="flex items-center justify-between px-4 pb-3 pt-1">
          <div className="flex items-center gap-1">
            {/* 附件按钮 */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground transition-colors"
              title="添加附件"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
              </svg>
              附件
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={handleFileSelect}
              className="hidden"
            />

            {/* 拖拽/粘贴提示 */}
            <span className="text-[10px] text-muted-foreground/80 ml-1">
              {sendWithCmdEnter === undefined ? '点击右侧按钮提交' : submitKey + ' ' + submitLabel} · 可粘贴或拖入文件
            </span>
          </div>

          {/* 发送按钮 */}
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!hasContent || isSubmitting}
            className="flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-30 disabled:cursor-not-allowed"
          >
            {isSubmitting ? (
              <span className="inline-block size-3 animate-spin rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground" />
            ) : (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12h14" />
                <path d="m12 5 7 7-7 7" />
              </svg>
            )}
            {submitLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

// ===== 附件小标签 =====

interface AttachmentChipProps {
  filename: string
  mediaType: string
  previewUrl?: string
  onRemove: () => void
}

function AttachmentChip({ filename, mediaType, previewUrl, onRemove }: AttachmentChipProps): React.ReactElement {
  const isImage = mediaType.startsWith('image/')
  const displayName = filename.length > 20 ? filename.slice(0, 17) + '...' : filename

  if (isImage && previewUrl) {
    return (
      <div className="group/chip relative size-14 shrink-0 rounded-lg overflow-hidden">
        <img src={previewUrl} alt={filename} className="size-full object-cover" />
        <button
          type="button"
          onClick={onRemove}
          className="absolute top-0.5 right-0.5 size-4 rounded-full bg-black/50 text-white flex items-center justify-center opacity-0 group-hover/chip:opacity-100 transition-opacity"
        >
          <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      </div>
    )
  }

  return (
    <div className="group/chip relative flex items-center gap-1.5 shrink-0 rounded-lg bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
      </svg>
      <span className="max-w-[120px] truncate">{displayName}</span>
      <button
        type="button"
        onClick={onRemove}
        className="ml-0.5 size-3.5 rounded-full flex items-center justify-center text-muted-foreground/50 hover:text-foreground hover:bg-muted opacity-0 group-hover/chip:opacity-100 transition-all"
      >
        <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </svg>
      </button>
    </div>
  )
}
