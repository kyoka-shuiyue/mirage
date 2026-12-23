import { basename, resolve } from 'node:path'

interface BrowserResult {
  toolName: string
  details?: unknown
  isError?: boolean
}

interface Page {
  written: number
  pending?: 'view' | 'action' | 'failed'
  actionTab?: string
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
  private readonly previews = new Map<string, string>()
  private readonly tabs = new Map<string, Visit>()
  private agentTab = ''
  private revision = 0
  private assets = 0

  constructor(private readonly cwd: string) {}

  reset(): void {
    this.pages.clear()
    this.previews.clear()
    this.tabs.clear()
    this.agentTab = ''
    this.revision = this.assets = 0
  }

  write(file: string): void {
    if (html.test(file)) this.pages.set(file, { written: ++this.revision, pending: 'view' })
    // 无法从写入事件推断依赖图，样式和矢量资源合并为一次页面检查。
    else if (/\.(?:css|scss|sass|less|svg)$/i.test(file)) this.assets = ++this.revision
  }

  private path(file: string): string {
    const path = resolve(this.cwd, file)
    return process.platform === 'win32' ? path.toLowerCase() : path
  }

  private match(address: string): string | undefined {
    const preview = this.previews.get(address)
    if (preview) return preview
    // 本地开发服务按项目相对路径匹配。未知的受管预览不能只凭文件名推断归属。
    let route: string
    try { route = decodeURIComponent(new URL(address).pathname.slice(1)) } catch { return }
    if (/^[0-9a-f-]{36}\//i.test(route) || route.includes('\\') || route.startsWith('/')
      || route.split('/').includes('..') || /^[a-z]:/i.test(route)) return
    if (!route || route.endsWith('/')) {
      const index = this.path(route + 'index.html')
      return this.pages.has(index) ? index : this.path(route + 'index.htm')
    }
    return this.path(route)
  }

  record({ toolName, details, isError }: BrowserResult, args: Record<string, unknown>): void {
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
    if (!address) {
      // 旧版裸截图只有单个候选且从未绑定标签时才兼容；显式外站、空白页始终忽略。
      if (toolName === 'BrowserScreenshot' && raw == null && !tab && !this.tabs.size && !this.previews.size
        && this.pages.size === 1 && !failed) {
        const [page] = this.pages.values()
        if (page?.pending === 'view') {
          page.pending = undefined
          this.assets = 0
        }
      }
      if (navigation || preview || typeof raw === 'string') this.tabs.set(tab, { address: '', loaded: this.revision })
      return
    }
    const previous = this.tabs.get(tab)
    // BrowserPreviewOpen 在同标签同地址会复用现有文档；只有重新导航才证明重新加载。
    const loaded = !navigation && previous?.address === address ? previous.loaded : this.revision
    this.tabs.set(tab, { address, loaded })
    if (preview) {
      if (typeof args.path === 'string' && args.path) {
        const entry = basename(address).toLowerCase() === 'index.htm' ? 'index.htm' : 'index.html'
        this.previews.set(address, this.path(html.test(args.path) ? args.path : resolve(this.cwd, args.path, entry)))
      }
      return
    }
    const dom = toolName === 'BrowserDomAction'
    const action = actions.has(toolName) || (dom && (args.action === 'click' || args.action === 'fill'))
    if (!action && !checks.has(toolName) && !(dom && args.action === 'inspect')) return
    const file = this.match(address)
    if (!file) return
    const page = this.pages.get(file)
    if (!page && this.pages.size) return
    if (loaded < (page?.written ?? 0) || loaded < this.assets) return
    if (page?.actionTab && page.actionTab !== tab) return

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
  }

  hasPending(): boolean {
    return this.assets > 0 || [...this.pages.values()].some(page => page.pending)
  }

  gap(): { key: string; message: string } | undefined {
    const pending = [...this.pages.values()].filter(page => page.pending)
    if (!pending.length && !this.assets) return
    const key = JSON.stringify(['page', this.assets, ...pending.map(page => [page.written, page.pending])])
    if (pending.some(page => page.pending === 'failed')) {
      return { key, message: '页面检查尚未确认预期结果。优先查看当前状态并说明差异，不重复触发已有操作。' }
    }
    if (pending.some(page => page.pending === 'action')) {
      return { key, message: '页面操作后还没看到结果。可只读核对当前画面或状态，不重复点击或提交。' }
    }
    return { key, message: '尚未看到最新页面的实际使用结果。优先核对交付版本的关键画面或行为。' }
  }
}
