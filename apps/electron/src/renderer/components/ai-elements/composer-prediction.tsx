import type { Editor } from '@tiptap/core'
import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import * as React from 'react'
import { FileText, MessageSquareText, ScanEye, Table2 } from 'lucide-react'
import type { TabSuggestionEvidence } from '@proma/shared'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export interface ComposerPrediction {
  text: string
  evidence?: TabSuggestionEvidence
  allowUnfocused: boolean
  take: () => boolean
  dismiss: () => boolean
}

/** 空代码块、空列表、硬换行、空格、引用节点都保留原有编辑语义。 */
export function isBlankComposer(state: EditorState): boolean {
  const { doc, storedMarks } = state
  return doc.childCount === 1 && doc.firstChild?.type.name === 'paragraph'
    && doc.firstChild.content.size === 0 && !storedMarks?.length
}

/** 空段落切换斜体等操作只改 storedMarks，不会触发 TipTap 的 update。 */
export function watchPrediction(
  editor: Editor,
  prediction: ComposerPrediction,
  ref: React.MutableRefObject<ComposerPrediction | undefined>,
): () => void {
  function check(): void {
    if (!isBlankComposer(editor.state)) hint.dismiss()
  }
  function stop(): void {
    editor.off('transaction', check)
    if (ref.current === hint) ref.current = undefined
  }
  function consume(action: 'take' | 'dismiss'): boolean {
    if (ref.current !== hint) return false
    // 接纳会同步派发插入文本的事务，先停止监听，避免同一建议又被忽略。
    stop()
    return prediction[action]()
  }
  const hint: ComposerPrediction = {
    ...prediction,
    take: () => consume('take'),
    dismiss: () => consume('dismiss'),
  }
  ref.current = hint
  editor.on('transaction', check)
  return stop
}

type PredictionAction = 'accept' | 'dismiss'

/** 只在实际接受或拒绝时消费按键，其他 Tab 继续导航、补全或缩进。 */
export function handlePredictionKey(
  event: KeyboardEvent,
  act: (action: PredictionAction) => boolean,
): boolean {
  if ((event.key !== 'Tab' && event.key !== 'Escape') || event.defaultPrevented || event.repeat
    || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey
    || event.isComposing || event.keyCode === 229) return false
  if (!act(event.key === 'Tab' ? 'accept' : 'dismiss')) return false
  event.preventDefault()
  event.stopPropagation()
  return true
}

export function applyPrediction(
  view: Pick<EditorView, 'state' | 'dom' | 'editable' | 'composing' | 'dispatch' | 'focus'>,
  prediction: ComposerPrediction,
  action: PredictionAction,
): boolean {
  if (!view.editable || view.composing || !view.dom.isConnected || !isBlankComposer(view.state)
    || view.dom.querySelector('[data-decoration-id]')) return false
  if (action === 'dismiss') return prediction.dismiss()
  if (!prediction.take()) return false
  // 直接插入文本节点，不把预测中的 HTML、Markdown 或引用语法解析成富文本。
  view.dispatch(view.state.tr.insertText(prediction.text).scrollIntoView())
  view.focus()
  return true
}

const origins: Record<TabSuggestionEvidence['source'], string> = {
  local: '本地检查', summary: '模型复核 · 摘要', excerpt: '模型复核 · 节选', frames: '模型复核 · 画面',
}

const evidenceKinds: Record<TabSuggestionEvidence['kind'], string> = {
  conversation: '本轮对话', file: '本轮改动', read: '文件回读', test: '测试回执', view: '实物预览',
  duplicate: '重复内容', columns: '列数核对', net: '净额复算', json: 'JSON 解析', conflict: '合并标记', checklist: '任务清单',
}

export function describePrediction(evidence: TabSuggestionEvidence): { origin: string; subject: string; detail: string } {
  if (evidence.batch) {
    const { items, total } = evidence.batch
    return {
      origin: origins[evidence.source],
      subject: evidenceKinds[evidence.kind] + ' · ' + total + ' 份文件',
      detail: items.map(item => item.file + (item.line ? ' · 第 ' + item.line + ' 行' : '')).join('\n'),
    }
  }
  const { file, kind, line, relatedLine, count, mismatches } = evidence
  const position = line ? (relatedLine ? '第 ' + line + '、' + relatedLine + ' 行' : '第 ' + line + ' 行') : ''
  const location = [file, position].filter(Boolean).join(' · ')
  const tested = count ? (kind === 'view' ? count + ' 个画面' : '已核对 ' + count + ' 条') : ''
  const mismatch = mismatches ? mismatches + ' 条不符' : ''
  return {
    origin: origins[evidence.source],
    subject: location || evidenceKinds[kind],
    detail: [location && evidenceKinds[kind], tested, mismatch].filter(Boolean).join(' · '),
  }
}

/** 仅灰字可点，折行后的空白留给编辑器。仅有建议时，沿用原生全文提示。 */
export function ComposerPredictionHint({ text, evidence, editor, onAccept, onEscapeKeyDown }: {
  text: string
  evidence?: TabSuggestionEvidence
  editor?: Editor
  onAccept: () => void
  onEscapeKeyDown?: (event: KeyboardEvent) => void
}): React.ReactElement {
  const [open, setOpen] = React.useState(false)
  const [clipped, setClipped] = React.useState(false)
  const preview = React.useRef<HTMLSpanElement>(null)
  const info = evidence && describePrediction(evidence)
  // 只有被截断的建议才需要重排全文。分屏拖动时以当前灰字的真实尺寸为准。
  React.useLayoutEffect(() => {
    const node = preview.current
    if (!open || !node) return
    const measure = (): void => setClipped(node.scrollHeight > node.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [open, text])

  React.useEffect(() => {
    setOpen(false)
    if (!evidence || !editor || editor.isDestroyed) return
    const view = editor.view
    const target = view.dom
    const toggle = (event: KeyboardEvent): void => {
      if (event.key !== 'F2' || event.defaultPrevented || event.repeat || event.altKey || event.shiftKey
        || event.metaKey || event.ctrlKey || event.isComposing || event.keyCode === 229 || view.composing
        || !view.editable || !isBlankComposer(view.state) || target.querySelector('[data-decoration-id]')) return
      event.preventDefault()
      event.stopPropagation()
      setOpen(value => !value)
    }
    const close = (): void => setOpen(false)
    target.addEventListener('keydown', toggle)
    target.addEventListener('blur', close)
    return () => {
      target.removeEventListener('keydown', toggle)
      target.removeEventListener('blur', close)
    }
  }, [editor, evidence, text])
  const hint = (
    <button
      type="button"
      tabIndex={-1}
      data-composer-prediction=""
      aria-label={`按 Tab 填入草稿，按 Esc 忽略。${info ? '按 F2 查看依据。' + info.subject + '。' : ''}建议：${text}`}
      aria-keyshortcuts={info ? 'Tab Escape F2' : 'Tab Escape'}
      title={info ? undefined : text}
      className="pointer-events-none relative col-start-1 row-start-1 min-w-0 select-none self-start justify-self-start text-left text-[15px] leading-[1.6] text-muted-foreground/90 hover:text-muted-foreground"
      onMouseDown={event => event.preventDefault()}
      onClick={onAccept}
    >
      <span ref={preview} className="line-clamp-2 [overflow-wrap:anywhere]">
        <span className="pointer-events-auto cursor-pointer py-1">{text}</span>
      </span>
    </button>
  )
  if (!info) return hint
  const Icon = evidence?.kind === 'view' ? ScanEye : evidence?.kind === 'net' || evidence?.kind === 'columns'
    ? Table2 : evidence?.file || evidence?.batch ? FileText : MessageSquareText
  return (
    <Tooltip open={open} onOpenChange={setOpen} delayDuration={360}>
      <TooltipTrigger asChild>{hint}</TooltipTrigger>
      <TooltipContent
        data-composer-evidence=""
        side="top"
        align="start"
        sideOffset={24}
        collisionPadding={16}
        onEscapeKeyDown={onEscapeKeyDown}
        aria-label={[info.subject, info.detail, info.origin, text].filter(Boolean).join('。')}
        className="pointer-events-none w-max max-w-[min(23rem,calc(100vw-2rem))] rounded-xl border border-border/80 bg-popover px-3.5 py-2.5 text-popover-foreground shadow-lg shadow-black/10 duration-150 ease-out zoom-in-100 data-[state=closed]:zoom-out-100 data-[side=top]:slide-in-from-bottom-0.5 motion-reduce:!animate-none"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Icon className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{info.subject}</span>
          <span className="ml-3 shrink-0 text-[11px] text-popover-foreground/70">{info.origin}</span>
        </div>
        {info.detail && <div className="mt-1 whitespace-pre-line pl-[22px] text-[11px] leading-relaxed text-popover-foreground/75 [overflow-wrap:anywhere]">{info.detail}</div>}
        {clipped && <p data-evidence-text="" className="mt-2 border-t border-border/60 pt-2 text-[13px] leading-[1.65] [overflow-wrap:anywhere]">{text}</p>}
      </TooltipContent>
    </Tooltip>
  )
}
