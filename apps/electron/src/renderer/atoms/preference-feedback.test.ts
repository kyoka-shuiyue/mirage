import { afterEach, describe, expect, test } from 'bun:test'
import { createStore } from 'jotai'
import { updateMarkdownFontSize } from './markdown-font-size'
import { updateNotificationsEnabled, updateNotificationSoundEnabled, updateNotificationSound } from './notifications'
import {
  agentTabReviewerAtom, agentTabShareArtifactsAtom, agentTabSuggestionsEnabledAtom, persistentAutoTabEnabledAtom,
  initializeUiPreferences, updateAgentTabReviewer, updateAgentTabShareArtifacts, updateAgentTabSuggestionsEnabled, updatePersistentAutoTabEnabled,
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

function mockPreferences(write: (changes: Partial<AppSettings>) => Promise<void>, saved: Partial<AppSettings> = {}) {
  const css = new Map<string, string>([['--md-preview-font-size', '15px']])
  const style = { setProperty: (key: string, value: string) => css.set(key, value) }
  const electronAPI = { updateSettings: write, getSettings: async () => saved }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { electronAPI } })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: { style } } })
  return css
}

describe('设置操作只在本机保存成功后生效', () => {
  test('旧设置默认开启两个独立入口并使用本地检查，重载时恢复各自的选择', async () => {
    const store = createStore()
    const saved: Partial<AppSettings> = { agentModelId: 'main', agentChannelId: 'original' }
    mockPreferences(async changes => { Object.assign(saved, changes) }, saved)
    await initializeUiPreferences(store.set)
    expect(store.get(agentTabSuggestionsEnabledAtom)).toBe(true)
    expect(store.get(persistentAutoTabEnabledAtom)).toBe(true)
    expect(store.get(agentTabReviewerAtom)).toBe('local')
    expect(store.get(agentTabShareArtifactsAtom)).toBe(false)
    const reviewer = { channelId: 'review', modelId: 'route/variant:1' }
    await updateAgentTabSuggestionsEnabled(false)
    await updateAgentTabReviewer(reviewer)
    await initializeUiPreferences(store.set)
    expect(store.get(agentTabSuggestionsEnabledAtom)).toBe(false)
    expect(store.get(persistentAutoTabEnabledAtom)).toBe(true)
    expect(store.get(agentTabReviewerAtom)).toEqual(reviewer)
    expect(store.get(agentTabShareArtifactsAtom)).toBe(false)
    await updateAgentTabShareArtifacts(true, reviewer)
    await initializeUiPreferences(store.set)
    expect(store.get(agentTabShareArtifactsAtom)).toBe(true)
    await updatePersistentAutoTabEnabled(false)
    await updateAgentTabReviewer('follow')
    await initializeUiPreferences(store.set)
    expect(store.get(persistentAutoTabEnabledAtom)).toBe(false)
    expect(store.get(agentTabReviewerAtom)).toBe('follow')
    expect(store.get(agentTabShareArtifactsAtom)).toBe(false)
    expect(saved).toEqual({
      agentModelId: 'main', agentChannelId: 'original', agentTabReviewer: 'follow',
      agentTabSuggestionsEnabled: false, persistentAutoTabEnabled: false, agentTabShareArtifacts: false,
    })
  })

  test('写入被拒绝时会通知调用方，字号保留原值，重试成功后再应用', async () => {
    let fail = true
    const css = mockPreferences(async () => {
      if (fail) throw new Error('写入失败')
    })
    const writes = [
      () => updateAgentTabSuggestionsEnabled(false),
      () => updatePersistentAutoTabEnabled(false),
      () => updateAgentTabReviewer('follow'),
      () => updateAgentTabShareArtifacts(true, 'follow'),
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
