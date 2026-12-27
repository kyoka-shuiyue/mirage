import * as React from 'react'
import { atom, useAtomValue, useStore } from 'jotai'
import type { BrowserElementPickInput, BrowserPageToolInput, BrowserReviewSnapshot, BrowserViewBounds } from '@proma/shared'
import { agentSessionsAtom } from '@/atoms/agent-atoms'
import { visibleWorkspaceAgentIdsAtom } from '@/atoms/workspace-layout'
import { flushPendingDraftSync } from '@/lib/agent-draft-sync'
import { appendReviewBatchAtom, feedbackRecipients, sharesReviewProject } from './browser-feedback-draft'
import { capturePickedReference, type ReviewImage } from './browser-review-image'
import {
  addReviewNote, browserReviewBooksAtom, browserReviewKey, browserReviewOriginalsAtom, emptyReviewBook,
  originalKey, rememberBrowserOriginalAtom, removeReviewNote, updateBrowserReviewAtom,
  type BrowserReviewBook, type ReviewBatch, type ReviewLocation, type ReviewNote,
} from './browser-review-state'

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect

interface PickControl extends BrowserPageToolInput {
  picking: boolean
  toggle: () => void
}

/** 顶栏只转发当前网页的点选。分栏焦点变化时，面板内的编辑器及原生请求保持独立。 */
export function useBrowserElementFeedback(sessionId: string, tabId: string | null) {
  const [control, connect] = React.useState<PickControl | null>(null)
  const current = control?.sessionId === sessionId && control.tabId === tabId ? control : null
  return {
    connect,
    feedback: current?.picking ? { type: 'picking' as const } : null,
    toggle: () => current?.toggle(),
  }
}

export type BrowserElementFeedback = ReturnType<typeof useBrowserElementFeedback>
type StaticReview =
  | { mode: 'region'; current: BrowserReviewSnapshot }
  | { mode: 'compare'; current: BrowserReviewSnapshot; original: BrowserReviewSnapshot }
type Operation = 'pick' | 'region' | 'original' | 'compare' | 'reveal'
interface Notice { text: string; error?: boolean }

export function useBrowserReview(sessionId: string, tabId: string, url: string, connect?: BrowserElementFeedback['connect']) {
  const page = React.useMemo(() => ({ sessionId, tabId }), [sessionId, tabId])
  const store = useStore()
  const book = useAtomValue(React.useMemo(() => {
    const empty = emptyReviewBook(page)
    return atom(get => get(browserReviewBooksAtom).get(browserReviewKey(page)) ?? empty)
  }, [page]))
  const hasOriginal = useAtomValue(React.useMemo(() => atom(get =>
    [...get(browserReviewOriginalsAtom).values()].some(frame => frame.sessionId === sessionId && frame.tabId === tabId),
  ), [sessionId, tabId]))
  const sessions = useAtomValue(agentSessionsAtom)
  const visible = useAtomValue(visibleWorkspaceAgentIdsAtom)
  const recipients = feedbackRecipients(sessionId, visible, sessions)
  const target = recipients.find(item => item.id === book.recipientId)
  const owner = sessions.find(item => item.id === sessionId)
  const [frame, setFrame] = React.useState<StaticReview | null>(null)
  const [notice, setNotice] = React.useState<Notice | null>(null)
  const [operation, setOperation] = React.useState<Operation | null>(null)
  const [picking, setPicking] = React.useState(false)
  const active = React.useRef<BrowserElementPickInput | null>(null)
  const revision = React.useRef(0)
  const original = React.useRef<string | null>(null)
  const layoutWaiter = React.useRef<((visible: boolean) => void) | null>(null)

  const update = React.useCallback((change: (previous: BrowserReviewBook) => BrowserReviewBook) => {
    store.set(updateBrowserReviewAtom, page, change)
  }, [page, store])
  const stopNative = React.useCallback(() => {
    const request = active.current
    active.current = null
    if (request) void window.electronAPI.setAgentBrowserElementPick({ ...request, enabled: false }).catch(() => undefined)
  }, [])
  const cancel = React.useCallback(() => {
    revision.current++
    layoutWaiter.current?.(false)
    stopNative()
    setOperation(null)
    setPicking(false)
    setNotice(null)
    setFrame(null)
  }, [stopNative])

  const insert = React.useCallback((location: ReviewLocation, reference?: ReviewImage) => {
    update(previous => addReviewNote(previous, location, reference))
    setFrame(null)
  }, [update])

  useIsomorphicLayoutEffect(() => {
    original.current = null
    cancel()
    const unsubscribe = window.electronAPI.onAgentBrowserElementPickChanged(change => {
      const request = active.current
      if (!request || request.requestId !== change.requestId || change.sessionId !== sessionId || change.tabId !== tabId) return
      active.current = null
      setPicking(false)
      if (change.status === 'selected') {
        const location: ReviewLocation = { kind: 'element', element: change.element }
        const stop = window.electronAPI.setAgentBrowserElementPick({ ...request, enabled: false })
        const anchor = change.element.anchor
        if (!anchor) {
          void stop.catch(() => undefined)
          insert(location)
          return
        }
        // 先关高亮，再读同一窗口。编辑器展开会改变原生网页高度，须等取景结束。
        const current = ++revision.current
        setOperation('pick')
        const capture = stop.then(() => current === revision.current ? capturePickedReference(page, anchor) : undefined)
        let timer: number
        const timeout = new Promise<undefined>(resolve => { timer = window.setTimeout(resolve, 1800) })
        void Promise.race([capture, timeout]).catch(() => undefined).then(reference => {
          window.clearTimeout(timer)
          if (current !== revision.current) return
          setOperation(null)
          insert(location, reference)
        })
      } else if (change.status === 'failed') {
        setNotice({ text: '没有读到这个元素，请重新点选。', error: true })
      }
    })
    return () => {
      revision.current++
      layoutWaiter.current?.(false)
      unsubscribe()
      stopNative()
    }
  }, [sessionId, tabId, url, insert, cancel, stopNative, page])

  // 对照、框选时原生视图已卸载。重新截图或定位必须等待同一网页完成布局 IPC。
  const restorePage = async (): Promise<boolean> => {
    if (!frame) return true
    const visible = new Promise<boolean>(resolve => {
      const timer = window.setTimeout(() => layoutWaiter.current?.(false), 3500)
      layoutWaiter.current = ready => {
        window.clearTimeout(timer)
        layoutWaiter.current = null
        resolve(ready)
      }
    })
    setFrame(null)
    return visible
  }

  const run = async (action: Operation, location?: ReviewLocation): Promise<void> => {
    const id = ++revision.current
    const stale = (): boolean => id !== revision.current
    stopNative()
    setPicking(false)
    setNotice(null)
    setOperation(action)
    try {
      if (!await restorePage()) throw new Error('网页尚未恢复')
      if (stale()) return
      if (action === 'reveal' && location) {
        const element = location.kind === 'element' ? location.element : undefined
        const anchor = location.kind === 'region' ? location.anchor : element?.anchor
        if (!anchor || !await window.electronAPI.revealAgentBrowserReview({ ...page, anchor, selector: element?.selector, label: element?.label })) {
          throw new Error('位置已失效')
        }
        return
      }
      const originals = () => store.get(browserReviewOriginalsAtom)
      if (action !== 'pick' || !original.current || !originals().has(original.current)) {
        // 留存失败不能阻断原有的元素点选能力。
        const snapshot = await window.electronAPI.captureAgentBrowserReview(page).catch(() => null)
        if (stale()) return
        if (!snapshot || snapshot.sessionId !== sessionId || snapshot.tabId !== tabId || !snapshot.pageKey) {
          if (action !== 'pick') throw new Error('无法获取当前视图')
          setNotice({ text: '未能留存原版，仍可点选。', error: true })
        } else {
          const key = originalKey(snapshot)
          if (action === 'compare') {
            const before = originals().get(key)
            if (!before) {
              setNotice({ text: '当前页面没有对应的原版。请返回原网页，或先留存这一页。', error: true })
              return
            }
            setFrame({ mode: 'compare', original: before, current: snapshot })
            return
          }
          if (store.set(rememberBrowserOriginalAtom, snapshot, action === 'original')) {
            original.current = key
            if (action === 'original') setNotice({ text: '已留存原版，仅保存在本机内存中。' })
          } else {
            setNotice({ text: '当前视图过大，未能留存原版。', error: true })
          }
          if (action === 'region') setFrame({ mode: 'region', current: snapshot })
        }
      }
      if (action === 'pick') {
        const request = { ...page, requestId: crypto.randomUUID(), enabled: true }
        active.current = request
        setPicking(true)
        await window.electronAPI.setAgentBrowserElementPick(request)
      }
    } catch (error) {
      if (stale()) return
      stopNative()
      setPicking(false)
      const text = action === 'reveal' ? '无法定位。请确认仍在原网页，且目标没有移除。'
        : error instanceof Error && error.message.includes('Agent 正在操作网页') ? 'Agent 正在操作网页，请稍后重试。'
          : action === 'pick' ? '当前网页无法点选，请等页面加载后重试。' : '无法获取当前视图，请等网页显示后重试。'
      setNotice({ text, error: true })
    } finally {
      if (!stale()) setOperation(null)
    }
  }

  const toggle = (): void => {
    if (picking || operation === 'pick') cancel()
    else if (!operation) void run('pick')
  }
  const toggleRef = React.useRef(toggle)
  toggleRef.current = toggle
  const pickActive = picking || operation === 'pick'
  useIsomorphicLayoutEffect(() => {
    if (!connect) return
    const control = { ...page, picking: pickActive, toggle: () => toggleRef.current() }
    connect(control)
    return () => connect(previous => previous === control ? null : previous)
  }, [connect, page, pickActive])

  React.useEffect(() => {
    if (!pickActive) return
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if (document.activeElement?.matches('input,textarea,[contenteditable=true]')) return
      event.preventDefault()
      cancel()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [pickActive, cancel])

  const addBatch = (batch: ReviewBatch): void => {
    if (!target) return
    try {
      flushPendingDraftSync(target.id)
      const result = store.set(appendReviewBatchAtom, page, batch, target.id)
      if (result) {
        setNotice({ text: result.updated
          ? `已更新「${result.target}」草稿，共 ${result.count} 条批注，请确认后发送。`
          : `已将 ${result.count} 条批注加入「${result.target}」草稿，请在输入框确认发送。` })
        return
      }
    } catch {
      setNotice({ text: '无法同步会话草稿，请稍后再试。', error: true })
      return
    }
    setNotice({ text: '批注或目标会话已变更，请重新选择。', error: true })
  }

  return {
    book, frame, notice, operation, picking, hasOriginal, recipients, target, addBatch, cancel, toggle, run,
    crossProject: !!target && !sharesReviewProject(owner, target),
    onLayoutReady: () => layoutWaiter.current?.(true),
    dismissNotice: () => setNotice(null),
    select: (number: number) => update(previous => ({ ...previous, selected: number, expanded: true })),
    expand: (expanded: boolean) => update(previous => ({ ...previous, expanded })),
    chooseRecipient: (recipientId: string) => update(previous => ({ ...previous, recipientId })),
    remove: (number: number) => update(previous => removeReviewNote(previous, number)),
    edit: (number: number, patch: Partial<Pick<ReviewNote, 'text' | 'amendment' | 'status'>>) => {
      setNotice(null)
      update(previous => ({ ...previous, notes: previous.notes.map(note => note.number === number ? { ...note, ...patch } : note) }))
    },
    addRegion: (rect: BrowserViewBounds, reference?: ReviewImage) => {
      if (frame?.mode !== 'region') return
      const { page: label, pageKey, viewport } = frame.current
      insert({ kind: 'region', page: label, anchor: { pageKey, viewport, rect } }, reference)
      if (!reference) setNotice({ text: '未能保存选区图，仍可填写建议或定位。', error: true })
    },
  }
}

export type BrowserReviewController = ReturnType<typeof useBrowserReview>
