// 受管浏览器对所有 Agent 会话开放；会话来源只影响 UI 标识。

export interface BrowserViewBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface BrowserViewLayout {
  sessionId: string
  tabId?: string
  /** 同一窗口内实际挂载的网页。切换会话时由最新快照排除迟到的旧视图。 */
  mountedTabs?: Array<{ sessionId: string; tabId: string }>
  /** Renderer 全局单调递增代际；主进程忽略晚到的旧布局 IPC。 */
  revision: number
  visible: boolean
  /** overlay 临时遮挡页面时为 true；Slot 仍挂载，session 不应进入 LRU。 */
  preserveSessionOnHide?: boolean
  bounds: BrowserViewBounds
}

export type BrowserExecutionSource = 'user' | 'automation' | 'delegation'

export type BrowserTraceAction = 'navigate' | 'observe' | 'find' | 'wait' | 'click' | 'act' | 'fill' | 'press' | 'hover' | 'drag' | 'scroll' | 'extract' | 'select' | 'upload' | 'dom' | 'script' | 'screenshot' | 'tab' | 'download' | 'popup'
export type BrowserOperationStatus = 'dispatched' | 'verified' | 'failed' | 'unknown'

/** 脱敏的浏览器操作账本项；绝不含输入正文、Cookie、截图或脚本全文。 */
export interface BrowserTraceItem {
  id: string
  action: BrowserTraceAction
  summary: string
  at: number
  /** 兼容旧 UI：仅 failed/unknown 为 false。新代码应使用 status。 */
  success: boolean
  status: BrowserOperationStatus
  tabId: string
  domain: string | null
  executionSource: BrowserExecutionSource
}

export interface BrowserTabState {
  tabId: string
  url: string
  title: string
  loading: boolean
  visible: boolean
  canGoBack: boolean
  canGoForward: boolean
  trace: BrowserTraceItem[]
}

export interface BrowserTabSummary {
  tabId: string
  url: string
  title: string
  /** 分栏工具栏按实际显示的标签取导航状态，旧状态可回退到 active 投影。 */
  canGoBack?: boolean
  canGoForward?: boolean
  visible?: boolean
  /** 页面声明的 HTTP(S) favicon；未提供或加载失败时 renderer 使用默认图标。 */
  favicon?: string
  loading: boolean
  /** 当前网页的缩放百分比。 */
  zoomPercent?: number
  /** 此标签由 Agent 创建（与当前默认工作标签无关）。 */
  openedByAgent: boolean
  /** 此标签由页面 window.open / target=_blank 创建。 */
  openedByPopup: boolean
}

export interface BrowserViewState {
  sessionId: string
  /** 非用户触发时，面板可显示来源并提供停止当前 Agent run 的控制。 */
  executionSource: BrowserExecutionSource
  /** 用户在浏览器面板中查看的 tab。 */
  activeTabId: string
  /** Agent 的默认工作 tab；被用户关闭后为 null，绝不回退到用户标签。 */
  agentTabId: string | null
  tabs: BrowserTabSummary[]
  /** 当前 active tab 的投影，保留扁平字段方便工具和旧 renderer 使用。 */
  url: string
  title: string
  loading: boolean
  visible: boolean
  canGoBack: boolean
  canGoForward: boolean
  /** 脱敏的操作账本，始终代表当前会话，非单一显示标签。 */
  trace: BrowserTraceItem[]
  /** 最近一条 Agent 操作，用于用户未查看工作 tab 时的非阻断活动提示。 */
  activity: BrowserTraceItem | null
}

/** 通知 renderer 当前会话的受管浏览器已销毁。 */
export interface BrowserSessionClosed {
  sessionId: string
  closed: true
}

export type BrowserStateChange = BrowserViewState | BrowserSessionClosed

/** 原生 WebContentsView 获得用户焦点；renderer 用它同步双 Pane 焦点与工具栏目标。 */
export interface BrowserTabFocusChange {
  sessionId: string
  tabId: string
}

export interface BrowserNavigateInput {
  sessionId: string
  tabId?: string
  url: string
}

export interface BrowserPreviewOpenInput {
  sessionId: string
  path: string
  access?: import('./runtime').FileAccessOptions
}

export interface BrowserTabInput {
  sessionId: string
  tabId?: string
}

export interface BrowserPageToolInput {
  sessionId: string
  tabId: string
}

export interface BrowserElementPickInput extends BrowserPageToolInput {
  requestId: string
  enabled: boolean
}

/** 网页 CSS 像素。截图像素随设备比例和缩放变化，不能直接当作网页坐标。 */
export interface BrowserReviewViewport {
  width: number
  height: number
  scrollX: number
  scrollY: number
  pageWidth: number
  pageHeight: number
}

/** 仅供当前标签本地定位。矩形以文档左上角为原点。 */
export interface BrowserReviewAnchor {
  pageKey: string
  rect: BrowserViewBounds
  viewport: BrowserReviewViewport
  /** 元素的受限结构路径，框选可省略。 */
  locator?: string
}

/** 只在本次审阅的内存中使用，禁止写入 Agent 消息或操作记录。 */
export interface BrowserReviewSnapshot extends BrowserPageToolInput {
  page: string
  pageKey: string
  viewport: BrowserReviewViewport
  dataUrl: string
  width: number
  height: number
  capturedAt: number
}

export interface BrowserReviewRevealInput extends BrowserPageToolInput {
  anchor: BrowserReviewAnchor
  selector?: string
  label?: string
}

/** 用户点中的元素摘要。只交付可见标签和定位线索。 */
export interface BrowserPickedElement {
  page: string
  selector: string
  label?: string
  anchor?: BrowserReviewAnchor
}

export type BrowserElementPickChange = BrowserPageToolInput & { requestId: string } & (
  | { status: 'selected'; element: BrowserPickedElement }
  | { status: 'cancelled' | 'failed' }
)

export type BrowserFindDirection = 'start' | 'next' | 'previous'

export interface BrowserFindInput extends BrowserPageToolInput {
  /** 空字符串结束查找并清除高亮。 */
  text: string
  direction: BrowserFindDirection
}

export interface BrowserFindResult {
  matches: number
  activeMatchOrdinal: number
}

export const BROWSER_PAGE_ZOOM_STEPS = [50, 67, 80, 90, 100, 110, 125, 150, 175, 200] as const

export type BrowserPageZoomAction = 'out' | 'reset' | 'in'

export interface BrowserPageZoomInput extends BrowserPageToolInput {
  action: BrowserPageZoomAction
}

export interface BrowserCreateTabInput {
  sessionId: string
  url?: string
}
