import * as React from 'react'
import { useStore } from 'jotai'
import { previousWorkspaceLayoutAtom, workspaceLayoutAtom } from '@/atoms/workspace-layout'
import { resizeWorkspace, type WorkspaceLayout } from '@/lib/workspace-layout'
import { clampSize, type WorkspaceDivider as Divider } from '@/lib/workspace-geometry'
import { suspendWorkspaceSurfaces } from '@/lib/workspace-surfaces'

interface Drag {
  start: number
  before: WorkspaceLayout
  stop: () => void
  latest: number
  frame: number
}

export function WorkspaceDivider({ info }: { info: Divider }): React.ReactElement {
  const store = useStore()
  const drag = React.useRef<Drag | null>(null)
  const offset = React.useRef(0)
  const vertical = info.axis === 'x'
  const position = (event: React.PointerEvent) => vertical ? event.clientX : event.clientY
  const setSize = (size: number, before?: WorkspaceLayout) => {
    const current = store.get(workspaceLayoutAtom)
    if (!current) return
    const ratio = clampSize(size, info.min, info.max) / info.space
    const root = resizeWorkspace(current.root, info.id, ratio, info.narrow)
    if (root !== current.root) {
      if (!before) store.set(previousWorkspaceLayoutAtom, current)
      store.set(workspaceLayoutAtom, { ...current, root })
    }
  }
  const finish = (cancel: boolean) => {
    const state = drag.current
    if (!state) return
    drag.current = null
    cancelAnimationFrame(state.frame)
    if (cancel || state.latest === state.start) store.set(workspaceLayoutAtom, state.before)
    else {
      setSize(state.latest, state.before)
      store.set(previousWorkspaceLayoutAtom, state.before)
    }
    state.stop()
  }
  React.useEffect(() => () => {
    const state = drag.current
    if (state) {
      cancelAnimationFrame(state.frame)
      state.stop()
      drag.current = null
    }
  }, [])
  return (
    <div role="separator" tabIndex={0} className="mirage-workspace-divider" style={info.rect}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-label={vertical ? '调节左右宽度' : '调节上下高度'}
      aria-valuemin={Math.round(info.min / info.space * 100)} aria-valuemax={Math.round(info.max / info.space * 100)}
      aria-valuenow={Math.round(info.size / info.space * 100)} title="拖动调整，双击均分"
      onDoubleClick={() => setSize(info.space / 2)}
      onPointerDown={(event) => {
        const before = store.get(workspaceLayoutAtom)
        if (event.button !== 0 || !before || drag.current) return
        event.preventDefault()
        const target = event.currentTarget
        target.focus({ preventScroll: true })
        target.setPointerCapture(event.pointerId)
        const release = suspendWorkspaceSurfaces()
        const origin = position(event)
        const start = info.size
        target.dataset.dragging = 'true'
        const cursor = document.body.style.cursor
        const selection = document.body.style.userSelect
        document.body.style.cursor = vertical ? 'col-resize' : 'row-resize'
        document.body.style.userSelect = 'none'
        const reset = () => {
          if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId)
          delete target.dataset.dragging
          document.body.style.cursor = cursor
          document.body.style.userSelect = selection
          window.removeEventListener('blur', abort)
          release()
        }
        const abort = () => finish(true)
        window.addEventListener('blur', abort)
        drag.current = { start, before, latest: start, frame: 0, stop: reset }
        // 使用按下时的坐标和宽高。拖动中 React 重绘不能改变起点。
        offset.current = start - origin
      }}
      onPointerMove={(event) => {
        const state = drag.current
        if (!state) return
        state.latest = position(event) + offset.current
        if (state.frame) return
        state.frame = requestAnimationFrame(() => {
          state.frame = 0
          if (drag.current === state) setSize(state.latest, state.before)
        })
      }}
      onPointerUp={(event) => {
        if (drag.current) drag.current.latest = position(event) + offset.current
        finish(false)
      }}
      onPointerCancel={() => finish(true)}
      onLostPointerCapture={() => finish(true)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') { finish(true); return }
        const step = event.shiftKey ? 40 : 10
        if (event.key === (vertical ? 'ArrowLeft' : 'ArrowUp')) setSize(info.size - step)
        else if (event.key === (vertical ? 'ArrowRight' : 'ArrowDown')) setSize(info.size + step)
        else if (event.key === 'Home') setSize(info.min)
        else if (event.key === 'End') setSize(info.max)
        else if (event.key === 'Enter') setSize(info.space / 2)
        else return
        event.preventDefault()
      }}
    />
  )
}
