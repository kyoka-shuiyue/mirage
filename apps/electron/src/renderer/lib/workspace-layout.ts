/** 自由分屏只记录内容身份与几何关系。会话、网页和终端的生命周期仍由各自模块管理。 */
export type WorkspaceContent =
  | { type: 'agent' | 'chat' | 'files' | 'steps'; sessionId: string }
  | { type: 'browser' | 'terminal'; sessionId: string; tabId: string }

export interface WorkspacePane {
  id: string
  kind: 'pane'
  tabs: WorkspaceContent[]
  active: number
}

export interface WorkspaceSplit {
  id: string
  kind: 'split'
  axis: 'x' | 'y'
  ratio: number
  narrowRatio?: number
  first: WorkspaceNode
  second: WorkspaceNode
}

export type WorkspaceNode = WorkspaceSplit | WorkspacePane

export interface WorkspaceLayout {
  root: WorkspaceNode
  focus: string
  zoom?: string
}

export type WorkspaceDrop = 'left' | 'right' | 'top' | 'bottom' | 'tab' | 'swap' | 'take'
export const workspacePresets = ['左右均分', '左宽右窄', '三列', '左二右一', '左一右二', '四宫格'] as const
export type WorkspacePreset = typeof workspacePresets[number]

let serial = 0
function pane(...tabs: WorkspaceContent[]): WorkspacePane {
  return { kind: 'pane', id: 'pane-' + ++serial, tabs, active: 0 }
}

function split(axis: WorkspaceSplit['axis'], first: WorkspaceNode, second: WorkspaceNode, ratio = 0.5): WorkspaceSplit {
  return { kind: 'split', id: 'split-' + ++serial, axis, first, second, ratio }
}

export function workspacePreset(preset: WorkspacePreset): WorkspaceNode {
  const stack = () => split('y', pane(), pane())
  switch (preset) {
    case '左右均分': return split('x', pane(), pane())
    case '左宽右窄': return split('x', pane(), pane(), 2 / 3)
    case '三列': return split('x', pane(), split('x', pane(), pane()), 1 / 3)
    case '左二右一': return split('x', stack(), pane())
    case '左一右二': return split('x', pane(), stack())
    case '四宫格': return split('x', stack(), stack())
  }
}

export function singleWorkspace(content: WorkspaceContent): WorkspaceLayout {
  return { root: { kind: 'pane', id: 'main', tabs: [content], active: 0 }, focus: 'main' }
}

export function workspaceKey(item: WorkspaceContent): string {
  return JSON.stringify([item.type, item.sessionId, 'tabId' in item ? item.tabId : null])
}

export function isConversation(item: WorkspaceContent): boolean {
  return item.type === 'agent' || item.type === 'chat'
}

export function panes(node: WorkspaceNode): WorkspacePane[] {
  return node.kind === 'pane' ? [node] : [...panes(node.first), ...panes(node.second)]
}

export function currentItem(target: WorkspacePane): WorkspaceContent | undefined {
  return target.tabs[target.active]
}

export function focusedPane(layout: WorkspaceLayout): WorkspacePane {
  const all = panes(layout.root)
  return all.find((target) => target.id === layout.focus) ?? all[0]!
}

export function workspacePaneFor(layout: WorkspaceLayout, item: WorkspaceContent): WorkspacePane | undefined {
  const key = workspaceKey(item)
  return panes(layout.root).find((target) => target.tabs.some((tab) => workspaceKey(tab) === key))
}

function replace(node: WorkspaceNode, id: string, next: WorkspaceNode | null): WorkspaceNode | null {
  if (node.id === id) return next
  if (node.kind === 'pane') return node
  const first = replace(node.first, id, next)
  const second = replace(node.second, id, next)
  if (!first || !second) return first ?? second
  return first === node.first && second === node.second ? node : { ...node, first, second }
}

function withoutTab(target: WorkspacePane, index: number): WorkspacePane | null {
  const tabs = target.tabs.filter((_, i) => index !== i)
  if (!tabs.length) return null
  const active = target.active >= index ? Math.max(0, target.active - 1) : target.active
  return { ...target, tabs, active }
}

export function focusWorkspace(layout: WorkspaceLayout, paneId: string, index?: number): WorkspaceLayout {
  const target = panes(layout.root).find((entry) => entry.id === paneId)
  if (!target) return layout
  const changeTab = index !== undefined && !!target.tabs[index] && target.active !== index
  if (!changeTab && layout.focus === paneId) return layout
  return {
    root: changeTab ? replace(layout.root, paneId, { ...target, active: index })! : layout.root,
    focus: paneId, zoom: layout.zoom === paneId ? paneId : undefined,
  }
}

/** 隐藏内容只改变视图，不调用停止 Agent、关网页或杀终端。 */
export function closeWorkspacePane(layout: WorkspaceLayout, paneId: string, index?: number): WorkspaceLayout | null {
  const target = panes(layout.root).find((entry) => entry.id === paneId)
  if (!target) return layout
  const root = replace(layout.root, paneId, withoutTab(target, index ?? target.active))
  if (!root) return null
  const all = panes(root)
  const retained = all.find((p) => p.id === layout.focus)
  const focus = retained ?? all.find((p) => p.tabs.length) ?? all[0]!
  return { root, focus: focus.id, zoom: layout.zoom === focus.id ? focus.id : undefined }
}

export function placeWorkspace(
  layout: WorkspaceLayout, item: WorkspaceContent, paneId: string, where: WorkspaceDrop,
): WorkspaceLayout {
  const dest = panes(layout.root).find((p) => p.id === paneId)
  if (!dest) return layout
  const source = workspacePaneFor(layout, item)
  const sourceIndex = source?.tabs.findIndex((t) => workspaceKey(t) === workspaceKey(item)) ?? -1
  const previous = currentItem(dest)
  if (source && (where === 'take' && previous || (source === dest && (source.tabs.length < 2 || where === 'tab' || where === 'swap')))) {
    return focusWorkspace(layout, source.id, sourceIndex)
  }
  if (source && where === 'swap' && previous) {
    const sourceTabs = source.tabs.map((tab, i) => i === sourceIndex ? previous : tab)
    const destTabs = dest.tabs.map((tab, i) => i === dest.active ? item : tab)
    const root = replace(layout.root, source.id, { ...source, tabs: sourceTabs })!
    return { root: replace(root, dest.id, { ...dest, tabs: destTabs })!, focus: dest.id }
  }
  // 先从原位置移走，再按目标 id 放置；同栏拆出标签时目标必须使用移除后的版本。
  const root = source ? replace(layout.root, source.id, withoutTab(source, sourceIndex))! : layout.root
  const target = panes(root).find((p) => p.id === paneId)
  if (!target) return layout
  if (!previous || where === 'tab' || where === 'take' || where === 'swap') {
    const tabs = where === 'take' && previous
      ? target.tabs.map((t, i) => i === target.active ? item : t)
      : [...target.tabs, item]
    const active = where === 'take' && previous ? target.active : tabs.length - 1
    return { root: replace(root, paneId, { ...target, tabs, active })!, focus: paneId }
  }
  const next = pane(item)
  const before = where === 'top' || where === 'left'
  const branch = split(where === 'left' || where === 'right' ? 'x' : 'y', before ? next : target, before ? target : next)
  return { root: replace(root, paneId, branch)!, focus: next.id }
}

/** 侧栏单击聚焦已显示的同一内容；新对话只替换焦点栏。 */
export function navigateWorkspace(layout: WorkspaceLayout, item: WorkspaceContent): WorkspaceLayout {
  const existing = workspacePaneFor(layout, item)
  if (existing) return focusWorkspace(layout, existing.id, existing.tabs.findIndex((t) => workspaceKey(t) === workspaceKey(item)))
  const target = focusedPane(layout)
  const result = placeWorkspace(layout, item, target.id, 'take')
  return layout.zoom ? { ...result, zoom: target.id } : result
}

/** 资源归还右栏时聚焦所属会话。原会话不在分屏里时复用资源的格子，保留其他栏。 */
export function returnWorkspaceResource(layout: WorkspaceLayout, paneId: string): WorkspaceLayout {
  const target = panes(layout.root).find((p) => p.id === paneId)
  const item = target && currentItem(target)
  if (item?.type !== 'browser' && item?.type !== 'terminal') return layout
  const owner: WorkspaceContent = { type: 'agent', sessionId: item.sessionId }
  if (!workspacePaneFor(layout, owner)) return placeWorkspace(layout, owner, paneId, 'take')
  const remaining = closeWorkspacePane(layout, paneId)
  return remaining ? navigateWorkspace(remaining, owner) : singleWorkspace(owner)
}

/** 变少的空位采用同栏标签容纳其余内容；增加空位时优先展开此前合并过的标签。 */
export function arrangeWorkspace(layout: WorkspaceLayout, shape: WorkspaceNode): WorkspaceLayout {
  const slots = panes(shape).map((target): WorkspacePane => ({ ...target, active: 0, tabs: [] }))
  const current = currentItem(focusedPane(layout))
  for (const source of panes(layout.root)) {
    if (!source.tabs.length) continue
    const dest = slots.find((p) => !p.tabs.length) ?? slots[slots.length - 1]!
    if (!dest.tabs.length || source.id === layout.focus) dest.active = dest.tabs.length + source.active
    dest.tabs.push(...source.tabs)
  }
  for (const empty of slots.filter((p) => !p.tabs.length)) {
    const from = slots.find((p) => p.tabs.length > 1)
    if (!from) break
    const index = from.active === 0 ? 1 : 0
    empty.tabs.push(...from.tabs.splice(index, 1))
    if (index < from.active) from.active--
  }
  let root = shape
  for (const p of slots) root = replace(root, p.id, p)!
  const focus = slots.find((p) => !p.tabs.length) ?? slots.find((p) => currentItem(p) === current) ?? slots[0]!
  return { root, focus: focus.id }
}

export function filterWorkspace(layout: WorkspaceLayout, keep: (tab: WorkspaceContent) => boolean): WorkspaceLayout | null {
  let result: WorkspaceLayout | null = layout
  for (const target of panes(layout.root)) {
    for (let i = target.tabs.length - 1; i >= 0 && result; i--) {
      if (!keep(target.tabs[i]!)) result = closeWorkspacePane(result, target.id, i)
    }
  }
  return result && panes(result.root).some((p) => p.tabs.length) ? result : null
}

export function resizeWorkspace(node: WorkspaceNode, id: string, ratio: number, narrow = false): WorkspaceNode {
  if (node.kind === 'pane' || !Number.isFinite(ratio)) return node
  if (node.id === id) {
    const value = Math.max(0.01, Math.min(0.99, ratio))
    return narrow ? { ...node, narrowRatio: value } : { ...node, ratio: value }
  }
  const first = resizeWorkspace(node.first, id, ratio, narrow)
  const second = resizeWorkspace(node.second, id, ratio, narrow)
  return first === node.first && second === node.second ? node : { ...node, first, second }
}

export function balanceWorkspace(node: WorkspaceNode): WorkspaceNode {
  if (node.kind === 'pane') return node
  const first = balanceWorkspace(node.first)
  const second = balanceWorkspace(node.second)
  const units = (n: WorkspaceNode): number => n.kind === 'split' && n.axis === node.axis
    ? units(n.first) + units(n.second) : 1
  return { ...node, first, second, ratio: units(first) / (units(first) + units(second)), narrowRatio: undefined }
}

// 保存的只是用户选择的排法和比例。恢复前校验结构，不能复活会话或网页地址。
export type WorkspaceShape = 0 | [WorkspaceSplit['axis'], number, WorkspaceShape, WorkspaceShape, number?]

export function rememberShape(node: WorkspaceNode): WorkspaceShape {
  if (node.kind === 'pane') return 0
  const shape: Exclude<WorkspaceShape, 0> = [node.axis, node.ratio, rememberShape(node.first), rememberShape(node.second)]
  if (node.axis === 'x' && node.narrowRatio !== undefined) shape[4] = node.narrowRatio
  return shape
}

export function restoreShape(input: unknown, depth = 0): WorkspaceNode | null {
  if (input === 0) return pane()
  if (!Array.isArray(input) || (input.length !== 4 && input.length !== 5) || depth >= 32) return null
  const [axis, ratio, a, b, narrowRatio] = input as unknown[]
  if ((axis !== 'x' && axis !== 'y') || typeof ratio !== 'number' || !(ratio > 0 && ratio < 1)) return null
  if (input.length === 5 && (axis !== 'x' || typeof narrowRatio !== 'number' || !(narrowRatio > 0 && narrowRatio < 1))) return null
  const left = restoreShape(a, depth + 1)
  const right = restoreShape(b, depth + 1)
  if (!left || !right) return null
  const node = split(axis, left, right, ratio)
  if (typeof narrowRatio === 'number') node.narrowRatio = narrowRatio
  return node
}
