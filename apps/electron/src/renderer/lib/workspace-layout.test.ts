import { describe, expect, it } from 'bun:test'
import {
  arrangeWorkspace, balanceWorkspace, closeWorkspacePane, currentItem, filterWorkspace, focusWorkspace,
  focusedPane, navigateWorkspace, panes, placeWorkspace, rememberShape, resizeWorkspace, restoreShape,
  returnWorkspaceResource, singleWorkspace, workspaceKey, workspacePreset, workspacePresets, type WorkspaceContent, type WorkspaceLayout,
} from './workspace-layout'
import { DIVIDER, measureWorkspace, workspaceDropAt } from './workspace-geometry'

const a: WorkspaceContent = { type: 'agent', sessionId: 'a' }
const b: WorkspaceContent = { type: 'chat', sessionId: 'b' }
const page: WorkspaceContent = { type: 'browser', sessionId: 'a', tabId: 'page' }
const term: WorkspaceContent = { type: 'terminal', sessionId: 'a', tabId: 'term' }
const single = singleWorkspace(a)
const pair = placeWorkspace(single, b, single.focus, 'right')
const keys = (layout: WorkspaceLayout) => panes(layout.root).flatMap((p) => p.tabs.map(workspaceKey))

describe('左栏拖入与自由排布', () => {
  it('网页或终端放回右栏时只激活所属会话，不覆盖其他栏或堆叠的标签', () => {
    const grouped = placeWorkspace(pair, page, single.focus, 'tab')
    const returned = returnWorkspaceResource(grouped, grouped.focus)
    expect(keys(returned)).toEqual(keys(pair))
    expect(currentItem(focusedPane(returned))).toEqual(a)
    const swapped = placeWorkspace(pair, term, single.focus, 'take')
    expect(keys(returnWorkspaceResource(swapped, swapped.focus))).toEqual(keys(pair))
    const extra = placeWorkspace(pair, page, pair.focus, 'right')
    expect(keys(returnWorkspaceResource(extra, extra.focus))).toEqual(keys(pair))
  })
  it('起始单栏没有空格，向右拖入只产生两栏，向下拖入仅拆分目标区域', () => {
    expect(panes(single.root)).toHaveLength(1)
    const next = placeWorkspace(pair, page, pair.focus, 'bottom')
    const layout = measureWorkspace(next.root, 1010, 700)
    expect(layout.panels.map((p) => currentItem(p.pane))).toEqual([a, b, page])
    expect(layout.panels.map((p) => p.rect.height)).toEqual([700, 346, 346])
    expect(layout.panels[1]?.rect.left).toBe(layout.panels[2]?.rect.left)
    expect(keys(pair)).toHaveLength(2)
    expect(currentItem(focusedPane(next))).toEqual(page)
  })
  it('移到中央交换，同栏合并为标签，标签可以再次拆出，不重复创建同一会话', () => {
    const swapped = placeWorkspace(pair, a, pair.focus, 'swap')
    expect(keys(swapped)).toEqual([workspaceKey(b), workspaceKey(a)])
    const grouped = placeWorkspace(swapped, b, swapped.focus, 'tab')
    expect(panes(grouped.root)).toHaveLength(1)
    expect(currentItem(focusedPane(grouped))).toEqual(b)
    const moved = placeWorkspace(grouped, a, grouped.focus, 'left')
    expect(keys(moved)).toEqual(keys(pair))
    expect(placeWorkspace(single, a, single.focus, 'right')).toBe(single)
    expect(keys(navigateWorkspace(moved, b))).toEqual(keys(pair))
  })
  it('左栏单击定位已存在的内容，新会话只换掉焦点栏，收起保留相邻栏', () => {
    const left = navigateWorkspace(pair, a)
    const changed = navigateWorkspace(left, term)
    expect(keys(changed)).toEqual([workspaceKey(term), workspaceKey(b)])
    expect(keys(closeWorkspacePane(changed, changed.focus)!)).toEqual([workspaceKey(b)])
    expect(closeWorkspacePane(single, single.focus)).toBeNull()
    expect(filterWorkspace(pair, (item) => item.type === 'chat')?.root.kind).toBe('pane')
    expect(filterWorkspace(pair, () => false)).toBeNull()
  })
  it('预设只分配现有内容，空位可填，缩小为两列不丢标签，再展开保留选择', () => {
    let four = arrangeWorkspace(single, workspacePreset('四宫格'))
    expect(panes(four.root).filter((p) => !p.tabs.length)).toHaveLength(3)
    for (const item of [b, page, term]) {
      const empty = panes(four.root).find((p) => p.tabs.length === 0)!
      four = placeWorkspace(four, item, empty.id, 'take')
    }
    const two = arrangeWorkspace(four, workspacePreset('左右均分'))
    expect(currentItem(focusedPane(two))).toEqual(term)
    expect(panes(two.root).map((p) => p.tabs.length)).toEqual([1, 3])
    const restored = arrangeWorkspace(two, workspacePreset('四宫格'))
    expect(keys(restored).sort()).toEqual(keys(four).sort())
    expect(panes(restored.root).every((p) => p.tabs.length === 1)).toBe(true)
  })
  it('焦点移到另一栏会退出单栏放大，原有比例与内容不变', () => {
    const zoomed = { ...pair, zoom: pair.focus }
    expect(focusWorkspace(zoomed, panes(pair.root)[0]!.id).zoom).toBeUndefined()
    expect(keys(zoomed)).toEqual(keys(pair))
  })
  it('记住的布局不包含网页、会话和终端身份，拒绝错误结构和非法比例', () => {
    const next = placeWorkspace(pair, page, pair.focus, 'bottom')
    const shape = rememberShape(next.root)
    expect(JSON.stringify(shape)).toBe('["x",0.5,0,["y",0.5,0,0]]')
    expect(rememberShape(restoreShape(shape)!)).toEqual(shape)
    expect(restoreShape(['x', 2, 0, 0])).toBeNull()
    expect(restoreShape(['x', 0.5, 0, 0, null])).toBeNull()
    expect(restoreShape(['y', 0.5, 0, 0, 0.4])).toBeNull()
    const adjusted = resizeWorkspace(next.root, next.root.id, 0.4, true)
    const saved = restoreShape(rememberShape(adjusted))!
    expect(measureWorkspace(saved, 520, 1008).dividers[0]?.size).toBe(400)
    expect(measureWorkspace(saved, 1008, 820).dividers[0]?.size).toBe(500)
    expect(restoreShape(['x', 0.2, {}, 0])).toBeNull()
    expect(restoreShape(['z', 0.2, 0, 0])).toBeNull()
  })
})

describe('分隔线、窄窗与落点', () => {
  it('同一排分隔线有自己独立的比例，均分恢复为等宽，极限拖动留下可用空间', () => {
    const shape = workspacePreset('左二右一')
    const initial = measureWorkspace(shape, 1080, 900)
    const outer = initial.dividers[0]!
    const resized = resizeWorkspace(shape, outer.id, 0.99)
    const after = measureWorkspace(resized, 1080, 900)
    expect(after.panels[2]?.rect.width).toBe(300)
    expect(after.dividers[1]?.size).toBe(initial.dividers[1]?.size)
    expect(measureWorkspace(balanceWorkspace(resized), 1080, 900).panels[0]?.rect.width).toBe(536)
    expect(resizeWorkspace(shape, outer.id, NaN)).toBe(shape)
  })
  it('每个排法在不同尺寸下均无重叠、无越界，窄窗回到宽窗会恢复原横向比例', () => {
    for (const preset of workspacePresets) {
      const root = workspacePreset(preset)
      for (const width of [288, 420, 608, 740, 935, 1660]) {
        const g = measureWorkspace(root, width, 630)
        const rects = [...g.panels, ...g.dividers].map((entry) => entry.rect)
        expect(rects.reduce((sum, r) => sum + r.width * r.height, 0)).toBe(g.height * g.width)
        for (const [i, r] of rects.entries()) {
          expect(r.left >= 0 && r.top >= 0 && r.left + r.width <= width && r.top + r.height <= g.height).toBe(true)
          expect(rects.slice(i + 1).every((s) => s.left >= r.left + r.width || r.left >= s.left + s.width
            || s.top >= r.top + r.height || r.top >= s.top + s.height)).toBe(true)
        }
      }
    }
    const root = workspacePreset('左宽右窄')
    expect(measureWorkspace(root, 580, 900).dividers[0]?.axis).toBe('y')
    expect(measureWorkspace(root, 1200 + DIVIDER, 900).panels[0]?.rect.width).toBe(800)
  })
  it('边缘、中央、标题和空位有确定的放置语义', () => {
    const rect = { left: 50, top: 20, width: 1000, height: 800 }
    const options = { empty: false, header: false, canSwap: true }
    expect(workspaceDropAt(rect, 90, 150, options)).toBe('left')
    expect(workspaceDropAt(rect, 900, 350, options)).toBe('right')
    expect(workspaceDropAt(rect, 550, 40, options)).toBe('top')
    expect(workspaceDropAt(rect, 550, 790, options)).toBe('bottom')
    expect(workspaceDropAt(rect, 550, 420, options)).toBe('swap')
    expect(workspaceDropAt(rect, 550, 420, { ...options, header: true })).toBe('tab')
    expect(workspaceDropAt(rect, 550, 420, { ...options, empty: true })).toBe('take')
  })
})
