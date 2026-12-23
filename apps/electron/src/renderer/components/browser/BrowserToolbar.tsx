import * as React from 'react'
import { Camera, Check, ChevronLeft, ChevronRight, Ellipsis, ExternalLink, Globe, Link2, LoaderCircle, Minus, Plus, RotateCw, Search, Square } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { BROWSER_PAGE_ZOOM_STEPS } from '@proma/shared'
import type { BrowserPageZoomAction, BrowserViewState } from '@proma/shared'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { copyTextToClipboard } from '@/lib/clipboard'
import { cn } from '@/lib/utils'
import { BrowserFindBar } from './BrowserFindBar'
import { resolveExternalBrowserUrl } from './browser-external-url'
import './browser-toolbar.css'

interface ToolButtonProps {
  icon: LucideIcon
  label: string
  text?: string
  disabled?: boolean
  pressed?: boolean
  buttonRef?: React.Ref<HTMLButtonElement>
  className?: string
  onClick: () => void
}

function ToolButton({ icon: Icon, label, text, disabled, pressed, buttonRef, className, onClick }: ToolButtonProps): React.ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          ref={buttonRef}
          type="button"
          variant="ghost"
          aria-label={label}
          aria-pressed={pressed}
          disabled={disabled}
          onClick={onClick}
          className={cn('h-7 min-w-7 shrink-0 gap-1.5 rounded-md px-1.5 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-1', pressed && 'bg-primary/10 text-primary', className)}
        >
          <Icon className="size-4 shrink-0" aria-hidden="true" />
          {text && <span className="browser-toolbar-label" aria-hidden="true">{text}</span>}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  )
}

interface BrowserToolbarProps {
  sessionId: string
  tabId: string
  state: BrowserViewState | null
  disabled: boolean
}

export function BrowserToolbar({ sessionId, tabId, state, disabled }: BrowserToolbarProps): React.ReactElement {
  const selectedTab = state?.tabs.find(tab => tab.tabId === tabId)
  const pageUrl = selectedTab?.url ?? ''
  const [address, setAddress] = React.useState(pageUrl)
  const [toolsOpen, setToolsOpen] = React.useState(false)
  const [findOpen, setFindOpen] = React.useState(false)
  const [copyState, setCopyState] = React.useState<'link' | 'image' | null>(null)
  const [capturing, setCapturing] = React.useState(false)
  const [operationError, setOperationError] = React.useState('')
  const copyTimer = React.useRef<number | undefined>(undefined)
  const findButton = React.useRef<HTMLButtonElement>(null)
  const toolsButton = React.useRef<HTMLButtonElement>(null)
  const page = { sessionId, tabId }

  React.useEffect(() => {
    setAddress(pageUrl)
    setOperationError('')
    setCopyState(null)
  }, [pageUrl])
  React.useEffect(() => () => window.clearTimeout(copyTimer.current), [])

  const active = state?.activeTabId === tabId
  const loading = selectedTab?.loading === true
  const navigationDisabled = disabled || !selectedTab
  const canGoBack = selectedTab?.canGoBack ?? (active && state?.canGoBack)
  const canGoForward = selectedTab?.canGoForward ?? (active && state?.canGoForward)
  const toolsDisabled = disabled || !selectedTab || !pageUrl || pageUrl === 'about:blank'
  const externalUrl = resolveExternalBrowserUrl(address)
  const copyUrl = resolveExternalBrowserUrl(pageUrl)
  const zoom = selectedTab?.zoomPercent ?? 100
  const backgroundRun = state?.executionSource === 'automation' || state?.executionSource === 'delegation'

  const run = (action: () => Promise<unknown>, message: string): void => {
    setOperationError('')
    void action().catch(error => {
      console.error(`[受管浏览器] ${message}`, error)
      setOperationError(message)
    })
  }
  const markCopied = (kind: 'link' | 'image'): void => {
    window.clearTimeout(copyTimer.current)
    setCopyState(kind)
    copyTimer.current = window.setTimeout(() => setCopyState(null), 1600)
  }
  const copyScreenshot = (): void => {
    setCapturing(true)
    run(async () => {
      try {
        await window.electronAPI.copyAgentBrowserPageScreenshot(page)
        markCopied('image')
      } finally {
        setCapturing(false)
      }
    }, '网页截图失败，请等页面加载后重试。')
  }
  const changeZoom = (action: BrowserPageZoomAction): void => {
    run(() => window.electronAPI.changeAgentBrowserPageZoom({ ...page, action }), '网页缩放失败，请重试。')
  }
  const closeFind = (): void => {
    setFindOpen(false)
    const trigger = findButton.current ?? toolsButton.current
    trigger?.focus()
  }

  return (
    <Collapsible open={toolsOpen} onOpenChange={setToolsOpen} className="browser-toolbar shrink-0">
      <div className="flex h-11 min-w-0 items-center gap-1.5 border-b border-border/60 bg-background/80 px-2">
        <div role="group" aria-label="网页导航" className="browser-toolbar-navigation flex shrink-0 items-center">
          <ToolButton icon={ChevronLeft} label="后退" disabled={navigationDisabled || !canGoBack} onClick={() => run(() => window.electronAPI.goBackAgentBrowser(sessionId, tabId), '无法后退。')} />
          <ToolButton icon={ChevronRight} label="前进" disabled={navigationDisabled || !canGoForward} onClick={() => run(() => window.electronAPI.goForwardAgentBrowser(sessionId, tabId), '无法前进。')} />
        </div>
        <form
          className="relative min-w-0 flex-1"
          onSubmit={(event) => {
            event.preventDefault()
            const url = address.trim()
            if (!navigationDisabled && url) run(() => window.electronAPI.navigateAgentBrowser({ ...page, url }), '无法打开该网页，请检查地址后重试。')
          }}
        >
          {loading
            ? <LoaderCircle className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 animate-spin text-primary motion-reduce:animate-none" aria-label="正在加载" />
            : <Globe className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />}
          <Input
            value={address}
            disabled={navigationDisabled}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="输入网址或搜索内容"
            className="h-8 rounded-lg border-border/70 bg-background pl-7 pr-2 text-xs text-foreground focus-visible:ring-1"
            aria-label="浏览器地址"
          />
        </form>
        <ToolButton
          icon={ExternalLink}
          label="通过默认浏览器打开"
          text="默认浏览器"
          disabled={navigationDisabled || !externalUrl}
          className="browser-toolbar-external h-8 gap-1.5 rounded-lg border border-border/70 bg-muted/35 px-2 text-foreground hover:bg-muted/65"
          onClick={() => {
            if (externalUrl) run(() => window.electronAPI.openExternal(externalUrl), '默认浏览器打开失败。')
          }}
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <CollapsibleTrigger asChild>
              <Button ref={toolsButton} variant="ghost" type="button" size="icon" disabled={disabled} aria-label="网页工具" className="size-7 shrink-0 text-muted-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground">
                <Ellipsis className="size-4" aria-hidden="true" />
              </Button>
            </CollapsibleTrigger>
          </TooltipTrigger>
          <TooltipContent side="top">网页工具</TooltipContent>
        </Tooltip>
        {backgroundRun && (
          <ToolButton
            icon={Square}
            label="停止当前后台 Agent"
            className="text-amber-600 dark:text-amber-400"
            onClick={() => run(() => window.electronAPI.stopAgent(sessionId), '停止后台 Agent 失败。')}
          />
        )}
      </div>
      <CollapsibleContent>
        <div className="browser-toolbar-tools flex min-h-9 min-w-0 flex-wrap items-center justify-between gap-1 border-b border-border/70 bg-muted/30 px-2 py-0.5">
          <div role="group" aria-label="页面工具" className="flex items-center gap-0.5">
            <ToolButton icon={RotateCw} label="刷新网页" text="刷新" disabled={navigationDisabled} onClick={() => run(() => window.electronAPI.reloadAgentBrowser(sessionId, tabId), '无法刷新网页。')} />
            <ToolButton icon={Search} label="页内查找" text="查找" buttonRef={findButton} disabled={toolsDisabled} pressed={findOpen} onClick={findOpen ? closeFind : () => setFindOpen(true)} />
            <ToolButton
              icon={copyState === 'link' ? Check : Link2}
              label="复制网页地址"
              text="复制地址"
              disabled={toolsDisabled || !copyUrl}
              onClick={() => {
                if (copyUrl) run(async () => { await copyTextToClipboard(copyUrl); markCopied('link') }, '复制网页地址失败。')
              }}
            />
            <ToolButton
              icon={copyState === 'image' ? Check : capturing ? LoaderCircle : Camera}
              label="复制网页截图"
              text="截图"
              disabled={toolsDisabled || loading || capturing}
              className={capturing ? '[&_svg]:animate-spin motion-reduce:[&_svg]:animate-none' : undefined}
              onClick={copyScreenshot}
            />
          </div>
          <div role="group" aria-label="页面缩放" className="flex shrink-0 items-center rounded-md border border-border/70 bg-background/75">
            <ToolButton icon={Minus} label="缩小网页" className="h-6 min-w-6 px-1" disabled={toolsDisabled || zoom <= BROWSER_PAGE_ZOOM_STEPS[0]} onClick={() => changeZoom('out')} />
            <Button
              type="button"
              variant="ghost"
              disabled={toolsDisabled || zoom === 100}
              onClick={() => changeZoom('reset')}
              aria-label={`当前缩放 ${zoom}%，重置网页缩放`}
              className="h-6 min-w-10 rounded-sm border-x border-border/50 px-1 text-xs tabular-nums text-foreground/80 disabled:opacity-100"
            >
              {zoom}%
            </Button>
            <ToolButton icon={Plus} label="放大网页" className="h-6 min-w-6 px-1" disabled={toolsDisabled || zoom >= BROWSER_PAGE_ZOOM_STEPS.at(-1)!} onClick={() => changeZoom('in')} />
          </div>
        </div>
      </CollapsibleContent>
      <span role="status" className="sr-only">{copyState === 'image' ? '网页截图已复制' : copyState === 'link' ? '网页地址已复制' : ''}</span>
      {findOpen && <BrowserFindBar page={page} url={pageUrl} loading={loading} onClose={closeFind} />}
      {operationError && (
        <div role="alert" className="flex items-center justify-between gap-2 border-b border-destructive/25 bg-destructive/5 px-2 py-1.5 text-xs text-destructive">
          <span>{operationError}</span>
          <Button type="button" variant="ghost" size="icon" className="size-6 shrink-0" aria-label="关闭浏览器提示" onClick={() => setOperationError('')}><span aria-hidden="true">×</span></Button>
        </div>
      )}
    </Collapsible>
  )
}
