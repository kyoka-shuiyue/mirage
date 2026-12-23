import type { WorkspaceDrop, WorkspaceNode, WorkspacePane, WorkspaceSplit } from './workspace-layout'

export const DIVIDER = 8
const MIN_WIDTH = 300
const MIN_HEIGHT = 270

export interface WorkspaceRect {
  left: number
  top: number
  width: number
  height: number
}

export interface WorkspaceDivider {
  id: string
  axis: WorkspaceSplit['axis']
  narrow: boolean
  rect: WorkspaceRect
  size: number
  space: number
  min: number
  max: number
}

export interface WorkspaceGeometry {
  panels: Array<{ pane: WorkspacePane; rect: WorkspaceRect }>
  dividers: WorkspaceDivider[]
  width: number
  height: number
}

interface Measure {
  height: number
  place: (rect: WorkspaceRect) => void
}

export function clampSize(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)))
}

/** 两遍排版：先判断每个分支是否放得下，再从外向内分配空间；放不下的分支单独转为纵排。 */
export function measureWorkspace(root: WorkspaceNode, availableWidth: number, availableHeight: number): WorkspaceGeometry {
  const width = Math.max(1, Math.floor(availableWidth))
  const panels: WorkspaceGeometry['panels'] = []
  const dividers: WorkspaceDivider[] = []
  const widths = new Map<WorkspaceNode, number>()
  function minimum(node: WorkspaceNode): number {
    if (node.kind === 'pane') return MIN_WIDTH
    const cached = widths.get(node)
    if (cached) return cached
    const first = minimum(node.first)
    const second = minimum(node.second)
    const value = node.axis === 'x' ? first + DIVIDER + second : Math.max(first, second)
    widths.set(node, value)
    return value
  }
  function measure(node: WorkspaceNode, w: number): Measure {
    if (node.kind === 'pane') {
      return { height: MIN_HEIGHT, place: (rect) => { panels.push({ pane: node, rect }) } }
    }
    const horizontal = node.axis === 'x' && w >= minimum(node)
    const narrow = !horizontal && node.axis === 'x'
    const ratio = narrow ? node.narrowRatio ?? 0.5 : node.ratio
    const span = w - DIVIDER
    const leftWidth = horizontal ? clampSize(span * ratio, minimum(node.first), span - minimum(node.second)) : w
    const a = measure(node.first, leftWidth)
    const b = measure(node.second, horizontal ? span - leftWidth : w)
    return {
      height: horizontal ? Math.max(a.height, b.height) : a.height + b.height + DIVIDER,
      place(rect) {
        const space = (horizontal ? w : rect.height) - DIVIDER
        const min = horizontal ? minimum(node.first) : a.height
        const max = space - (horizontal ? minimum(node.second) : b.height)
        const size = clampSize(space * ratio, min, max)
        const after = size + DIVIDER
        dividers.push({
          id: node.id, axis: horizontal ? 'x' : 'y', narrow, space, size, min, max,
          rect: horizontal
            ? { ...rect, left: rect.left + size, width: DIVIDER }
            : { ...rect, top: rect.top + size, height: DIVIDER },
        })
        a.place(horizontal ? { ...rect, width: size } : { ...rect, height: size })
        b.place(horizontal
          ? { ...rect, left: rect.left + after, width: space - size }
          : { ...rect, top: rect.top + after, height: space - size })
      },
    }
  }
  const result = measure(root, width)
  const height = Math.max(result.height, Math.floor(availableHeight))
  result.place({ left: 0, top: 0, width, height })
  return { panels, dividers, width, height }
}

export function workspaceDropAt(
  rect: WorkspaceRect, x: number, y: number, options: { empty: boolean; header: boolean; canSwap: boolean },
): WorkspaceDrop {
  if (options.empty) return 'take'
  if (options.header) return 'tab'
  const u = (x - rect.left) / Math.max(1, rect.width)
  const v = (y - rect.top) / Math.max(1, rect.height)
  if (options.canSwap && Math.abs(u - 0.5) < 0.17 && Math.abs(v - 0.5) < 0.18) return 'swap'
  if (u > 0.18 && u < 0.82) {
    if (v < 0.25) return 'top'
    if (v > 0.72) return 'bottom'
  }
  return u >= 0.5 ? 'right' : 'left'
}
