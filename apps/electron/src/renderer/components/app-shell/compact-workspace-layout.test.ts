import { describe, expect, it } from 'bun:test'
import { getCompactWorkspaceLayout, initializeRightPanelOpenState } from './right-panel-layout'

describe('右侧工作区的阅读空间', () => {
  it('Given 窄窗口双侧栏 When 打开文件区 Then 使用浮层，不压缩对话正文', () => {
    expect(getCompactWorkspaceLayout(870, 241)).toEqual({ overlay: true, width: 420 })
  })
  it('Given 宽窗口 When 同时查看文件和对话 Then 保持并排', () => {
    expect(getCompactWorkspaceLayout(1440, 281).overlay).toBe(false)
  })
  it('Given 很窄视口或宽左栏 When 计算浮层 Then 不越过可用空间', () => {
    expect(getCompactWorkspaceLayout(700, 421).width).toBe(279)
    expect(getCompactWorkspaceLayout(400, 421).width).toBe(0)
  })
  it('Given 半屏新会话 When 首次显示 Then 默认折叠且不继承其他会话的展开状态', () => {
    const previous = { old: true }
    expect(initializeRightPanelOpenState(previous, 'new', 960, 241)).toEqual({ old: true, new: false })
    expect(previous).toEqual({ old: true })
  })
  it('Given 宽窗口或恰好足够的空间 When 首次显示 Then 默认展开', () => {
    expect(initializeRightPanelOpenState({}, 'wide', 1440, 241).wide).toBe(true)
    expect(initializeRightPanelOpenState({}, 'boundary', 1024, 241).boundary).toBe(true)
    expect(initializeRightPanelOpenState({}, 'below', 1023, 241).below).toBe(false)
  })
  it('Given 半屏且左栏已折叠 When 新建会话 Then 仍默认折叠右侧', () => {
    expect(initializeRightPanelOpenState({}, 'new', 960, 61).new).toBe(false)
  })
  it.each([true, false])('Given 会话已选择 %s When 调整窗口或切回 Then 保留选择且不重复写入', (open) => {
    const previous = { session: open }
    expect(initializeRightPanelOpenState(previous, 'session', 870, 241)).toBe(previous)
    expect(initializeRightPanelOpenState(previous, 'session', 1440, 241)).toBe(previous)
  })
  it('Given 没有会话 When 初始化 Then 不保存空 ID', () => {
    const previous = {}
    expect(initializeRightPanelOpenState(previous, '', 870, 241)).toBe(previous)
  })
})
