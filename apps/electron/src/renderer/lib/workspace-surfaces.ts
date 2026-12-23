/**
 * 原生 WebContentsView 会覆盖 DOM。只有布局操作需要跨越网页时，才短暂让出命中区域；
 * 普通工具提示、菜单及对话框仍由各页面自己处理。
 */
const blockers = new Set<symbol>()
const observers = new Set<() => void>()

export function refreshWorkspaceSurfaces(): void {
  for (const notify of observers) notify()
}

export function suspendWorkspaceSurfaces(): () => void {
  const id = Symbol()
  blockers.add(id)
  if (blockers.size === 1) refreshWorkspaceSurfaces()
  return () => {
    if (blockers.delete(id) && blockers.size === 0) refreshWorkspaceSurfaces()
  }
}

export function workspaceSurfacesSuspended(): boolean {
  return blockers.size > 0
}

export function watchWorkspaceSurfaces(callback: () => void): () => void {
  observers.add(callback)
  return () => { observers.delete(callback) }
}
