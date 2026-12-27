import { basename, resolve } from 'node:path'

interface BrowserResult {
  toolName: string
  details?: unknown
  isError?: boolean
  visibleImage?: boolean
}

interface Page {
  written: number
  pending?: 'view' | 'action' | 'failed' | 'uniform'
  actionTab?: string
  canvas?: { address: string; generation?: number; reset: boolean }
}

interface Visit {
  address: string
  loaded: number
}

const actions = new Set(['BrowserAct', 'BrowserClick', 'BrowserFill', 'BrowserPress', 'BrowserDrag', 'BrowserSelectOption'])
const checks = new Set(['BrowserScreenshot', 'BrowserObserve', 'BrowserExtract', 'BrowserWaitFor'])
const html = /\.html?$/i

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function localAddress(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return
    return url.origin + url.pathname
  } catch { return }
}

/** 本轮页面检查的线索，不能据此断言渲染正确。路径和预览地址只在内存内匹配。 */
export class PageEvidence {
  private readonly pages = new Map<string, Page>()
  private readonly previews = new Map<string, { file: string; tab: string; loaded: number }>()
  private readonly tabs = new Map<string, Visit>()
  private agentTab = ''
  private revision = 0
  private assets = 0
  private scripts = 0
  lastViewed?: string
  stalePreview = false

  constructor(private readonly cwd: string) {}

  reset(): void {
    this.pages.clear()
    this.previews.clear()
    this.tabs.clear()
    this.agentTab = ''
    this.revision = this.assets = this.scripts = 0
    this.lastViewed = undefined
    this.stalePreview = false
  }

  write(file: string): void {
    if (html.test(file)) this.pages.set(file, { written: ++this.revision, pending: 'view' })
    // 无法从写入事件推断依赖图，样式和矢量资源合并为一次页面检查。
    else if (/\.(?:css|scss|sass|less|svg)$/i.test(file)) this.assets = ++this.revision
  }

  /** 只让旧标签的画面过期。普通脚本改动本身不要求浏览器验收。 */
  changeScript(): void {
    if (this.pages.size) this.scripts = ++this.revision
  }

  private path(file: string): string {
    const path = resolve(this.cwd, file)
    return process.platform === 'win32' ? path.toLowerCase() : path
  }

  private match(address: string): string | undefined {
    const preview = this.previews.get(address)
    if (preview) return preview.file
    // 本地开发服务按项目相对路径匹配。未知的受管预览不能只凭文件名推断归属。
    let route: string
    try { route = decodeURIComponent(new URL(address).pathname.slice(1)) } catch { return }
    if (/^[0-9a-f-]{36}\//i.test(route) || route.includes('\\') || route.startsWith('/')
      || route.split('/').includes('..') || /^[a-z]:/i.test(route)) return
    if (!route || route.endsWith('/')) {
      const index = this.path(route + 'index.html')
      const alternate = this.path(route + 'index.htm')
      return !this.pages.has(index) && this.pages.has(alternate) ? alternate : index
    }
    return this.path(route)
  }

  /** 仅匹配当前本地版本的有效观察返回 true，供外层区分浏览器调用和成果检查。 */
  record({ toolName, details, isError, visibleImage }: BrowserResult, args: Record<string, unknown>): true | undefined {
    this.lastViewed = undefined
    this.stalePreview = false
    if (!toolName.startsWith('Browser') || isError) return
    const data = object(details)
    const state = object(data?.state) ?? data
    const wait = object(data?.wait)
    const result = object(data?.result)
    const failed = data?.ok === false || result?.ok === false || data?.matched === false || wait?.matched === false
    const preview = toolName === 'BrowserPreviewOpen'
    const navigation = toolName === 'BrowserNavigate' || toolName === 'BrowserNewTab'
    if (failed && (navigation || preview)) return
    if (toolName === 'BrowserScreenshot' && data?.bytes === 0) return
    // BrowserViewState.url 是用户正在看的标签，未必是这次工具操作的标签。
    if (typeof state?.agentTabId === 'string') this.agentTab = state.agentTabId
    else if (state?.agentTabId === null) this.agentTab = ''
    else if (!args.tabId && typeof data?.tabId === 'string') this.agentTab = data.tabId
    const tab = wait?.tabId ?? data?.tabId ?? args.tabId ?? this.agentTab
    if (typeof tab !== 'string') return
    const summary = Array.isArray(state?.tabs) ? state.tabs.map(object).find(item => item?.tabId === tab) : undefined
    const raw = wait?.url ?? summary?.url ?? (!state?.activeTabId || state.activeTabId === tab ? state?.url : undefined)
    const address = localAddress(raw)
    // 同一地址重载也会丢失此前的旋转、缩放状态。新的默认视角不能代替旧手势的效果。
    if (navigation || (preview && data?.previewLoaded === true)) {
      for (const page of this.pages.values()) {
        if (page.canvas && page.actionTab === tab) page.canvas.reset = true
      }
    }
    if (!address) {
      // 旧版裸截图只有单个候选且从未绑定标签时才兼容；显式外站、空白页始终忽略。
      if (toolName === 'BrowserScreenshot' && raw == null && !tab && !this.tabs.size && !this.previews.size
        && this.pages.size === 1 && !failed && !data?.uniformFrame) {
        const [page] = this.pages.values()
        if (page?.pending === 'view') {
          this.lastViewed = this.pages.keys().next().value
          page.pending = undefined
          this.assets = 0
          return true
        }
      }
      if (navigation || preview || typeof raw === 'string') this.tabs.set(tab, { address: '', loaded: this.revision })
      return
    }
    const previous = this.tabs.get(tab)
    // 复用同一标签不是重载。刷新请求本身也不是证据，须收到控制器的实际加载回执。
    const reloaded = preview && data?.previewLoaded === true
    // 第一次遇到的标签也可能是上轮打开的旧预览。复用回执无法证明它包含本轮的写入。
    const reused = preview && data?.previewLoaded === false
    const onlyObserved = !navigation && !preview && /^\/[0-9a-f-]{36}\//i.test(new URL(address).pathname)
    let loaded = this.revision
    if (!navigation && !reloaded) {
      if (previous?.address === address) loaded = previous.loaded
      else if (reused || onlyObserved) {
        const known = this.previews.get(address)
        loaded = known?.tab === tab ? known.loaded : 0
      }
    }
    this.tabs.set(tab, { address, loaded })
    if (preview) {
      if (typeof args.path === 'string' && args.path) {
        const entry = basename(address).toLowerCase() === 'index.htm' ? 'index.htm' : 'index.html'
        const file = this.path(html.test(args.path) ? args.path : resolve(this.cwd, args.path, entry))
        this.previews.set(address, { file, tab, loaded })
        const page = this.pages.get(file)
        this.stalePreview = reused && !!page && loaded < Math.max(page.written, this.assets, this.scripts)
      }
      return
    }
    const dom = toolName === 'BrowserDomAction'
    const canvas = (toolName === 'BrowserDrag' && typeof args.canvasDirection === 'string')
      || (toolName === 'BrowserScroll' && args.canvasWheel === true)
    const action = actions.has(toolName) || canvas
      || (dom && (args.action === 'click' || args.action === 'fill'))
    if (!action && !checks.has(toolName) && !(dom && args.action === 'inspect')) return
    const file = this.match(address)
    if (!file) return
    const page = this.pages.get(file)
    if (!page && this.pages.size) return
    if (loaded < Math.max(page?.written ?? 0, this.assets, this.scripts)) {
      this.stalePreview = !failed && !!page && this.previews.has(address) && checks.has(toolName)
      return
    }
    if (page?.actionTab && page.actionTab !== tab && !(canvas && page.canvas?.reset)) return

    const generation = typeof data?.documentGeneration === 'number' && Number.isSafeInteger(data.documentGeneration)
      && data.documentGeneration >= 0 ? data.documentGeneration : undefined
    if (canvas && page && !failed) {
      page.pending = 'action'
      page.actionTab = tab
      page.canvas = { address, generation, reset: false }
      return
    }
    if (page?.canvas) {
      // URL、标题、结构和工具派发成功都不能证明画布发生了预期变化。
      const pending = page.canvas
      if (toolName !== 'BrowserScreenshot' || failed || !visibleImage || pending.reset
        || !tab || address !== pending.address || generation === undefined || data?.uniformFrame === true) return
      if (pending.generation !== generation) {
        if (pending.generation !== undefined && generation > pending.generation) pending.reset = true
        return
      }
      page.canvas = undefined
    }

    if (toolName === 'BrowserScreenshot' && data?.uniformFrame === true) {
      if (page && !page.actionTab && page.pending !== 'failed') page.pending = 'uniform'
      return
    }
    if (page?.pending === 'uniform' && toolName !== 'BrowserScreenshot' && !action) return

    if (failed || (action && wait?.matched !== true)) {
      if (page) {
        page.pending = failed ? 'failed' : 'action'
        if (action) page.actionTab = tab
      }
      return
    }
    // 单独等到导航地址不提供页面内容。点击后核对预期跳转则有实际结果。
    if (toolName === 'BrowserWaitFor' && (data?.matched !== true || (args.kind === 'url' && !page?.actionTab))) return
    if ((toolName === 'BrowserExtract' || dom) && result?.ok !== true) return
    if (toolName === 'BrowserExtract' && typeof result?.text === 'string' && !result.text.trim()) return
    if (toolName === 'BrowserObserve' && Array.isArray(data?.elements) && !data.elements.length) return
    if (page) {
      page.pending = undefined
      page.actionTab = undefined
    }
    this.assets = 0
    this.lastViewed = file
    return true
  }

  hasPending(): boolean {
    return this.assets > 0 || [...this.pages.values()].some(page => page.pending)
  }

  pendingFiles(): string[] {
    return [...this.pages].filter(([, page]) => page.pending).map(([file]) => file)
  }

  get hasFailures(): boolean {
    return [...this.pages.values()].some(page => page.pending === 'failed' || page.pending === 'action' || page.pending === 'uniform')
  }

  gap(): { key: string; message: string } | undefined {
    const pending = [...this.pages.values()].filter(page => page.pending)
    if (!pending.length && !this.assets) return
    const key = JSON.stringify(['page', this.assets, ...pending.map(page => [page.written, page.pending, page.canvas?.reset])])
    if (pending.some(page => page.pending === 'failed')) {
      return { key, message: '页面检查尚未确认预期结果。优先查看当前状态并说明差异，不重复触发已有操作。' }
    }
    if (pending.some(page => page.canvas?.reset)) {
      return { key, message: '画布手势后页面已重载，无法用新首帧判断之前的效果。只在安全且必要时重新试用并截图，否则说明未确认。' }
    }
    if (pending.some(page => page.canvas)) {
      return { key, message: '画布操作后还没看到结果。用 BrowserScreenshot 核对同一标签当前画面，不能凭地址、标题或默认首帧推断手势效果。无法看图则说明限制。' }
    }
    if (pending.some(page => page.pending === 'action')) {
      return { key, message: '页面操作后还没看到结果。可只读核对当前画面或状态，不重复点击或提交。' }
    }
    if (pending.some(page => page.pending === 'uniform')) {
      return { key, message: '本地页面截图几乎单色。若应有画面，核对加载、绘制入口和运行错误，修正后复看。单色符合原意就说明依据，不必改作品。' }
    }
    return { key, message: '尚未看到最新页面的实际使用结果。再次打开可能沿用旧页面。可安全重载时用 BrowserPreviewOpen 的 refresh=true 再观察交付版本，避免重复有副作用的操作。' }
  }
}
