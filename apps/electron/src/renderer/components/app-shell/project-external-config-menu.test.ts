import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 源码层面的接线检查：项目行右键菜单与「⋯」菜单共用同一份菜单项，
 * 并带「禁用全部外部配置」开关与状态徽标。
 * 真实渲染与交互（右键、点击、键盘、深浅主题）由 work/isolate-config-2026-11-01 的 Electron 页面验证。
 */
const sidebarSource = readFileSync(join(import.meta.dir, 'LeftSidebar.tsx'), 'utf-8')
const hookSource = readFileSync(join(import.meta.dir, '../../hooks/useExternalConfigToggle.ts'), 'utf-8')

/** AgentProjectGroupItem 组件本体（到文件末尾即可，后面没有其他会误匹配的内容） */
const groupItem = sidebarSource.slice(sidebarSource.indexOf('export const AgentProjectGroupItem = React.memo('))

describe('项目行菜单：右键与「⋯」共用菜单项', () => {
  test('Given 项目行 When 渲染菜单 Then 下拉与右键都调用同一个 menuItems 渲染函数', () => {
    expect(groupItem.match(/menuItems\(DropdownMenuItem, DropdownMenuSeparator\)/g)?.length).toBe(1)
    expect(groupItem.match(/menuItems\(ContextMenuItem, ContextMenuSeparator\)/g)?.length).toBe(1)
  })

  test('Given 自动任务组或最近任务 When 判断是否挂右键菜单 Then 两者都不挂，重命名输入框期间也禁用', () => {
    expect(groupItem).toContain('const contextMenuEnabled = !isAutomationGroup && !isRecentGroup')
    expect(groupItem).toContain('<ContextMenuTrigger asChild disabled={!contextMenuEnabled || renamingWorkspace}>')
    expect(groupItem).toContain('{contextMenuEnabled && (')
  })

  test('Given 菜单项顺序 When 渲染 Then 外部配置开关在「配置 MCP 与 Skills」之后、「删除项目」之前，且最近任务不显示', () => {
    const configure = groupItem.indexOf('配置 MCP 与 Skills')
    const toggle = groupItem.indexOf('{externalConfigAction.menuLabel}')
    const remove = groupItem.indexOf('删除项目')
    expect(configure).toBeGreaterThan(-1)
    expect(toggle).toBeGreaterThan(configure)
    expect(remove).toBeGreaterThan(toggle)
    // 开关外层必须有 !isRecentGroup 的保护
    const guardStart = groupItem.lastIndexOf('{!isRecentGroup && (', toggle)
    expect(guardStart).toBeGreaterThan(configure)
    expect(groupItem.slice(guardStart, toggle)).toContain('onToggleExternalConfigDisabled(group.workspace.id, externalConfigAction.nextDisabled)')
  })

  test('Given 已禁用状态 When 渲染菜单项 Then 图标在 ShieldCheck 与 ShieldOff 之间切换', () => {
    expect(groupItem).toContain('externalConfigDisabled ? <ShieldCheck size={14} /> : <ShieldOff size={14} />')
  })

  test('Given 键盘用户 When Tab 到「⋯」按钮 Then 按钮在 focus-visible 时可见', () => {
    expect(groupItem).toContain('focus-visible:opacity-100')
    expect(groupItem).toContain('aria-label="项目菜单"')
  })
})

describe('项目行徽标与接线', () => {
  test('Given 项目已禁用外部配置 When 渲染行 Then 在名字旁显示带悬浮说明的安静徽标', () => {
    expect(groupItem).toContain('{externalConfigDisabled && (')
    expect(groupItem).toContain('data-external-config-badge=""')
    expect(groupItem).toContain('aria-label={EXTERNAL_CONFIG_BADGE_LABEL}')
    expect(groupItem).toContain('{EXTERNAL_CONFIG_BADGE_TOOLTIP}')
    expect(groupItem).toContain('flex-shrink-0')
  })

  test('Given 侧栏父组件 When 渲染项目行 Then 传入开关回调，自动任务组用空实现', () => {
    expect(sidebarSource).toContain("import { useExternalConfigToggle } from '@/hooks/useExternalConfigToggle'")
    expect(sidebarSource).toContain('const handleToggleExternalConfigDisabled = useExternalConfigToggle()')
    expect(sidebarSource).toContain('onToggleExternalConfigDisabled={isAuto ? noopAsync : handleToggleExternalConfigDisabled}')
    // 行内容被 useMemo 缓存，回调必须在依赖列表里，否则切换后行不会更新
    expect(sidebarSource).toMatch(/handleToggleDelegationParent,\s+handleToggleExternalConfigDisabled,/)
  })
})

describe('useExternalConfigToggle', () => {
  test('Given 切换请求 When 调用 IPC 成功 Then 用返回的项目替换 atom 中的同一项并提示成功', () => {
    expect(hookSource).toContain('window.electronAPI.setWorkspaceExternalConfigDisabled(workspaceId, disabled)')
    expect(hookSource).toContain('setWorkspaces((prev) => prev.map((workspace) => (workspace.id === updated.id ? updated : workspace)))')
    expect(hookSource).toContain('toast.success(getExternalConfigSuccessMessage(disabled))')
  })

  test('Given IPC 失败 When 捕获 Then 显示错误信息而不是抛出', () => {
    expect(hookSource).toContain('toast.error(error instanceof Error ? error.message :')
    expect(hookSource).not.toContain('throw ')
  })
})
