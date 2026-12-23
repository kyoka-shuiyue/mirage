import type { BrowserElementPickChange, BrowserPageToolInput, BrowserPickedElement } from '@proma/shared'
import { browserReviewPageKey, readBrowserReviewElement } from './browser-review'

type CdpCommand = (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>

interface ActivePick {
  requestId: string
  page: string
  sourceUrl?: string
  stage: 'starting' | 'picking' | 'reading' | 'selected'
}

const highlightConfig = {
  showInfo: false,
  contentColor: { r: 99, g: 96, b: 225, a: 0.16 },
  borderColor: { r: 99, g: 96, b: 225, a: 0.95 },
}

const selectorToken = /^[a-zA-Z_][a-zA-Z0-9_-]{0,59}$/
const editableTags = new Set(['input', 'textarea', 'select'])
const editableRoles = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton'])

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined
}

function cleanText(value: unknown, limit: number): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\s\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim().slice(0, limit)
}

export function describeBrowserFeedbackPage(value: string, localPreview: boolean): string {
  const url = URL.parse(value)
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return ''
  if (localPreview) {
    const relative = url.pathname.split('/').slice(2).join('/')
    try {
      return `本地预览 · ${cleanText(decodeURIComponent(relative), 220) || 'HTML'}`
    } catch {
      return `本地预览 · ${cleanText(relative, 220) || 'HTML'}`
    }
  }
  return cleanText(`${url.origin}${url.pathname}`, 220)
}

async function describeElement(send: CdpCommand, backendNodeId: number, pick: ActivePick, target: BrowserPageToolInput): Promise<BrowserPickedElement> {
  const { page, sourceUrl } = pick
  const result = await send('DOM.describeNode', { backendNodeId, depth: 0 })
  const node = record(result.node)
  const tag = cleanText(node?.localName, 50)
  if (node?.nodeType !== 1 || !selectorToken.test(tag)) throw new Error('当前节点无法用于网页反馈。')

  const attributes = new Map<string, string>()
  if (Array.isArray(node.attributes)) {
    for (let index = 0; index + 1 < node.attributes.length; index += 2) {
      const name: unknown = node.attributes[index]
      const value: unknown = node.attributes[index + 1]
      if (typeof name === 'string' && typeof value === 'string') attributes.set(name, value)
    }
  }
  const url = sourceUrl ? URL.parse(sourceUrl) : null
  const privateParts = url ? [url.username, url.password, ...url.searchParams.values(), url.hash.slice(1)] : []
  if (url && url.hostname === '127.0.0.1') privateParts.push(url.pathname.split('/')[1] ?? '')
  const containsPrivatePart = (value: string) => privateParts.some(part => part.length > 0 && (part === value || (part.length >= 4 && value.includes(part))))
  const safeToken = (value: string) => selectorToken.test(value) && !containsPrivatePart(value) && !/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/i.test(value)
  const id = attributes.get('id') ?? ''
  const classes = (attributes.get('class') ?? '').split(/\s+/).filter(safeToken).slice(0, 2)
  const selector = safeToken(id) ? `${tag}#${id}` : [tag, ...classes].join('.')
  const element: BrowserPickedElement = { page, selector }
  if (sourceUrl) {
    const { anchor, sensitive } = await readBrowserReviewElement(send, backendNodeId, browserReviewPageKey(target, sourceUrl))
    element.anchor = anchor
    if (sensitive) return element
  }
  if (editableTags.has(tag) || attributes.has('contenteditable')) return element

  // 辅助树仅用于可见名称。输入值、URL 参数和原始 DOM 均不进入草稿。
  const { nodes } = await send('Accessibility.getPartialAXTree', { backendNodeId, fetchRelatives: false }).catch(() => ({ nodes: [] }))
  if (!Array.isArray(nodes)) return element
  const axNode = nodes.map(record).find(candidate => candidate?.backendDOMNodeId === backendNodeId)
  const role = cleanText(record(axNode?.role)?.value, 40)
  const editable = Array.isArray(axNode?.properties) && axNode.properties.some(property => record(property)?.name === 'editable')
  if (axNode?.ignored || editableRoles.has(role) || editable) return element
  const label = cleanText(record(axNode?.name)?.value, 110)
  return label && !containsPrivatePart(label) && !/[?&][^\s=]+=|https?:\/\/127\.0\.0\.1[:/]/i.test(label) ? { ...element, label } : element
}

/** 使用原生 Chromium 点选，不向页面合成点击。定位只读当前隔离世界的元素几何信息。 */
export class BrowserElementPicker {
  private current: ActivePick | null = null
  private tail: Promise<void> = Promise.resolve()

  constructor(
    private readonly target: BrowserPageToolInput,
    private readonly send: CdpCommand,
    private readonly report: (change: BrowserElementPickChange) => void,
    private readonly focus: () => void,
  ) {}

  get isPicking(): boolean {
    return this.current !== null && this.current.stage !== 'selected'
  }

  private enqueue(action: () => Promise<void>): Promise<void> {
    const next = this.tail.then(action)
    this.tail = next.catch(() => undefined)
    return next
  }

  private setMode(mode: 'searchForNode' | 'none'): Promise<Record<string, unknown>> {
    return this.send('Overlay.setInspectMode', { mode, highlightConfig })
  }

  private async clearOverlay(): Promise<void> {
    await this.setMode('none').catch(() => undefined)
    await this.send('Overlay.hideHighlight').catch(() => undefined)
  }

  start(requestId: string, page: string, sourceUrl?: string): Promise<void> {
    void this.cancel()
    const pick: ActivePick = { requestId, page, sourceUrl, stage: 'starting' }
    this.current = pick
    return this.enqueue(async () => {
      if (this.current !== pick) return
      try {
        await this.send('DOM.enable')
        await this.send('Overlay.enable')
        if (this.current !== pick) return
        pick.stage = 'picking'
        await this.setMode('searchForNode')
        if (this.current === pick && pick.stage === 'picking') this.focus()
      } catch (error) {
        if (this.current !== pick) return
        this.current = null
        await this.clearOverlay()
        throw error
      }
    })
  }

  cancel(requestId?: string): Promise<void> {
    const pick = this.current
    if (!pick || (requestId !== undefined && requestId !== pick.requestId)) return this.tail
    this.current = null
    this.report({ ...this.target, requestId: pick.requestId, status: 'cancelled' })
    return this.enqueue(() => this.clearOverlay())
  }

  handleMessage(method: string, params: Record<string, unknown>): void {
    const pick = this.current
    if (!pick || pick.stage !== 'picking') return
    if (method === 'Overlay.inspectModeCanceled') {
      void this.cancel(pick.requestId)
      return
    }
    const backendNodeId = params.backendNodeId
    if (method !== 'Overlay.inspectNodeRequested' || typeof backendNodeId !== 'number' || !Number.isSafeInteger(backendNodeId) || backendNodeId <= 0) return

    pick.stage = 'reading'
    void this.enqueue(async () => {
      if (this.current !== pick) return
      try {
        await this.setMode('none')
        if (this.current !== pick) return
        const element = await describeElement(this.send, backendNodeId, pick, this.target)
        if (this.current !== pick) return
        await this.send('Overlay.highlightNode', { highlightConfig, backendNodeId }).catch(() => undefined)
        if (this.current !== pick) return
        pick.stage = 'selected'
        this.report({ ...this.target, requestId: pick.requestId, status: 'selected', element })
      } catch {
        if (this.current !== pick) return
        this.current = null
        this.report({ ...this.target, requestId: pick.requestId, status: 'failed' })
        await this.clearOverlay()
      }
    })
  }
}
