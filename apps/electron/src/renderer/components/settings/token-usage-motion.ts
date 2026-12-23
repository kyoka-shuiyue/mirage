import * as React from 'react'

/** 用真实绘图区宽度决定日期间隔。只在可显示的标签数变化时更新。 */
export function useTickCount(group: React.RefObject<HTMLDivElement>): number {
  const [count, setCount] = React.useState(6)
  React.useEffect(() => {
    const element = group.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setCount(Math.max(2, Math.min(7, Math.floor(entry.contentRect.width / 56))))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [group])
  return count
}
