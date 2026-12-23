import * as React from 'react'
import { atom, useAtomValue } from 'jotai'
import { liveMessagesMapAtom } from '@/atoms/agent-atoms'
import type { AppMode } from '@/atoms/app-mode'

/** 只在空白主会话展示用量日历。保持编辑器在原来的兄弟节点位置。 */
export function useWelcomeHome(mode: AppMode, id: string, empty: boolean, sending: boolean) {
  const column = React.useRef<HTMLDivElement>(null)
  const origin = React.useRef<{ id: string; top: number } | null>(null)
  const eligible = React.useMemo(() => atom(get =>
    empty && (mode === 'chat' || !get(liveMessagesMapAtom).get(id)?.length)
  ), [mode, id, empty])
  const home = useAtomValue(eligible)

  React.useLayoutEffect(() => {
    const root = column.current
    const input = root?.querySelector<HTMLElement>(':scope > [data-input-mode]')
    if (!root || !input || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      origin.current = null
      return
    }
    if (home) {
      const remember = (): void => { origin.current = { id, top: input.getBoundingClientRect().top } }
      remember()
      const observer = new ResizeObserver(remember)
      observer.observe(root)
      for (const child of root.children) observer.observe(child)
      root.addEventListener('scroll', remember, { passive: true })
      return () => {
        observer.disconnect()
        root.removeEventListener('scroll', remember)
      }
    }
    const previous = origin.current
    origin.current = null
    if (!sending || previous?.id !== id) return
    const delta = previous.top - input.getBoundingClientRect().top
    if (delta >= -12 || previous.top < 0) return
    const move = input.animate([{ translate: `0 ${delta}px` }, { translate: '0 0' }], {
      duration: 285, easing: 'cubic-bezier(.22,.76,.28,1)',
    })
    return () => move.cancel()
  }, [home, id, sending])

  return { column, home }
}
