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
import { matchesPickedViewport, reviewPixelRect } from './browser-review-image'
import { draftReferences } from './BrowserDraftReferences'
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
  test('Given 点选与截图之间可能滚动、换页或调整布局 When 取参考图 Then 只接受同一会话同一网页的原位置', () => {
    expect(matchesPickedViewport(page, anchor, snapshot)).toBe(true)
    for (const field of ['height', 'width', 'scrollX', 'scrollY', 'pageWidth', 'pageHeight'] as const) {
      expect(matchesPickedViewport(page, anchor, { ...snapshot, viewport: { ...viewport, [field]: viewport[field] + 1 } })).toBe(false)
    }
    for (const field of ['tabId', 'sessionId', 'pageKey'] as const) {
      expect(matchesPickedViewport(page, anchor, { ...snapshot, [field]: 'other' })).toBe(false)
    }
  })
  test('Given 有滚动偏移且截图被非等比取整 When 截取参考图 Then 使用原始像素并裁在可见范围内', () => {
    const source = { ...snapshot, width: 1750, height: 810 }
    expect(reviewPixelRect(source, anchor.rect)).toEqual({ x: 168, y: 129, width: 91, height: 124 })
    expect(reviewPixelRect(source, { x: 1, y: 68, width: 43, height: 32 })).toEqual({ x: 0, y: 0, width: 35, height: 33 })
    expect(reviewPixelRect(source, { x: 1020, y: 578, width: 50, height: 10 })).toEqual({ x: 1743, y: 806, width: 7, height: 4 })
    expect(reviewPixelRect(source, { x: 0, y: 19, width: 5, height: 2 })).toBeNull()
    expect(reviewPixelRect(source, { ...anchor.rect, width: 0 })).toBeNull()
    expect(reviewPixelRect(source, { ...anchor.rect, x: Number.NaN })).toBeNull()
  })

  test('Given 两次框选的静帧不同 When 更新原版或删一条 Then 另一张图、建议和编号保持不变', () => {
    const crop = 'data:image/png;base64,one'
    const context = 'data:image/webp;base64,whole'
    const thumbnail = 'data:image/webp;base64,tiny'
    const first = { ...note(1, 'draft', region), reference: { crop, context, thumbnail, capturedAt: 1 } }
    const later = { ...note(2, 'draft', region), reference: { crop: crop + 'two', capturedAt: 2 } }
    const { store, current } = fixture([first, later])
    store.set(rememberBrowserOriginalAtom, { ...snapshot, capturedAt: 125 }, true)
    const { html } = controls(store)
    expect(html).toContain('预览批注 1 的选区')
    expect(html).toContain('查看批注 1 在原网页中的位置')
    expect(html).toContain('修改建议')
    expect(html).not.toContain('only-local-page-key')
    expect(html).not.toContain(snapshot.dataUrl)
    expect(html).not.toContain(context)
    expect(html).toContain(thumbnail)
    expect(html).toContain(crop)
    expect(current().notes[0]?.reference?.crop).toBe(crop)
    store.set(updateBrowserReviewAtom, page, book => removeReviewNote(book, 1))
    expect(current().notes).toEqual([later])
    expect(current().selected).toBe(2)
    expect(controls(store).html).toContain('预览批注 2 的选区')
  })

  test('Given 65 张选区图 When 达到上限并关闭网页 Then 先释放旧图不丢建议，关闭后释放本页', () => {
    const { store, current } = fixture([])
    for (let i = 1; i <= 65; i++) store.set(updateBrowserReviewAtom, page, book =>
      addReviewNote(book, region, { crop: 'data:image/png;base64,' + i, capturedAt: i }))
    expect(current().notes.length).toBe(65)
    expect(current().notes[0]?.reference).toBeNull()
    expect(current().notes.at(-1)?.reference?.capturedAt).toBe(65)
    expect(current().notes[0]?.location).toBe(region)
    store.set(pruneBrowserReviewsAtom, { sessionId: 'owner', closed: true })
    expect(store.get(browserReviewBooksAtom).size).toBe(0)
  })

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
  const ref = { crop: 'data:image/png;base64,private-crop', context: 'data:image/webp;base64,private-scope', capturedAt: 5 }
  const refNote = { ...note(1, 'draft', region), reference: ref }

  test('Given 选区和建议已加入同一会话 When 再次编辑 Then 同步替换一次、保留前后段落和富文本且图片留在本机', () => {
    const { store } = fixture([refNote])
    store.set(agentSessionDraftsAtom, new Map([['owner', '前文']]))
    store.set(agentSessionDraftHtmlAtom, new Map([['owner', '<p><strong>前文</strong></p>']]))
    store.set(appendReviewBatchAtom, page, 'draft', 'owner')
    const message = () => store.get(agentSessionDraftsAtom).get('owner')!
    const rich = () => store.get(agentSessionDraftHtmlAtom).get('owner')!
    const books = () => store.get(browserReviewBooksAtom)
    expect(draftReferences(books(), 'owner', message()).map(entry => entry.number)).toEqual([1])
    expect(draftReferences(books(), 'other', message())).toHaveLength(0)
    store.set(agentSessionDraftsAtom, new Map([['owner', message() + '\n\n后文']]))
    store.set(agentSessionDraftHtmlAtom, new Map([['owner', rich() + '<p>后文</p>']]))
    store.set(updateBrowserReviewAtom, page, book => ({ ...book, notes: book.notes.map(item =>
      ({ ...item, status: 'draft', text: '改成 $& <蓝色>' })) }))
    expect(store.set(appendReviewBatchAtom, page, 'draft', 'owner')?.updated).toBe(1)
    expect(message()).not.toContain('批注内容1')
    expect(message()).toEndWith('改成 $& <蓝色>\n\n后文')
    expect(rich()).toStartWith('<p><strong>前文</strong></p>')
    expect(rich()).toContain('改成 $&amp; &lt;蓝色&gt;')
    expect(message().match(/网页反馈/g)).toHaveLength(1)
    expect(rich() + message()).not.toMatch(/private-crop|private-scope|data:image|only-local-page-key|<img/)
    expect(draftReferences(books(), 'owner', '')).toHaveLength(0)
    expect(draftReferences(books(), 'owner', message().replace('改成', '手动修改'))).toHaveLength(0)
    store.set(updateBrowserReviewAtom, page, book => removeReviewNote(book, 1))
    expect(draftReferences(books(), 'owner', message())).toHaveLength(0)
  })

  test('Given 已手改草稿 When 从选区再次加入建议 Then 不覆盖用户的文字', () => {
    const { store } = fixture([refNote])
    store.set(appendReviewBatchAtom, page, 'draft', 'owner')
    const text = store.get(agentSessionDraftsAtom).get('owner')!
    store.set(agentSessionDraftsAtom, new Map([['owner', text + '（手改）']]))
    store.set(updateBrowserReviewAtom, page, book => ({ ...book, notes: book.notes.map(item =>
      ({ ...item, status: 'draft', text: '新建议' })) }))
    expect(store.set(appendReviewBatchAtom, page, 'draft', 'owner')?.updated).toBe(0)
    expect(store.get(agentSessionDraftsAtom).get('owner')).toContain('批注内容1（手改）')
  })

  test('Given 跨项目批注有图片 When 选择另一会话 Then 仅加入文本与范围且不显示草稿缩略图', () => {
    const { store, current } = fixture([refNote], 'other')
    store.set(appendReviewBatchAtom, page, 'draft', 'other')
    const text = store.get(agentSessionDraftsAtom).get('other')!
    expect(text).not.toMatch(/index.html|data:image|private-|only-local/)
    expect(current().notes[0]?.draftText).toBeUndefined()
    expect(draftReferences(store.get(browserReviewBooksAtom), 'other', text)).toHaveLength(0)
  })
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
