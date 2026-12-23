import { afterEach, describe, expect, test } from 'bun:test'
import { updateMarkdownFontSize } from './markdown-font-size'
import { updateNotificationsEnabled, updateNotificationSoundEnabled, updateNotificationSound } from './notifications'
import {
  updateLongTextPasteAsAttachmentEnabled, updateRichTextRenderingEnabled,
  updateSessionHoverPreviewEnabled, updateProductivityTools,
} from './ui-preferences'
import type { AppSettings } from '../../types'

const previous = new Map(['window', 'document'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))

afterEach(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else Reflect.deleteProperty(globalThis, key)
  }
})

function mockPreferences(write: (changes: Partial<AppSettings>) => Promise<void>) {
  const css = new Map<string, string>([['--md-preview-font-size', '15px']])
  const style = { setProperty: (key: string, value: string) => css.set(key, value) }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { electronAPI: { updateSettings: write } } })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: { style } } })
  return css
}

describe('设置操作只在本机保存成功后生效', () => {
  test('写入被拒绝时会通知调用方，字号保留原值，重试成功后再应用', async () => {
    let fail = true
    const css = mockPreferences(async () => {
      if (fail) throw new Error('写入失败')
    })
    const writes = [
      () => updateMarkdownFontSize('large'),
      () => updateLongTextPasteAsAttachmentEnabled(true),
      () => updateRichTextRenderingEnabled(true),
      () => updateSessionHoverPreviewEnabled(true),
      () => updateNotificationsEnabled(false),
      () => updateNotificationSoundEnabled(false),
      () => updateNotificationSound('taskComplete', 'none', {}),
      () => updateProductivityTools({ todosEnabled: false, calendarEnabled: true, obsidianEnabled: true }),
    ]
    for (const write of writes) await expect(write()).rejects.toThrow('写入失败')
    expect(css.get('--md-preview-font-size')).toBe('15px')
    fail = false
    await updateMarkdownFontSize('large')
    expect(css.get('--md-preview-font-size')).toBe('17px')
  })

  test('每次只更新所选偏好，切换一个通知音保留其余场景', async () => {
    const writes: Partial<AppSettings>[] = []
    mockPreferences(async changes => { writes.push(changes) })
    await updateRichTextRenderingEnabled(true)
    await updateSessionHoverPreviewEnabled(false)
    await updateNotificationSound('taskComplete', 'none', { permissionRequest: 'ding' })
    expect(writes).toEqual([
      { richTextRenderingEnabled: true },
      { sessionHoverPreviewEnabled: false },
      { notificationSounds: { permissionRequest: 'ding', taskComplete: 'none' } },
    ])
  })
})
