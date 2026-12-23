/**
 * InputToolbarOverflow - 输入框底部工具栏的响应式折叠容器
 *
 * 当容器宽度不足以容纳所有工具按钮时，按尾部优先顺序把多余按钮
 * 折叠进右上角的「更多」Popover，避免按钮被挤压堆叠。
 *
 * 关键设计：
 * - 每个 item 在任意时刻只挂载一次（要么在主行，要么在 Popover 内），
 *   避免有 IPC 订阅 / useEffect 副作用的按钮被双重挂载。
 * - 首帧直接渲染全部 items 用于测量宽度，下一帧根据容器宽度计算可见数。
 *   宽度不足时，跨边界的按钮会从主行迁移到 Popover（unmount → remount，
 *   开销可接受，且仅在用户调整窗口尺寸的边界点发生）。
 * - ResizeObserver 同时监听容器宽度和主行内每个 item 的宽度变化
 *   （例如 ModelSelector 切换模型后宽度会变）。
 */

import * as React from 'react'
import { MoreHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { inputToolbarButtonClass } from './input-toolbar-styles'

export interface ToolbarItem {
  /** 唯一标识 */
  key: string
  /** 固定在主行、按宽度折叠（默认），或只放在「更多」中。 */
  placement?: 'pinned' | 'menu'
  /** 行内渲染的节点（建议是 36px 圆角矩形按钮或带文本的紧凑按钮） */
  node: React.ReactNode
}

interface InputToolbarOverflowProps {
  /** 左侧按钮列表，按从左到右顺序，靠右的优先进溢出菜单 */
  items: ToolbarItem[]
  /** 右侧固定的模型选择区。 */
  models?: React.ReactNode
  /** 右侧固定区（如发送 / 停止按钮），不参与折叠 */
  trailing?: React.ReactNode
  /** 收进更多菜单的简短帮助，不占用输入框占位文案。 */
  help?: React.ReactNode
  /** 按钮间距（px），与外部 gap-1.5 (0.375rem) 对应 */
  gapPx?: number
  /** 「更多」按钮宽度（px） */
  moreButtonPx?: number
  /** 容器额外 className */
  className?: string
}

const DEFAULT_GAP_PX = 6
const DEFAULT_MORE_BUTTON_PX = 32

export function InputToolbarOverflow({
  items,
  models,
  trailing,
  help,
  gapPx = DEFAULT_GAP_PX,
  moreButtonPx = DEFAULT_MORE_BUTTON_PX,
  className,
}: InputToolbarOverflowProps): React.ReactElement {
  const containerRef = React.useRef<HTMLDivElement>(null)
  const itemRefs = React.useRef<Map<string, HTMLDivElement>>(new Map())
  const [containerWidth, setContainerWidth] = React.useState(0)
  const [itemWidths, setItemWidths] = React.useState<Record<string, number>>({})
  const [popoverOpen, setPopoverOpen] = React.useState(false)
  const pinnedItems = items.filter(item => item.placement === 'pinned')
  const inlineItems = React.useMemo(() => items.filter((item) => !item.placement), [items])
  const menuItems = items.filter((item) => item.placement === 'menu')
  // 更多入口紧跟行内工具，提前扣除常驻菜单所需的空间。
  const needsMore = Boolean(help) || menuItems.length > 0

  // 容器宽度监听
  React.useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    setContainerWidth(el.getBoundingClientRect().width)

    let raf = 0
    const observer = new ResizeObserver((entries) => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const entry = entries[0]
        if (entry) setContainerWidth(entry.contentRect.width)
      })
    })
    observer.observe(el)
    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [])

  // 监听主行内每个 item 的实际宽度（覆盖 ModelSelector 等动态宽度场景）
  const readWidths = React.useCallback((): void => {
    setItemWidths((prev) => {
      const next: Record<string, number> = { ...prev }
      let changed = false
      for (const [key, el] of itemRefs.current.entries()) {
        const w = el.getBoundingClientRect().width
        if (w <= 0) continue
        if (next[key] === undefined || Math.abs(next[key]! - w) > 0.5) {
          next[key] = w
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [])

  /**
   * 计算可见数量：依次累加 item 宽度直到超出容器，
   * 再为「更多」按钮预留空间倒推出最终能放下的 item 数。
   * 缺失测量数据时返回 items.length，让所有 item 先显示再测量。
   */
  const visibleCount = React.useMemo(() => {
    if (containerWidth === 0) return inlineItems.length
    if (!inlineItems.every((it) => itemWidths[it.key] !== undefined)) return inlineItems.length

    let total = needsMore ? moreButtonPx + gapPx : 0
    for (let i = 0; i < inlineItems.length; i++) {
      const w = itemWidths[inlineItems[i]!.key]!
      const next = total + w + (i > 0 ? gapPx : 0)
      if (next > containerWidth) {
        if (needsMore) return i
        const reserved = moreButtonPx + gapPx
        let fit = i
        let acc = total
        while (fit > 0 && acc + reserved > containerWidth) {
          fit -= 1
          const fitW = itemWidths[inlineItems[fit]!.key]!
          acc -= fitW + (fit > 0 ? gapPx : 0)
        }
        return Math.max(0, fit)
      }
      total = next
    }
    return inlineItems.length
  }, [containerWidth, itemWidths, inlineItems, gapPx, moreButtonPx, needsMore])

  const visibleItems = inlineItems.slice(0, visibleCount)
  const overflowItems = [...inlineItems.slice(visibleCount), ...menuItems]
  const hasOverflow = overflowItems.length > 0

  // 按钮从「更多」回到主行后是新的 DOM 节点，需要重新观察真实宽度。
  const visibleKeysSignature = visibleItems.map((item) => item.key).join('|')
  React.useLayoutEffect(() => {
    readWidths()
    let raf = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(readWidths)
    })
    for (const el of itemRefs.current.values()) {
      observer.observe(el)
    }
    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [visibleKeysSignature, readWidths])

  const setItemRef = (key: string) => (el: HTMLDivElement | null): void => {
    if (el) itemRefs.current.set(key, el)
    else itemRefs.current.delete(key)
  }

  const more = (hasOverflow || help) && (
    <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={cn(inputToolbarButtonClass, 'composer-tools-trigger')}
              aria-label="更多工具"
            >
              <MoreHorizontal className="size-5" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="top">
          <p>更多</p>
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        side="top"
        align="end"
        className="w-auto max-w-[calc(100vw-1.5rem)] p-1.5"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {overflowItems.map((it) => (
            <div key={it.key} className="shrink-0 flex items-center">
              {it.node}
            </div>
          ))}
        </div>
        {help && <div className={cn('max-w-64 px-2 py-2 text-xs leading-6 text-muted-foreground', hasOverflow && 'mt-1 border-t border-border/50')}>{help}</div>}
      </PopoverContent>
    </Popover>
  )

  return (
    <div className={cn('input-toolbar', className)}>
      <div className="input-toolbar-row flex min-h-12 items-center gap-1.5 px-2 py-1">
        {pinnedItems.map((item) => (
          <div key={item.key} className="flex shrink-0 items-center">{item.node}</div>
        ))}
        <div
          ref={containerRef}
          className="flex flex-1 items-center overflow-hidden"
          style={{ gap: gapPx, minWidth: needsMore || hasOverflow ? moreButtonPx : 0 }}
        >
          {visibleItems.map((it) => (
            <div key={it.key} ref={setItemRef(it.key)} className="shrink-0 flex items-center">
              {it.node}
            </div>
          ))}
          {more}
        </div>
        <div className="input-toolbar-trailing flex min-w-0 items-center gap-1.5">
          {models}
          {trailing}
        </div>
      </div>
    </div>
  )
}
