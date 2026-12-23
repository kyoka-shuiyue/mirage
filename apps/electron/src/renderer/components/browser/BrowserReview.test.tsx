import { describe, expect, test } from 'bun:test'
import { createStore, Provider } from 'jotai'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentSessionMeta, BrowserReviewSnapshot, BrowserViewState } from '@proma/shared'
import { agentSessionDraftHtmlAtom, agentSessionDraftsAtom, agentSessionDraftSyncVersionsAtom, agentSessionsAtom } from '@/atoms/agent-atoms'
import { workspaceLayoutAtom } from '@/atoms/workspace-layout'
import { singleWorkspace } from '@/lib/workspace-layout'
import { registerPendingDraftSync } from '@/lib/agent-draft-sync'
import { BrowserElementFeedbackBar } from './BrowserElementFeedback'
import { BrowserReviewCanvas, reviewRegionBounds } from './BrowserReviewCanvas'
import { appendReviewBatchAtom, feedbackRecipients } from './browser-feedback-draft'
import {
  addReviewNote, browserReviewBooksAtom, browserReviewKey, browserReviewOriginalsAtom, emptyReviewBook,
  originalKey, pruneBrowserReviewsAtom, rememberBrowserOriginalAtom, removeReviewNote, reviewBatch,
  updateBrowserReviewAtom, type BrowserReviewBook, type ReviewLocation, type ReviewNote,
} from './browser-review-state'
import { useBrowserReview, type BrowserReviewController } from './useBrowserElementFeedback'

const page = { sessionId: 'owner', tabId: 'one' }
const viewport = { width: 1000, height: 500, scrollX: 24, scrollY: 80, pageWidth: 1200, pageHeight: 2000 }
const snapshot: BrowserReviewSnapshot = {
  ...page, page: '本地预览 · index.html', pageKey: 'only-local-page-key', capturedAt: 42,
  viewport, width: 2000, height: 1000, dataUrl: 'data:image/png;base64,local-only',
}
const anchor = { pageKey: snapshot.pageKey, rect: { x: 120, y: 160, width: 52, height: 76 }, viewport, locator: 'only-local-locator' }
const element: ReviewLocation = { kind: 'element', element: { page: snapshot.page, selector: 'a#secretName', label: '标签名', anchor } }
const region: ReviewLocation = { kind: 'region', page: snapshot.page, anchor }

function session(id: string, workspaceId = 'first'): AgentSessionMeta {
  return { id, title: '会话 ' + id, createdAt: 0, updatedAt: 0, workspaceId }
}

function note(number: number, status: ReviewNote['status'] = 'draft', location: ReviewLocation = element): ReviewNote {
  return { number, status, location, text: '批注内容' + number, amendment: '' }
}

function fixture(notes: ReviewNote[], recipientId = page.sessionId) {
  const store = createStore()
  store.set(agentSessionsAtom, [session('owner'), session('other', 'second')])
  store.set(workspaceLayoutAtom, singleWorkspace({ type: 'agent', sessionId: 'other' }))
  const data: BrowserReviewBook = {
    ...emptyReviewBook(page), notes, nextNumber: notes.length + 1, selected: notes[0]?.number ?? null, expanded: true, recipientId,
  }
  store.set(updateBrowserReviewAtom, page, () => data)
  const current = (): BrowserReviewBook => store.get(browserReviewBooksAtom).get(browserReviewKey(page))!
  return { store, current }
}

function controls(store: ReturnType<typeof createStore>, frame: BrowserReviewController['frame'] = null) {
  let review!: BrowserReviewController
  function View() {
    review = { ...useBrowserReview(page.sessionId, page.tabId, ''), frame }
    return <><BrowserReviewCanvas review={review} /><BrowserElementFeedbackBar review={review} disabled={false} /></>
  }
  const html = renderToStaticMarkup(<Provider store={store}><View /></Provider>)
  return { html, review }
}

describe('网页批注与前后对照', () => {
  test('Given 滚动并缩小显示的高分屏截图 When 反向拖动或拖出图片 Then 裁剪到视口并换算文档 CSS 坐标', () => {
    expect(reviewRegionBounds({ start: { x: 0.8, y: 0.6 }, end: { x: 0.2, y: 0.1 } }, viewport))
      .toEqual({ x: 224, y: 130, width: 600, height: 250 })
    expect(reviewRegionBounds({ start: { x: -0.1, y: 0 }, end: { x: 1.2, y: 1 } }, viewport))
      .toEqual({ x: 24, y: 80, width: 1000, height: 500 })
    expect(reviewRegionBounds({ start: { x: 0, y: 0 }, end: { x: 0.0001, y: 0.3 } }, viewport)).toBeNull()
  })

  test('Given 同一网页连续点选、框选 When 删除并再新增 Then 保留编号，不重用已删除的编号', () => {
    const one = addReviewNote(emptyReviewBook(page), element)
    const both = addReviewNote(one, region)
    const removed = removeReviewNote(both, 2)
    expect(removed.selected).toBe(1)
    expect(addReviewNote(removed, region).notes.map(item => item.number)).toEqual([1, 3])
    expect(removeReviewNote(removed, 1).expanded).toBe(false)
  })

  test('Given 同名网页跨会话和标签展示 When 仅关闭其中一页或会话 Then 对应原版与批注释放，其余不受影响', () => {
    const { store } = fixture([note(1)])
    const others = [{ ...page, tabId: 'two' }, { ...page, sessionId: 'other' }]
    for (const other of others) store.set(updateBrowserReviewAtom, other, previous => addReviewNote(previous, region))
    for (const target of [page, ...others]) store.set(rememberBrowserOriginalAtom, { ...snapshot, ...target }, false)
    const state: BrowserViewState = {
      sessionId: page.sessionId, activeTabId: 'two', agentTabId: null, executionSource: 'user',
      tabs: [{ tabId: 'two', title: '', url: '', loading: false, openedByAgent: false, openedByPopup: false }],
      title: '', url: '', loading: false, visible: false, canGoBack: false, canGoForward: false, trace: [], activity: null,
    }
    store.set(pruneBrowserReviewsAtom, state)
    expect([...store.get(browserReviewBooksAtom).keys()]).toEqual(others.map(browserReviewKey))
    expect(store.get(browserReviewOriginalsAtom).has(originalKey(snapshot))).toBe(false)
    expect(store.get(browserReviewOriginalsAtom).size).toBe(2)
    store.set(pruneBrowserReviewsAtom, { sessionId: 'owner', closed: true })
    expect([...store.get(browserReviewBooksAtom).values()].map(item => item.sessionId)).toEqual(['other'])
    expect([...store.get(browserReviewOriginalsAtom).values()].map(item => item.sessionId)).toEqual(['other'])
  })

  test('Given 首次自动留存 When 重复点选、手动替换和不同页面切换 Then 仅明确替换会改原图，且内存有上限', () => {
    const store = createStore()
    store.set(rememberBrowserOriginalAtom, snapshot, false)
    const latest = { ...snapshot, capturedAt: 1000 }
    store.set(rememberBrowserOriginalAtom, latest, false)
    expect(store.get(browserReviewOriginalsAtom).get(originalKey(latest))).toBe(snapshot)
    expect(store.get(browserReviewOriginalsAtom).get(originalKey({ ...snapshot, pageKey: 'different' }))).toBeUndefined()
    store.set(rememberBrowserOriginalAtom, latest, true)
    expect(store.get(browserReviewOriginalsAtom).get(originalKey(snapshot))).toBe(latest)
    for (let i = 0; i < 10; i++) store.set(rememberBrowserOriginalAtom, { ...snapshot, pageKey: 'different-' + i }, false)
    expect(store.get(browserReviewOriginalsAtom).size).toBe(8)
    expect(store.get(browserReviewOriginalsAtom).has(originalKey(snapshot))).toBe(false)
    expect(store.set(rememberBrowserOriginalAtom, { ...snapshot, dataUrl: 'x'.repeat(32 * 1024 * 1024 + 1) }, false)).toBe(false)
  })

  test('Given 两幅静帧和多条批注 When 打开对照 Then 同时提供原版、当前版、按住查看、刷新和可编辑的验收清单', () => {
    const { store } = fixture([note(1, 'pending'), note(2, 'draft', region)])
    const { html } = controls(store, { mode: 'compare', original: snapshot, current: { ...snapshot, capturedAt: 43 } })
    for (const text of ['alt="原版"', 'alt="当前版"', '按住看原版', '刷新当前版', '关闭对照', '批注列表', '定位批注 1', '删除批注 1', '标为完成', '补意见', '继续修改', '接收批注的 Agent']) {
      expect(html).toContain(text)
    }
    expect(html).not.toContain('only-local-page-key')
  })
})

describe('批注接收者和草稿', () => {
  test('Given 已有未落盘富文本 When 将两处批注加入所属会话 Then 先同步再追加，保留富文本且只写入一次', () => {
    const { store, current } = fixture([note(1), note(2, 'draft', region)])
    const unregister = registerPendingDraftSync('owner', () => {
      store.set(agentSessionDraftsAtom, new Map([['owner', '未落盘内容'], ['other', '无关草稿']]))
      store.set(agentSessionDraftHtmlAtom, new Map([['owner', '<p><strong>未落盘内容</strong></p>']]))
    })
    try { controls(store).review.addBatch('draft') } finally { unregister() }
    const draft = store.get(agentSessionDraftsAtom).get('owner')!
    expect(draft).toStartWith('未落盘内容\n\n网页反馈')
    expect(draft).toContain('#1 页面 本地预览 · index.html')
    expect(draft).toContain('元素 a#secretName「标签名」')
    expect(draft).toContain('#2 页面')
    expect(draft).toContain('52 × 76 CSS px')
    expect(store.get(agentSessionDraftHtmlAtom).get('owner')).toStartWith('<p><strong>未落盘内容</strong></p>')
    expect(store.get(agentSessionDraftsAtom).get('other')).toBe('无关草稿')
    expect(store.get(agentSessionDraftSyncVersionsAtom).get('owner')).toBe(1)
    expect(current().notes.map(item => item.status)).toEqual(['pending', 'pending'])
    expect(store.set(appendReviewBatchAtom, page, 'draft', 'owner')).toBeNull()
    expect(draft).not.toContain('only-local')
    expect(draft).not.toContain('data:image')
  })

  test('Given 已完成、待验收、有补充、未提交和空批注 When 继续修改 Then 只加入已提交且未完成的有效项', () => {
    const { store, current } = fixture([
      note(1, 'done'), note(2, 'pending'), { ...note(3, 'revise'), amendment: '再高一点' }, note(4), { ...note(5, 'pending'), text: '  ' },
    ])
    expect(reviewBatch(current(), 'revise').map(item => item.number)).toEqual([2, 3])
    expect(store.set(appendReviewBatchAtom, page, 'revise', 'owner')?.count).toBe(2)
    const draft = store.get(agentSessionDraftsAtom).get('owner')!
    expect(draft).toContain('继续修改以下未完成项')
    expect(draft).toContain('补充意见 再高一点')
    for (const excluded of ['#1', '#4', '#5']) expect(draft).not.toContain(excluded)
    expect(current().notes.map(item => item.status)).toEqual(['done', 'pending', 'pending', 'draft', 'pending'])
  })

  test('Given 跨项目选择另一个 Agent When 追加文字 Then 无页面、选择器、截图、访问参数或应用引用，原会话不变', () => {
    const { store } = fixture([{
      ...note(1), text: '<b>文字</b> @file:test /skill:name #mcp:key &session:other https://a.test/path?secret=2 http://localhost:2222/token/ok data:image/png;base64,pixel',
    }, note(2, 'draft', region)], 'other')
    expect(store.set(appendReviewBatchAtom, page, 'draft', 'other')?.target).toBe('会话 other')
    const draft = store.get(agentSessionDraftsAtom).get('other')!
    for (const forbidden of ['index.html', 'secretName', '标签名', 'token', 'secret=', 'only-local', '@file:', '/skill:', '#mcp:', '&session:', 'data:image']) {
      expect(draft).not.toContain(forbidden)
    }
    expect(store.get(agentSessionDraftHtmlAtom).get('other')).toContain('&lt;b&gt;文字&lt;/b&gt;')
    expect(store.get(agentSessionDraftsAtom).has('owner')).toBe(false)
  })

  test('Given 手选目标后来被归档或不在可见分栏 When 追加 Then 拒绝写入且不擅自重定向，只有一个目标时隐藏选择框', () => {
    const { store, current } = fixture([note(1)], 'other')
    const archived = { ...session('other'), archived: true }
    expect(feedbackRecipients('owner', ['missing', 'other', 'owner'], [session('owner'), archived])).toHaveLength(1)
    store.set(agentSessionsAtom, [session('owner'), archived])
    expect(store.set(appendReviewBatchAtom, page, 'draft', 'other')).toBeNull()
    expect(controls(store).html).not.toContain('接收批注的 Agent')
    store.set(agentSessionsAtom, [session('owner'), session('other')])
    store.set(workspaceLayoutAtom, singleWorkspace({ type: 'agent', sessionId: 'owner' }))
    expect(store.set(appendReviewBatchAtom, page, 'draft', 'other')).toBeNull()
    expect(store.set(appendReviewBatchAtom, page, 'draft', 'owner')).toBeNull()
    expect(store.get(agentSessionDraftsAtom).size).toBe(0)
    expect(current().recipientId).toBe('other')
  })
})
