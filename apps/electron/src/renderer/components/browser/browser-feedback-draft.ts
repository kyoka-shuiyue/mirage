import { atom } from 'jotai'
import type { AgentSessionMeta, BrowserPageToolInput, BrowserPickedElement } from '@proma/shared'
import { agentSessionDraftHtmlAtom, agentSessionDraftsAtom, agentSessionDraftSyncVersionsAtom, agentSessionsAtom } from '@/atoms/agent-atoms'
import { visibleWorkspaceAgentIdsAtom } from '@/atoms/workspace-layout'
import { queuedTextToParagraphHtml } from '@/lib/agent-message-queue'
import {
  browserReviewBooksAtom, browserReviewKey, markBatchAdded, reviewBatch, updateBrowserReviewAtom,
  type ReviewBatch, type ReviewNote,
} from './browser-review-state'

interface BrowserFeedbackDraft {
  sessionId: string
  element: BrowserPickedElement
  text: string
}

/** 网页内容和批注均以字面文本放入编辑器，不能伪造应用引用、预览授权或内联图片。 */
function literalPageText(value: string): string {
  return value
    .replace(/data:image\/[^\s]+/gi, '（图片已省略）')
    .replace(/https?:\/\/[^\s「」<>]+/gi, raw => {
      const url = URL.parse(raw)
      if (!url) return '（网址已省略）'
      if (/^(?:127(?:\.\d+){3}|localhost|\[::1\])$/i.test(url.hostname)) return '本地预览'
      return url.origin + url.pathname
    })
    .replace(/(&(?:quote|session|todo|calendar_event)|@file|\/skill|#mcp):/gi, '$1：')
}

export function feedbackRecipients(ownerId: string, visible: string[], sessions: AgentSessionMeta[]): AgentSessionMeta[] {
  const eligible = new Map(sessions.filter(item => !item.archived && !item.legacyTranscript).map(item => [item.id, item]))
  return [...new Set([ownerId, ...visible])].flatMap(id => {
    const target = eligible.get(id)
    return target ? [target] : []
  })
}

export function sharesReviewProject(owner: AgentSessionMeta | undefined, target: AgentSessionMeta): boolean {
  return !!owner && (owner.id === target.id || !!owner.workspaceId && owner.workspaceId === target.workspaceId)
}

function formatElement(element: BrowserPickedElement): string {
  const label = element.label ? `「${element.label}」` : ''
  return `页面 ${element.page}\n元素 ${element.selector}${label}`
}

function describeNote(note: ReviewNote, sameProject: boolean): string {
  const { location } = note
  let description = ''
  if (location.kind === 'element') {
    description = sameProject ? formatElement(location.element) : '网页元素'
  } else {
    const { rect, viewport } = location.anchor
    description = (sameProject ? `页面 ${location.page}\n` : '') +
      `框选区域（文档坐标 x ${rect.x}，y ${rect.y}，${rect.width} × ${rect.height} CSS px，视口 ${viewport.width} × ${viewport.height}）`
  }
  const amendment = note.amendment.trim()
  return literalPageText(`#${note.number} ${description}\n${note.text.trim()}${amendment ? `\n补充意见 ${amendment}` : ''}`)
}

const appendTextAtom = atom(null, (get, set, sessionId: string, feedback: string) => {
  const drafts = new Map(get(agentSessionDraftsAtom))
  const richDrafts = new Map(get(agentSessionDraftHtmlAtom))
  const versions = new Map(get(agentSessionDraftSyncVersionsAtom))
  const previous = drafts.get(sessionId) ?? ''
  const previousHtml = richDrafts.get(sessionId) || queuedTextToParagraphHtml(previous)
  drafts.set(sessionId, previous.trim() ? `${previous}\n\n${feedback}` : feedback)
  // 即使原草稿为空也要 HTML 转义网页标签，防止编辑器把纯文本解析成节点。
  richDrafts.set(sessionId, previousHtml + queuedTextToParagraphHtml(feedback))
  versions.set(sessionId, (versions.get(sessionId) ?? 0) + 1)
  set(agentSessionDraftsAtom, drafts)
  set(agentSessionDraftHtmlAtom, richDrafts)
  set(agentSessionDraftSyncVersionsAtom, versions)
})

export const appendBrowserFeedbackDraftAtom = atom(null, (_get, set, { sessionId, element, text }: BrowserFeedbackDraft): boolean => {
  if (!text.trim()) return false
  set(appendTextAtom, sessionId, literalPageText(`网页反馈\n${formatElement(element)}\n\n${text.trim()}`))
  return true
})

/** 显式选择保存在网页账本中。提交时再次检查目标，关栏、归档或切换后不静默改投。 */
export const appendReviewBatchAtom = atom(null, (get, set, page: BrowserPageToolInput, batch: ReviewBatch, recipientId: string) => {
  const book = get(browserReviewBooksAtom).get(browserReviewKey(page))
  if (!book || book.recipientId !== recipientId) return null
  const sessions = get(agentSessionsAtom)
  const owner = sessions.find(item => item.id === page.sessionId)
  const target = feedbackRecipients(page.sessionId, get(visibleWorkspaceAgentIdsAtom), sessions).find(item => item.id === recipientId)
  if (!target || !owner || owner.archived) return null
  const notes = reviewBatch(book, batch)
  if (!notes.length) return null
  const sameProject = sharesReviewProject(owner, target)
  const heading = batch === 'revise' ? '网页反馈 · 继续修改以下未完成项' : '网页反馈'
  set(appendTextAtom, recipientId, [heading, ...notes.map(note => describeNote(note, sameProject))].join('\n\n'))
  set(updateBrowserReviewAtom, page, current => markBatchAdded(current, batch))
  return { count: notes.length, target: target.title || '未命名会话' }
})
