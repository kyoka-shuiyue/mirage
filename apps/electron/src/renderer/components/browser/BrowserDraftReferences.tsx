import * as React from 'react'
import { atom, useAtomValue } from 'jotai'
import { agentSessionDraftAtomFamily } from '@/atoms/agent-atoms'
import { uniqueReviewParagraph } from './browser-feedback-draft'
import { browserReviewBooksAtom, type BrowserReviewBook } from './browser-review-state'
import { ReviewPhoto } from './ReviewPhoto'

/** 缩略图是草稿旁的只读视图，绝不写到 TipTap、粘贴板节点、附件队列或请求中。 */
export function draftReferences(books: ReadonlyMap<string, BrowserReviewBook>, sessionId: string, value: string) {
  if (!value || !value.includes('网页反馈')) return []
  const labels = new Map<string, number>()
  const refs = []
  for (const [key, book] of books) {
    if (book.sessionId !== sessionId) continue
    for (const { reference, draftText, number } of book.notes) {
      if (!draftText) continue
      labels.set(draftText, (labels.get(draftText) ?? 0) + 1)
      if (!reference || !uniqueReviewParagraph(value, draftText)) continue
      refs.push({ key: key + number, image: reference, number, draftText, at: value.indexOf(draftText) })
    }
  }
  // 两个网页可能有相同标题、位置和文字。无法区分时不猜测图片归属。
  return refs.filter(item => labels.get(item.draftText) === 1).sort((a, b) => a.at - b.at)
}

export function BrowserDraftReferences({ sessionId }: { sessionId: string }): React.ReactElement | null {
  const entries = useAtomValue(React.useMemo(() => atom(get => {
    const value = get(agentSessionDraftAtomFamily(sessionId))
    return value.includes('网页反馈') ? draftReferences(get(browserReviewBooksAtom), sessionId, value) : null
  }), [sessionId]))
  if (!entries?.length) return null
  return (
    <div className="review-draft-photos" role="group" aria-label="本机选区预览，不随消息发送">
      {entries.map(item => <ReviewPhoto key={item.key} number={item.number} image={item.image}
        summary={item.draftText.split('\n').slice(2).join(' ')} />)}
    </div>
  )
}
