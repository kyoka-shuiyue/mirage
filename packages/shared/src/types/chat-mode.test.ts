/**
 * 对话模式（Build / 计划模式 / 目标模式）的派生规则
 *
 * 对话模式接管了原先独立的权限模式选项，因此「模式 → 权限模式」的派生
 * 与「非法值回落」是这套机制的地基，必须钉住。
 */

import { describe, expect, it } from 'bun:test'
import {
  PROMA_CHAT_MODE_CONFIG,
  PROMA_CHAT_MODE_ORDER,
  PROMA_DEFAULT_CHAT_MODE,
  isPromaChatMode,
  migrateChatMode,
  permissionModeForChatMode,
} from './agent'

describe('对话模式派生', () => {
  it('Given 四档模式 When 读取展示顺序 Then 依次为 Build、计划模式、目标模式、Fusion', () => {
    expect([...PROMA_CHAT_MODE_ORDER]).toEqual(['build', 'plan', 'goal', 'fusion'])
    expect(PROMA_CHAT_MODE_CONFIG.build.label).toBe('Build')
    expect(PROMA_CHAT_MODE_CONFIG.plan.label).toBe('计划模式')
    expect(PROMA_CHAT_MODE_CONFIG.goal.label).toBe('目标模式')
  })

  it('Given 计划模式 When 派生权限模式 Then 得到只读的 plan', () => {
    expect(permissionModeForChatMode('plan')).toBe('plan')
  })

  it('Given Build 与目标模式 When 派生权限模式 Then 均为完全自动', () => {
    expect(permissionModeForChatMode('build')).toBe('bypassPermissions')
    expect(permissionModeForChatMode('goal')).toBe('bypassPermissions')
  })

  it('Given 历史会话未记录模式 When 规范化 Then 回到 Build 且不注入额外指令档', () => {
    expect(migrateChatMode(undefined)).toBe(PROMA_DEFAULT_CHAT_MODE)
    expect(PROMA_DEFAULT_CHAT_MODE).toBe('build')
  })

  it('Given 磁盘上出现非法值 When 规范化 Then 回到 Build 而不是抛错', () => {
    expect(migrateChatMode('plan-mode')).toBe('build')
    expect(migrateChatMode('')).toBe('build')
    expect(migrateChatMode('Goal')).toBe('build')
  })

  it('Given 改版前停在计划模式的旧会话 When 规范化 Then 保持计划模式而不是掉回 Build', () => {
    // 旧版循环按钮只写 permissionMode，没有 chatMode；丢掉这条证据会让下一条消息直接开始改文件
    expect(migrateChatMode(undefined, 'plan')).toBe('plan')
    expect(permissionModeForChatMode(migrateChatMode(undefined, 'plan'))).toBe('plan')
  })

  it('Given 旧会话只有 chatMode 或只有 permissionMode 两种来源 When 规范化 Then chatMode 优先', () => {
    expect(migrateChatMode('goal', 'plan')).toBe('goal')
    expect(migrateChatMode('build', 'plan')).toBe('build')
    expect(migrateChatMode(undefined, 'bypassPermissions')).toBe('build')
  })

  it('Given 合法模式字符串 When 类型守卫 Then 仅接受四档', () => {
    expect(isPromaChatMode('plan')).toBe(true)
    expect(isPromaChatMode('goal')).toBe(true)
    expect(isPromaChatMode('fusion')).toBe(true)
    expect(isPromaChatMode('auto')).toBe(false)
  })
})
