import * as React from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import type { BrowserFindDirection, BrowserFindResult, BrowserPageToolInput } from '@proma/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface BrowserFindBarProps {
  page: BrowserPageToolInput
  url: string
  loading: boolean
  onClose: () => void
}

export function BrowserFindBar({ page, url, loading, onClose }: BrowserFindBarProps): React.ReactElement {
  const [text, setText] = React.useState('')
  const [result, setResult] = React.useState<BrowserFindResult | null>(null)
  const [failed, setFailed] = React.useState(false)
  const revision = React.useRef(0)
  const submitted = React.useRef('')
  const debounce = React.useRef<number | undefined>(undefined)
  const { sessionId, tabId } = page
  const query = text.trim()

  const find = React.useCallback((value: string, direction: BrowserFindDirection) => {
    window.clearTimeout(debounce.current)
    const current = ++revision.current
    submitted.current = value
    setFailed(false)
    void window.electronAPI.findInAgentBrowserPage({ sessionId, tabId, text: value, direction })
      .then(response => {
        if (revision.current === current) setResult(response)
      })
      .catch(() => {
        if (revision.current === current) {
          setResult(null)
          setFailed(true)
        }
      })
  }, [sessionId, tabId])

  React.useEffect(() => {
    revision.current++
    submitted.current = ''
    setResult(null)
    setFailed(false)
    if (loading) return
    if (!query) {
      find('', 'start')
      return
    }
    debounce.current = window.setTimeout(() => find(query, 'start'), 135)
    return () => window.clearTimeout(debounce.current)
  }, [query, url, loading, find])

  React.useEffect(() => () => {
    revision.current++
    window.clearTimeout(debounce.current)
    void window.electronAPI.findInAgentBrowserPage({ sessionId, tabId, text: '', direction: 'start' }).catch(() => undefined)
  }, [sessionId, tabId])

  const move = (direction: BrowserFindDirection): void => {
    if (!query || loading) return
    find(query, submitted.current === query && !failed ? direction : 'start')
  }
  const status = failed ? '查找失败'
    : !query ? '' : loading ? '页面加载中' : result ? (result.matches > 0 ? `${result.activeMatchOrdinal} / ${result.matches}` : '无匹配') : '查找中'

  return (
    <div
      role="search"
      aria-label="页内查找"
      className="flex h-9 min-w-0 shrink-0 items-center gap-1 border-b border-border/70 bg-background/70 px-1.5"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          autoFocus
          value={text}
          maxLength={256}
          aria-label="在当前网页查找"
          placeholder="在当前网页查找"
          className="h-7 rounded-md bg-background pl-7 text-xs"
          onChange={(event) => {
            const value = event.target.value
            if (value.trim() !== query) revision.current++
            setText(value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              move(event.shiftKey ? 'previous' : 'next')
            }
          }}
        />
      </div>
      <span role="status" className="shrink-0 whitespace-nowrap px-1 text-xs tabular-nums text-muted-foreground">{status}</span>
      <Button variant="ghost" size="icon" type="button" aria-label="上一个匹配" className="size-6 shrink-0" disabled={!query || loading} onClick={() => move('previous')}><ChevronUp className="size-4" /></Button>
      <Button variant="ghost" size="icon" type="button" aria-label="下一个匹配" className="size-6 shrink-0" disabled={!query || loading} onClick={() => move('next')}><ChevronDown className="size-4" /></Button>
      <Button variant="ghost" size="icon" type="button" aria-label="关闭查找" className="size-6 shrink-0" onClick={onClose}><X className="size-4" /></Button>
    </div>
  )
}
