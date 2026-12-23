import * as React from 'react'
import { Globe } from 'lucide-react'
import type { BrowserViewLayout } from '@proma/shared'
import { watchWorkspaceSurfaces, workspaceSurfacesSuspended } from '@/lib/workspace-surfaces'
import { nextBrowserLayoutRevision } from './browser-layout-revision'

interface BrowserSlotProps {
  sessionId: string
  tabId: string
  onLayoutReady?: () => void
}

// 同一窗口可能同时显示不同会话的网页。挂载快照随每次布局发送，不传递网页内容。
const slots = new Set<{ sessionId: string; tabId: string }>()

export function BrowserSlot({ sessionId, tabId, onLayoutReady }: BrowserSlotProps): React.ReactElement {
  const ref = React.useRef<HTMLDivElement>(null)
  const readyRef = React.useRef(onLayoutReady)
  readyRef.current = onLayoutReady

  React.useLayoutEffect(() => {
    const element = ref.current
    const setLayout = (window.electronAPI as Partial<typeof window.electronAPI>).setAgentBrowserLayout
    if (!element || typeof setLayout !== 'function') return
    const slot = { sessionId, tabId }
    slots.add(slot)
    let frame = 0
    let published: BrowserViewLayout | null = null
    let ready = false
    const commit = () => {
      if (!slots.has(slot)) return
      const rect = element.getBoundingClientRect()
      // 小窗口内滚动整个布局时，不能让原生视图盖住左栏或窗口控制区。
      const clip = element.closest('[data-workspace-viewport]')?.getBoundingClientRect()
      const x = Math.max(rect.left, clip?.left ?? 0)
      const y = Math.max(rect.top, clip?.top ?? 0)
      const bounds = {
        x: Math.round(x), y: Math.round(y),
        width: Math.max(0, Math.round(Math.min(rect.right, clip?.right ?? window.innerWidth)) - Math.round(x)),
        height: Math.max(0, Math.round(Math.min(rect.bottom, clip?.bottom ?? window.innerHeight)) - Math.round(y)),
      }
      const suspended = workspaceSurfacesSuspended() || !!element.closest('[inert]')
      element.toggleAttribute('data-suspended', suspended)
      const visible = !suspended && bounds.width > 4 && bounds.height > 4
      if (published && published.visible === visible && published.preserveSessionOnHide === suspended
          && published.bounds.x === bounds.x && published.bounds.y === bounds.y
          && published.bounds.width === bounds.width && published.bounds.height === bounds.height) return
      const layout = {
        ...slot, mountedTabs: [...slots], bounds, visible, preserveSessionOnHide: suspended,
        revision: nextBrowserLayoutRevision(),
      }
      published = layout
      if (!visible) ready = false
      void setLayout(layout).then(() => {
        if (slots.has(slot) && published === layout && visible && !ready) {
          ready = true
          readyRef.current?.()
        }
      }).catch((error: unknown) => {
        if (published === layout) published = null
        console.warn('[受管浏览器] 同步网页位置失败', error)
      })
    }
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => { frame = 0; commit() })
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(element)
    const unwatch = watchWorkspaceSurfaces(commit)
    window.addEventListener('resize', schedule)
    const viewport = element.closest('[data-workspace-viewport]')
    viewport?.addEventListener('scroll', schedule)
    // 立即挂载，避免换栏时网页闪白。等宽栏互换位置不会触发 ResizeObserver，由布局另行通知。
    commit()
    return () => {
      slots.delete(slot)
      observer.disconnect()
      unwatch()
      window.removeEventListener('resize', schedule)
      viewport?.removeEventListener('scroll', schedule)
      if (frame) cancelAnimationFrame(frame)
      if ([...slots].some((other) => other.sessionId === sessionId && other.tabId === tabId)) return
      void setLayout({
        ...slot, mountedTabs: [...slots], revision: nextBrowserLayoutRevision(), visible: false,
        preserveSessionOnHide: false, bounds: { x: 0, y: 0, width: 0, height: 0 },
      }).catch(() => undefined)
    }
  }, [sessionId, tabId])

  return (
    <div ref={ref} className="proma-surface-solid flex-1 min-h-0 bg-content-area titlebar-no-drag" aria-label="受管浏览器页面">
      <div aria-hidden="true" className="browser-slot-placeholder">
        <Globe size={21} strokeWidth={1.5} />
        <span>网页已暂时隐藏</span>
      </div>
    </div>
  )
}
