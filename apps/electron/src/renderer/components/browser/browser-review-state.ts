import { atom } from 'jotai'
import type { ReviewImage } from './browser-review-image'
import type {
  BrowserPageToolInput, BrowserPickedElement, BrowserReviewAnchor, BrowserReviewSnapshot, BrowserStateChange,
} from '@proma/shared'

export type ReviewLocation =
  | { kind: 'element'; element: BrowserPickedElement }
  | { kind: 'region'; page: string; anchor: BrowserReviewAnchor }

export interface ReviewNote {
  number: number
  location: ReviewLocation
  text: string
  amendment: string
  status: 'draft' | 'pending' | 'revise' | 'done'
  /** 仅供本地复看。undefined 表示没有截图，null 表示已释放。 */
  reference?: ReviewImage | null
  /** 保留最近加入本会话的纯文字，以便确认草稿仍是同一条批注。 */
  draftText?: string
}

export interface BrowserReviewBook extends BrowserPageToolInput {
  notes: ReviewNote[]
  nextNumber: number
  selected: number | null
  expanded: boolean
  recipientId: string
}

export function emptyReviewBook(page: BrowserPageToolInput): BrowserReviewBook {
  return { ...page, notes: [], nextNumber: 1, selected: null, expanded: false, recipientId: page.sessionId }
}

export function addReviewNote(book: BrowserReviewBook, location: ReviewLocation, reference?: ReviewImage): BrowserReviewBook {
  const number = book.nextNumber
  return {
    ...book,
    notes: [...book.notes, { number, location, text: '', amendment: '', status: 'draft', reference }],
    selected: number, expanded: true, nextNumber: number + 1,
  }
}

export function removeReviewNote(book: BrowserReviewBook, number: number): BrowserReviewBook {
  const index = book.notes.findIndex(note => note.number === number)
  if (index < 0) return book
  const notes = book.notes.filter(note => note.number !== number)
  const selected = number === book.selected ? (notes[index] ?? notes.at(-1))?.number ?? null : book.selected
  return { ...book, notes, selected, expanded: notes.length > 0 && book.expanded }
}

export type ReviewBatch = 'draft' | 'revise'

export function reviewBatch(book: BrowserReviewBook, batch: ReviewBatch): ReviewNote[] {
  return book.notes.filter(note => note.text.trim() && (
    batch === 'draft' ? note.status === 'draft' : note.status === 'revise' || note.status === 'pending'
  ))
}

export function markBatchAdded(book: BrowserReviewBook, batch: ReviewBatch, localText?: ReadonlyMap<number, string>): BrowserReviewBook {
  const added = new Set(reviewBatch(book, batch))
  return {
    ...book,
    notes: book.notes.map(note => added.has(note)
      ? { ...note, status: 'pending', draftText: note.reference && localText ? localText.get(note.number) : note.draftText }
      : note),
  }
}

export function browserReviewKey({ sessionId, tabId }: BrowserPageToolInput): string {
  return JSON.stringify([sessionId, tabId])
}

export const browserReviewBooksAtom = atom<ReadonlyMap<string, BrowserReviewBook>>(new Map())

/** 所有会话共用上限。只释放最早的图像，保留原编号、定位、文字和验收状态。 */
function trimReviewImages(books: Map<string, BrowserReviewBook>): void {
  const pictures: { key: string; note: ReviewNote; at: number; size: number }[] = []
  let size = 0
  for (const [key, book] of books) {
    for (const note of book.notes) {
      const image = note.reference
      if (!image) continue
      const bytes = image.crop.length + (image.context?.length ?? 0) + (image.thumbnail?.length ?? 0)
      size += bytes
      pictures.push({ key, note, at: image.capturedAt, size: bytes })
    }
  }
  pictures.sort((a, b) => a.at - b.at)
  for (const [i, item] of pictures.entries()) {
    if (pictures.length - i <= 64 && size <= 32 * 1024 * 1024) break
    const book = books.get(item.key)
    if (book) books.set(item.key, {
      ...book, notes: book.notes.map(note => note === item.note ? { ...note, reference: null } : note),
    })
    size -= item.size
  }
}

export const updateBrowserReviewAtom = atom(null, (get, set, page: BrowserPageToolInput, update: (previous: BrowserReviewBook) => BrowserReviewBook) => {
  const books = get(browserReviewBooksAtom)
  const key = browserReviewKey(page)
  const previous = books.get(key) ?? emptyReviewBook(page)
  const next = update(previous)
  if (previous === next) return
  const updated = new Map(books).set(key, next)
  if (next.nextNumber !== previous.nextNumber || next.notes.length > previous.notes.length) trimReviewImages(updated)
  set(browserReviewBooksAtom, updated)
})

// 静帧只驻留 renderer 内存。原版按会话、标签及主进程验证的页面身份区分。
// 限制总字符数和条数，避免多个高分辨率 PNG 累积。当前版仅由正在对照的组件持有。
const MAX_ORIGINALS = 8
const MAX_ORIGINAL_CHARS = 32 * 1024 * 1024
export const browserReviewOriginalsAtom = atom<ReadonlyMap<string, BrowserReviewSnapshot>>(new Map())

export function originalKey({ sessionId, tabId, pageKey }: BrowserReviewSnapshot): string {
  return JSON.stringify([sessionId, tabId, pageKey])
}

export const rememberBrowserOriginalAtom = atom(null, (get, set, snapshot: BrowserReviewSnapshot, replace: boolean): boolean => {
  const originals = new Map(get(browserReviewOriginalsAtom))
  const key = originalKey(snapshot)
  if (!replace && originals.has(key)) return true
  if (snapshot.dataUrl.length > MAX_ORIGINAL_CHARS) return false
  originals.delete(key)
  originals.set(key, snapshot)
  let size = 0
  for (const entry of originals.values()) size += entry.dataUrl.length
  for (const [oldKey, entry] of originals) {
    if (originals.size <= MAX_ORIGINALS && size <= MAX_ORIGINAL_CHARS) break
    originals.delete(oldKey)
    size -= entry.dataUrl.length
  }
  set(browserReviewOriginalsAtom, originals)
  return true
})

/** 拖动、换栏和最小化只卸载视图。主进程确认网页已关闭时才释放该页的资料。 */
export const pruneBrowserReviewsAtom = atom(null, (get, set, state: BrowserStateChange) => {
  const open = new Set('closed' in state ? [] : state.tabs.map(tab => tab.tabId))
  const removed = (entry: BrowserPageToolInput): boolean => entry.sessionId === state.sessionId && !open.has(entry.tabId)
  const books = get(browserReviewBooksAtom)
  if (Array.from(books.values()).some(removed)) set(browserReviewBooksAtom, new Map([...books].filter(([, book]) => !removed(book))))
  const originals = get(browserReviewOriginalsAtom)
  if (Array.from(originals.values()).some(removed)) set(browserReviewOriginalsAtom, new Map([...originals].filter(([, frame]) => !removed(frame))))
})
