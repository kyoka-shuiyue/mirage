import { describe, expect, test } from 'bun:test'
import { DEFAULT_SHORTCUTS } from './shortcut-defaults'
import { resetPlatformShortcuts } from './shortcut-registry'

describe('快捷键设置', () => {
  test('移除语音输入后，只保留可用的全局功能', () => {
    expect(DEFAULT_SHORTCUTS.filter(s => s.global).map(s => s.id)).toEqual(['quick-task', 'show-main-window'])
  })

  test('恢复单项或整个平台时保留另一平台和原始对象', () => {
    const overrides = { 'close-tab': { win: null, mac: 'Cmd+Q' }, 'new-chat': { win: 'Ctrl+J' } }
    expect(resetPlatformShortcuts(overrides, 'win', 'close-tab')).toEqual({
      'close-tab': { mac: 'Cmd+Q' }, 'new-chat': { win: 'Ctrl+J' },
    })
    expect(resetPlatformShortcuts(overrides, 'win')).toEqual({ 'close-tab': { mac: 'Cmd+Q' } })
    expect(resetPlatformShortcuts(overrides, 'mac')).toEqual({ 'close-tab': { win: null }, 'new-chat': { win: 'Ctrl+J' } })
    expect(overrides['close-tab']).toEqual({ win: null, mac: 'Cmd+Q' })
  })
})

describe('native zoom shortcuts', () => {
  test('includes readonly zoom controls for every Electron menu role', () => {
    expect(DEFAULT_SHORTCUTS.find((shortcut) => shortcut.id === 'zoom-in')).toMatchObject({
      defaultMac: 'Cmd+Plus',
      defaultWin: 'Ctrl+Plus',
      readonly: true,
    })
    expect(DEFAULT_SHORTCUTS.find((shortcut) => shortcut.id === 'zoom-out')).toMatchObject({
      defaultMac: 'Cmd+Minus',
      defaultWin: 'Ctrl+Minus',
      readonly: true,
    })
    expect(DEFAULT_SHORTCUTS.find((shortcut) => shortcut.id === 'reset-zoom')).toMatchObject({
      defaultMac: 'Cmd+0',
      defaultWin: 'Ctrl+0',
      readonly: true,
    })
  })
})
