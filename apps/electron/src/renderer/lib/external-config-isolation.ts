/**
 * 项目「禁用全部外部配置」的界面文案与状态映射（纯函数，便于测试）。
 *
 * 开启后，该项目的下一轮 Agent 运行不再加载外部 Skills、AGENTS.md 规则、记忆和用户 MCP，
 * 用来测试模型本身的能力；Mirage 内置工具与内置 Skills 仍然可用。
 */

/** 菜单项点击后要执行的切换动作 */
export interface ExternalConfigToggleAction {
  /** 菜单项文案 */
  menuLabel: string
  /** 点击后要写入的目标状态 */
  nextDisabled: boolean
  /** 切换成功后的 toast 文案 */
  successMessage: string
}

/** 项目行徽标的无障碍名称 */
export const EXTERNAL_CONFIG_BADGE_LABEL = '已禁用外部配置'

/** 项目行徽标的悬浮说明 */
export const EXTERNAL_CONFIG_BADGE_TOOLTIP = '已禁用全部外部配置（外部 Skills、AGENTS.md、记忆、MCP）'

const DISABLED_MESSAGE = '已禁用外部配置：外部 Skills、AGENTS.md、记忆和 MCP 从下一轮起不再加载'
const RESTORED_MESSAGE = '已恢复外部配置'

/** 切换成功后的 toast 文案；参数是写入后的状态。 */
export function getExternalConfigSuccessMessage(nowDisabled: boolean): string {
  return nowDisabled ? DISABLED_MESSAGE : RESTORED_MESSAGE
}

const DISABLE_ACTION: ExternalConfigToggleAction = {
  menuLabel: '禁用全部外部配置',
  nextDisabled: true,
  successMessage: DISABLED_MESSAGE,
}

const RESTORE_ACTION: ExternalConfigToggleAction = {
  menuLabel: '恢复外部配置',
  nextDisabled: false,
  successMessage: RESTORED_MESSAGE,
}

/** 按项目当前状态返回「点一下会发生什么」：未禁用 → 禁用；已禁用 → 恢复。 */
export function getExternalConfigToggleAction(currentlyDisabled: boolean | undefined): ExternalConfigToggleAction {
  return currentlyDisabled ? RESTORE_ACTION : DISABLE_ACTION
}
