import * as React from 'react'
import { ArrowUpRight, Check, ChevronDown, ChevronUp, Columns2, Crosshair, ImagePlus, LoaderCircle, MousePointer2, Pencil, Scan, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { reviewBatch, type ReviewNote } from './browser-review-state'
import { ReviewPhoto } from './ReviewPhoto'
import type { BrowserReviewController } from './useBrowserElementFeedback'

export function BrowserElementPickButton({ picking, disabled, onClick }: {
  picking: boolean
  disabled: boolean
  onClick: () => void
}): React.ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          type="button"
          aria-label="点选网页元素"
          aria-pressed={picking}
          disabled={disabled}
          className={cn('h-7 shrink-0 gap-1.5 rounded-lg bg-muted/55 px-2 text-[11px] text-foreground hover:bg-muted', picking && 'bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary')}
          onClick={onClick}
        >
          <MousePointer2 className="size-3.5 shrink-0" aria-hidden="true" />
          <span>点选<span className="browser-pick-label-detail">元素</span></span>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{picking ? '取消点选（Esc）' : '点选网页元素'}</TooltipContent>
    </Tooltip>
  )
}

const stateLabels = { draft: '待加入', pending: '待验收', revise: '未通过', done: '已完成' }
const small = 'h-7 shrink-0 gap-1 rounded-md px-1.5 text-xs [&_svg]:size-3.5'

function noteTitle({ location }: ReviewNote): string {
  if (location.kind === 'element') return location.element.label || location.element.selector
  const { x, y, width, height } = location.anchor.rect
  return `区域 ${width} × ${height} · (${x}, ${y})`
}

function NoteItem({ note, review }: { note: ReviewNote; review: BrowserReviewController }): React.ReactElement {
  const selected = review.book.selected === note.number
  const ref = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => {
    if (!selected || !ref.current) return
    const list = ref.current.parentElement
    if (list) list.scrollLeft = ref.current.offsetLeft - (list.clientWidth - ref.current.clientWidth) / 2
  }, [selected])
  return (
    <Button ref={ref} type="button" variant="ghost" size="sm"
      aria-pressed={selected} onClick={() => review.select(note.number)}
      className={cn('review-note-tab flex shrink-0 justify-start gap-1.5 rounded-lg px-1.5 font-normal', selected && 'bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary')}
    >
      {note.reference && <img src={note.reference.crop} alt="" draggable={false} className="h-7 w-10 shrink-0 rounded object-cover" />}
      <span className="flex min-w-0 flex-col gap-0.5 text-left text-[11px] leading-[14px]">
        <span className="truncate">{note.amendment || note.text || noteTitle(note)}</span>
        <span className={cn('tabular-nums text-muted-foreground', note.status === 'done' && 'text-emerald-700 dark:text-emerald-400', note.status === 'revise' && 'text-amber-700 dark:text-amber-400')}>
          #{note.number} · {stateLabels[note.status]}
        </span>
      </span>
    </Button>
  )
}

function Recipient({ review }: { review: BrowserReviewController }): React.ReactElement {
  const { book, target, recipients, chooseRecipient } = review
  const only = recipients[0]
  if (recipients.length === 0) return <span role="alert" className="text-destructive">没有可用会话</span>
  if (recipients.length === 1 && only) {
    return target
      ? <span className="min-w-0 max-w-full flex-1 truncate text-muted-foreground" title={target.title}>草稿 · {target.title || '未命名会话'}</span>
      : <Button type="button" variant="outline" className={cn(small, 'min-w-0 max-w-full')} onClick={() => chooseRecipient(only.id)}>
          <span className="truncate">改为「{only.title || '未命名会话'}」</span>
        </Button>
  }
  // 原生下拉可跨 WebContentsView 显示。网页变更焦点不会自动切换接收者。
  return (
    <select aria-label="接收批注的 Agent" value={target?.id ?? ''} onChange={event => chooseRecipient(event.target.value)}
      className="h-7 min-w-0 max-w-full flex-1 basis-24 truncate rounded-md border border-border bg-background px-1 text-xs text-foreground focus-visible:outline-ring"
    >
      {!target && <option disabled value="">重新选择会话</option>}
      {recipients.map(item => (
        <option key={item.id} value={item.id}>
          {item.id === book.sessionId && '所属会话 · '}{item.title || '未命名会话'}
          {recipients.some(other => item.id !== other.id && item.title === other.title) && ` · ${item.id.slice(0, 6)}`}
        </option>
      ))}
    </select>
  )
}

function FeedbackEditor({ review, note }: { review: BrowserReviewController; note: ReviewNote }): React.ReactElement {
  const { book, edit, target, addBatch } = review
  const { number, status, location } = note
  const draft = status === 'draft'
  const revising = status === 'revise'
  const anchor = location.kind === 'region' ? location.anchor : location.element.anchor
  const page = location.kind === 'region' ? location.page : location.element.page
  const unsent = reviewBatch(book, 'draft').length
  const revisions = reviewBatch(book, 'revise').length
  const blank = book.notes.some(item => item.status === 'draft' && !item.text.trim())
  const canAdd = !!target && unsent > 0 && !blank
  const canRevise = !!target && revisions > 0
  return (
    <div
      role="group" aria-label="网页元素反馈" className="flex min-w-0 flex-col gap-1.5 px-2 pb-2 text-xs"
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return
        if (event.key === 'Escape') {
          event.stopPropagation()
          event.preventDefault()
          review.expand(false)
        } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault()
          if (draft && canAdd) addBatch('draft')
          if (revising && canRevise) addBatch('revise')
        }
      }}
    >
      {book.notes.length > 1 && (
        <div role="group" aria-label="批注列表" className="review-note-tabs relative flex gap-1 overflow-x-auto overscroll-contain py-0.5">
          {book.notes.map(item => <NoteItem key={item.number} note={item} review={review} />)}
        </div>
      )}
      <div className={cn('review-note-card', note.reference && 'with-photo')}>
        {note.reference && <ReviewPhoto key={number} image={note.reference} number={number} />}
        <div className="review-suggestion">
          <div className="flex min-w-0 items-center gap-0.5">
            <span className="shrink-0 pl-0.5 font-medium text-primary">#{number}</span>
            <span className="min-w-0 flex-1 truncate px-1 font-medium" title={`${noteTitle(note)} · ${page}`}>{note.reference ? '修改建议' : noteTitle(note)}</span>
            {!draft && <Button type="button" variant="ghost" size="icon-sm" aria-label={`编辑批注 ${number}`} onClick={() => edit(number, { status: 'draft' })}><Pencil /></Button>}
            <Button type="button" variant="ghost" className={small} disabled={!anchor || !!review.operation} aria-label={`定位批注 ${number}`} onClick={() => void review.run('reveal', location)}><Crosshair />定位</Button>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`删除批注 ${number}`} className="text-muted-foreground hover:text-destructive" onClick={() => review.remove(number)}><Trash2 /></Button>
          </div>
          {note.reference === null && <span className="text-[11px] text-muted-foreground">选区图已从内存释放，仍可定位。</span>}
          {!draft && (
            <div className="max-h-[72px] overflow-y-auto whitespace-pre-wrap break-words px-0.5 leading-5 [overflow-wrap:anywhere]">
              {note.text}
              {!revising && note.amendment && <div className="text-muted-foreground">补充意见 · {note.amendment}</div>}
            </div>
          )}
          {(draft || revising) && (
            <Textarea
              key={`${number}-${status}`} autoFocus aria-label={draft ? '反馈内容' : '补充意见'}
              placeholder={draft ? (note.reference ? '这里想怎么改？' : '告诉 Agent 你想怎么改') : '还有哪里需要调整？'}
              value={draft ? note.text : note.amendment} rows={2} maxLength={2000}
              className="min-h-11 min-w-0 resize-none bg-background px-2.5 py-1.5 !text-xs leading-4 focus-visible:ring-2"
              onChange={event => edit(number, draft ? { text: event.target.value } : { amendment: event.target.value })}
            />
          )}
          {draft && note.amendment && (
            <div className="max-h-14 overflow-y-auto whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
              补充意见 · {note.amendment}
            </div>
          )}
        </div>
      </div>
      {!draft && (
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          <span className={cn('mr-auto text-muted-foreground', status === 'done' && 'text-emerald-700 dark:text-emerald-400')}>{stateLabels[status]}</span>
          <Button type="button" variant="outline" className={small} onClick={() => edit(number, { status: status === 'done' ? 'pending' : 'done' })}>
            <Check />{status === 'done' ? '撤销完成' : '标为完成'}
          </Button>
          <Button type="button" variant="ghost" className={small} onClick={() => edit(number, { status: revising ? 'pending' : 'revise' })}>
            {revising ? '改回待验收' : '补意见'}
          </Button>
        </div>
      )}
      {(book.notes.some(item => item.status === 'draft') || revisions > 0) && (
        <>
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            <Recipient review={review} />
            {book.notes.some(item => item.status === 'draft') && (
              <Button type="button" size="sm" className={cn(small, 'px-2')} disabled={!canAdd} onClick={() => addBatch('draft')}>
                加入草稿{unsent > 1 && ` · ${unsent}`}<ArrowUpRight />
              </Button>
            )}
            {revisions > 0 && (
              <Button type="button" size="sm" className={cn(small, 'px-2')} disabled={!canRevise} onClick={() => addBatch('revise')}>
                继续修改 · {revisions}<ArrowUpRight />
              </Button>
            )}
          </div>
          {note.reference && !review.crossProject && <span className="review-local-hint">截图仅本机可见，草稿只发送位置和建议。</span>}
          {blank && book.notes.length > 1 && <span className="text-[11px] text-muted-foreground">请先补全或删除空白批注。</span>}
          {!target && <span role="alert" className="text-[11px] text-destructive">原目标不可用，请重新指定接收会话。</span>}
          {review.crossProject && <span className="text-[11px] text-muted-foreground">跨项目仅带批注文字与区域尺寸，省略网页名称、链接和元素内容。</span>}
        </>
      )}
    </div>
  )
}

export function BrowserElementFeedbackBar({ review, disabled }: { review: BrowserReviewController; disabled: boolean }): React.ReactElement | null {
  const { book, frame, notice, operation, picking, hasOriginal, cancel, run } = review
  if (frame?.mode === 'region') return null
  const selected = book.notes.find(item => item.number === book.selected)
  const busy = disabled || !!operation
  const reviewing = frame?.mode === 'compare'
  const completed = book.notes.filter(note => note.status === 'done').length
  if (reviewing && !selected && !notice) return null
  return (
    <section aria-label="网页批注" className="browser-review-strip max-h-[48%] min-w-0 shrink-0 overflow-y-auto overflow-x-hidden overscroll-contain border-t border-border/70 bg-content-area text-xs">
      {operation || picking ? (
        <div role="status" className="flex min-h-[34px] items-center gap-2 px-2 text-muted-foreground">
          {operation ? <LoaderCircle className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" /> : <Crosshair className="size-3.5 shrink-0" />}
          <span className="min-w-0 flex-1">{operation ? operation === 'reveal' ? '正在定位…' : '正在获取视图…' : '点选网页上的元素，按 Esc 退出'}</span>
          <Button variant="ghost" type="button" size="icon-sm" aria-label="取消网页操作" onClick={cancel}><X /></Button>
        </div>
      ) : (
        <div className="flex min-h-[34px] min-w-0 flex-wrap items-center gap-0.5 px-1.5 py-0.5 text-muted-foreground">
          {!reviewing && (
            <>
              <Button variant="ghost" type="button" disabled={busy} className={small} aria-label="框选网页区域" onClick={() => void run('region')}>
                <Scan />框选
              </Button>
              <Button variant="ghost" type="button" disabled={busy} className={small} aria-label={hasOriginal ? '更新当前页原版' : '留存原版'} title="原版仅保存在本机内存中" onClick={() => void run('original')}>
                <ImagePlus /><span className="browser-review-save-label">{hasOriginal ? '更新原版' : '留存原版'}</span>
              </Button>
              <Button variant="ghost" type="button" disabled={busy || !hasOriginal} className={small} aria-label="前后对照" onClick={() => void run('compare')}>
                <Columns2 />对照
              </Button>
            </>
          )}
          {selected && (
            <Button variant="ghost" type="button" className={cn(small, 'ml-auto text-primary')} aria-expanded={book.expanded} aria-label="批注清单" onClick={() => review.expand(!book.expanded)}>
              {!book.expanded && selected.reference && <img className="h-5 w-7 rounded object-cover" draggable={false} src={selected.reference.crop} alt="" />}
              批注 {completed > 0 ? `${completed}/` : ''}{book.notes.length}{book.expanded ? <ChevronDown /> : <ChevronUp />}
            </Button>
          )}
        </div>
      )}
      {notice && !operation && !picking && (
        <div role={notice.error ? 'alert' : 'status'} className={cn('flex items-center gap-1 px-2 pb-1 text-xs text-muted-foreground', notice.error && 'text-destructive')}>
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{notice.text}</span>
          <Button type="button" size="icon-sm" variant="ghost" aria-label="关闭批注提示" onClick={review.dismissNotice}><X /></Button>
        </div>
      )}
      {book.expanded && selected && <FeedbackEditor review={review} note={selected} />}
    </section>
  )
}
