import * as React from 'react'
import { useAtomValue, useStore } from 'jotai'
import { currentWorkspaceAtom, workspaceLayoutAtom } from '@/atoms/workspace-layout'
import { splitSidePanelOpenAtom } from '@/atoms/agent-atoms'
import { useWorkspaceActions } from '@/hooks/useWorkspaceActions'
import { measureWorkspace, workspaceDropAt, type WorkspaceRect } from '@/lib/workspace-geometry'
import {
  currentItem, focusedPane, panes, placeWorkspace, workspaceKey, workspacePaneFor,
  type WorkspaceContent, type WorkspaceDrop, type WorkspaceLayout,
} from '@/lib/workspace-layout'
import { WORKSPACE_REQUEST, endWorkspaceDrag, workspaceDragItem, type WorkspaceDragRequest } from '@/lib/workspace-drag'
import { refreshWorkspaceSurfaces, suspendWorkspaceSurfaces } from '@/lib/workspace-surfaces'
import { WorkspaceDivider } from './WorkspaceDivider'
import { WorkspacePaneView } from './WorkspacePaneView'
import './workspace.css'

interface DropHint {
  rect: WorkspaceRect
  where: WorkspaceDrop
  next: WorkspaceLayout
}

const labels: Record<WorkspaceDrop, string> = {
  left: '放在左边', right: '放在右边', top: '放在上面', bottom: '放在下面',
  take: '放在这里', swap: '交换位置', tab: '合并为标签',
}

export function WorkspaceView(): React.ReactElement | null {
  const store = useStore()
  const layout = useAtomValue(currentWorkspaceAtom)
  const split = useAtomValue(workspaceLayoutAtom)
  const actions = useWorkspaceActions()
  const viewport = React.useRef<HTMLDivElement>(null)
  const [bounds, setBounds] = React.useState({ width: 0, height: 0 })
  const [hint, setHint] = React.useState<DropHint | null>(null)
  const release = React.useRef<(() => void) | null>(null)
  const ready = !!layout
  React.useLayoutEffect(() => {
    const node = viewport.current
    if (!node) return
    const measure = () => {
      const width = node.clientWidth
      const height = node.clientHeight
      setBounds((prev) => prev.width === width && prev.height === height ? prev : { width, height })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    measure()
    return () => observer.disconnect()
  }, [ready])
  const geometry = React.useMemo(() => layout && measureWorkspace(layout.root, bounds.width, bounds.height), [layout?.root, bounds])
  React.useLayoutEffect(() => { refreshWorkspaceSurfaces() }, [geometry, layout?.zoom])

  const clear = React.useCallback(() => {
    setHint(null)
    release.current?.()
    release.current = null
  }, [])

  const locate = React.useCallback((item: WorkspaceContent, x: number, y: number, keepRightPanel?: boolean): DropHint | null => {
    const host = viewport.current
    const view = store.get(currentWorkspaceAtom)
    if (!host || !view) return null
    const element = document.elementFromPoint(x, y)
    if (!element) return null
    let panel = element.closest<HTMLElement>('[data-workspace-pane]')
    let previewWidth = host.clientWidth
    // 窄窗的右侧浮层使主区 inert。只有从右栏拖出的内部标签可借用露出的区域选择位置。
    const fromOverlay = keepRightPanel !== undefined && element.hasAttribute('data-workspace-backdrop')
    if (fromOverlay) {
      const overlay = document.querySelector<HTMLElement>('[data-workspace-overlay]')
      const hostBox = host.getBoundingClientRect()
      if (!overlay || x < hostBox.left || y < hostBox.top || y >= hostBox.bottom) return null
      previewWidth = overlay.getBoundingClientRect().left - hostBox.left
      if (previewWidth <= 0) return null
      x = hostBox.left + (x - hostBox.left) * host.clientWidth / previewWidth
      panel = Array.from(host.querySelectorAll<HTMLElement>('[data-workspace-pane]')).find((node) => {
        const box = node.getBoundingClientRect()
        return x >= box.left && x < box.right && y >= box.top && y < box.bottom
      }) ?? null
    } else if (!host.contains(element) || element.closest('[data-workspace-composer]')) return null
    const dest = panes(view.root).find((p) => p.id === panel?.dataset.workspacePane)
    if (!panel || !dest) return null
    const source = workspacePaneFor(view, item)
    if (source === dest && dest.tabs.length < 2) return null
    const header = !!element.closest('[data-workspace-cap]') || ((fromOverlay || !store.get(workspaceLayoutAtom)) && y - panel.getBoundingClientRect().top <= 32)
    if (header && source === dest) return null
    const where = workspaceDropAt(panel.getBoundingClientRect(), x, y, {
      empty: !dest.tabs.length, header, canSwap: !!source && source !== dest,
    })
    // 直接用将要落下的树求位置，拖走旧栏后相邻区域扩张也能准确预览。
    const next = placeWorkspace(view, item, dest.id, where)
    // 首次分屏默认收起右栏。用松手后的宽度决定方向，再投影到当前可拖入区域。
    const retain = keepRightPanel ?? (item.type !== 'chat' && store.get(splitSidePanelOpenAtom)?.[item.sessionId])
    const releasedWidth = retain ? 0 : document.querySelector<HTMLElement>('[data-workspace-docked]')?.offsetWidth ?? 0
    const result = measureWorkspace(next.root, host.clientWidth + releasedWidth, host.clientHeight)
    const target = result.panels.find((p) => p.pane.id === next.focus)
    if (!target) return null
    const scale = previewWidth / result.width
    const box = { ...target.rect, left: target.rect.left * scale, width: target.rect.width * scale }
    // 新拆出的两栏是直接相邻的叶节点。按最终位置判定方向，避开其他分支恰好对齐的分隔线。
    const neighbor = result.panels.find((p) => p.pane.id === dest.id)
    const stacked = neighbor && neighbor.rect.top !== box.top
    const actual = stacked && where === 'left' ? 'top' : stacked && where === 'right' ? 'bottom' : where
    return { next, where: actual, rect: where === 'tab' ? { ...box, height: 39 } : box }
  }, [store])

  React.useEffect(() => {
    const handleRequest = (event: Event) => {
      const request = (event as CustomEvent<WorkspaceDragRequest>).detail
      if (request.action === 'cancel') { clear(); return }
      const item = request.item
      if (!item || !store.get(currentWorkspaceAtom)) return
      if (request.action === 'open') {
        actions.place(item, request.where ?? 'right')
        request.accepted = true
        return
      }
      if (!release.current) release.current = suspendWorkspaceSurfaces()
      const dest = locate(item, request.clientX ?? -1, request.clientY ?? -1, request.keepRightPanel)
      request.accepted = !!dest
      if (request.action === 'drop') {
        if (dest) actions.commit(dest.next)
        clear()
      } else setHint(dest)
    }
    const cancel = () => { endWorkspaceDrag(); clear() }
    window.addEventListener(WORKSPACE_REQUEST, handleRequest)
    window.addEventListener('dragend', cancel, true)
    window.addEventListener('drop', clear)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener(WORKSPACE_REQUEST, handleRequest)
      window.removeEventListener('dragend', cancel, true)
      window.removeEventListener('drop', clear)
      window.removeEventListener('blur', cancel)
    }
  }, [actions, clear, locate, store])
  React.useEffect(() => () => { endWorkspaceDrag(); release.current?.() }, [])

  const onDrag = (event: React.DragEvent, drop: boolean) => {
    const item = workspaceDragItem(event.dataTransfer)
    if (!item) return
    if ((event.target as Element).closest('[data-workspace-composer]')) { setHint(null); return }
    const dest = locate(item, event.clientX, event.clientY)
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = dest ? 'move' : 'none'
    if (!drop) { setHint(dest); return }
    if (dest) actions.commit(dest.next)
    endWorkspaceDrag()
    clear()
  }

  if (!layout || !geometry) return null
  const full = { left: 0, top: 0, width: bounds.width, height: bounds.height }
  const first = layout.zoom ?? geometry.panels[0]?.pane.id
  const active = focusedPane(layout)
  return (
    <div ref={viewport} className="mirage-workspace-viewport" data-workspace-viewport="" data-workspace-split={!!split}
      onDragOverCapture={(event) => onDrag(event, false)} onDropCapture={(event) => onDrag(event, true)}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHint(null)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && layout.zoom && !event.defaultPrevented
          && !(event.target as Element).closest('input, textarea, [contenteditable=true], [role=dialog]')) {
          actions.commit({ ...layout, zoom: undefined }, false)
        }
      }}
    >
      <div className="mirage-workspace-stage" style={{ height: split && !layout.zoom ? geometry.height : '100%' }}>
        {geometry.panels.map(({ pane, rect }) => {
          const item = currentItem(pane)
          return (
            <WorkspacePaneView key={item ? workspaceKey(item) : pane.id} target={pane}
              rect={layout.zoom === pane.id ? full : rect} active={pane.id === active.id} inWorkspace={!!split}
              zoom={layout.zoom === pane.id} hidden={!!layout.zoom && pane.id !== layout.zoom} showLayout={pane.id === first} />
          )
        })}
        {!layout.zoom && geometry.dividers.map((info) => <WorkspaceDivider key={info.id} info={info} />)}
        {hint && (
          <div className="mirage-drop-hint" data-drop-direction={hint.where} style={hint.rect}>
            <span>{labels[hint.where]}</span>
          </div>
        )}
      </div>
    </div>
  )
}
