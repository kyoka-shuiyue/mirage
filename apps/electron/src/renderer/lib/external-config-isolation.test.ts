import { describe, expect, test } from 'bun:test'
import {
  EXTERNAL_CONFIG_BADGE_LABEL,
  EXTERNAL_CONFIG_BADGE_TOOLTIP,
  getExternalConfigSuccessMessage,
  getExternalConfigToggleAction,
} from './external-config-isolation'

describe('项目「禁用全部外部配置」菜单动作', () => {
  test('Given 未设置过该字段 When 取菜单动作 Then 显示「禁用」并把目标状态设为 true', () => {
    const action = getExternalConfigToggleAction(undefined)
    expect(action.menuLabel).toBe('禁用全部外部配置')
    expect(action.nextDisabled).toBe(true)
  })

  test('Given 字段为 false When 取菜单动作 Then 与未设置一致（仍是「禁用」）', () => {
    expect(getExternalConfigToggleAction(false)).toEqual(getExternalConfigToggleAction(undefined))
  })

  test('Given 已禁用 When 取菜单动作 Then 显示「恢复」并把目标状态设为 false', () => {
    const action = getExternalConfigToggleAction(true)
    expect(action.menuLabel).toBe('恢复外部配置')
    expect(action.nextDisabled).toBe(false)
  })

  test('Given 禁用动作 When 取提示文案 Then 写明四类外部配置且说明从下一轮起生效', () => {
    const { successMessage } = getExternalConfigToggleAction(false)
    for (const keyword of ['Skills', 'AGENTS.md', '记忆', 'MCP', '下一轮']) {
      expect(successMessage).toContain(keyword)
    }
  })

  test('Given 恢复动作 When 取提示文案 Then 是简短的「已恢复外部配置」', () => {
    expect(getExternalConfigToggleAction(true).successMessage).toBe('已恢复外部配置')
  })

  test('Given 写入后的状态 When 取成功提示 Then 与对应菜单动作的提示一致', () => {
    expect(getExternalConfigSuccessMessage(true)).toBe(getExternalConfigToggleAction(false).successMessage)
    expect(getExternalConfigSuccessMessage(false)).toBe(getExternalConfigToggleAction(true).successMessage)
  })

  test('Given 徽标文案 When 读取 Then 悬浮说明覆盖四类外部配置，无障碍名称保持简短', () => {
    for (const keyword of ['Skills', 'AGENTS.md', '记忆', 'MCP']) {
      expect(EXTERNAL_CONFIG_BADGE_TOOLTIP).toContain(keyword)
    }
    expect(EXTERNAL_CONFIG_BADGE_LABEL.length).toBeLessThanOrEqual(10)
  })
})
