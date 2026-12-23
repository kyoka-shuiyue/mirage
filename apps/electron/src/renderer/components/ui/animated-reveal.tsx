/**
 * AnimatedReveal：平滑展开 / 收起。
 *
 * 用 grid-template-rows 在 0fr ↔ 1fr 之间过渡，高度随内容自适应，无需测量；
 * 内容在首次展开时才挂载（重内容如 diff 不会随列表一起渲染），收起动画结束后卸载。
 * 减少动态效果时无过渡，收起立即卸载。
 */

import * as React from 'react'
import { cn } from '@/lib/utils'

const DURATION_MS = 320

interface AnimatedRevealProps {
  open: boolean
  children: React.ReactNode
  className?: string
}

export function AnimatedReveal({ open, children, className }: AnimatedRevealProps): React.ReactElement | null {
  const [mounted, setMounted] = React.useState(open)
  // 视觉上的展开状态：挂载后下一帧才置真，保证首次展开也有过渡
  const [shown, setShown] = React.useState(open)

  React.useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(open)
      setMounted(open)
      return
    }
    if (open) {
      setMounted(true)
      // 第二帧也要可取消，防止连点收起后又被旧帧展开。
      let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => setShown(true))
      })
      return () => cancelAnimationFrame(frame)
    }
    setShown(false)
    // transitionend 在减少动态效果或被打断时可能不触发，兜底卸载
    const timer = window.setTimeout(() => setMounted(false), DURATION_MS + 60)
    return () => window.clearTimeout(timer)
  }, [open])

  if (!mounted) return null
  return (
    <div
      className={cn(
        'grid transition-[grid-template-rows,opacity] motion-reduce:transition-none',
        shown ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        className,
      )}
      style={{ transitionDuration: `${DURATION_MS}ms`, transitionTimingFunction: 'cubic-bezier(0.22,1,0.36,1)' }}
      aria-hidden={!open}
      onTransitionEnd={event => {
        if (!open && event.target === event.currentTarget && event.propertyName === 'opacity') setMounted(false)
      }}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  )
}
