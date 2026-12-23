import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { createStore, Provider } from 'jotai'
import { notificationsEnabledAtom, notificationSoundEnabledAtom, notificationSoundsAtom } from '@/atoms/notifications'
import { GeneralSettings } from './GeneralSettings'

function renderSettings(store = createStore()) {
  return renderToStaticMarkup(<Provider store={store}><GeneralSettings /></Provider>)
}

describe('新用户通用设置', () => {
  test('省去不可切换的语言项，Git 标识默认关闭，通知声音仍可用', () => {
    const html = renderSettings()
    expect(html).not.toContain('更多语言支持即将推出')
    expect(html).toMatch(/<button (?=[^>]*aria-label="Git\/PR 标识")(?=[^>]*aria-checked="false")/)
    expect(html).toContain('通知提示音')
  })
})

describe('通用设置的声音库', () => {
  test('桌面通知关闭时说明依赖关系，重新启用后恢复提示音开关', () => {
    const store = createStore()
    store.set(notificationsEnabledAtom, false)
    const disabled = renderSettings(store)
    expect(disabled).toContain('先开启桌面通知，再设置提示音')
    expect(disabled).toMatch(/<button (?=[^>]*aria-label="通知提示音")(?=[^>]*disabled="")/)
    store.set(notificationsEnabledAtom, true)
    const enabled = renderSettings(store)
    expect(enabled).not.toContain('先开启桌面通知，再设置提示音')
    expect(enabled).not.toMatch(/<button (?=[^>]*aria-label="通知提示音")(?=[^>]*disabled="")/)
  })

  test('默认只显示四个场景的启用摘要，试听按钮不进入键盘导航', () => {
    const html = renderSettings()
    expect(html).toMatch(/<button [^>]*aria-expanded="false"[^>]*><span[^>]*>声音库/)
    expect(html).toContain('已启用 4 / 4 个场景')
    expect(html).not.toContain('aria-label="试听')
  })

  test('旧音效和缺省场景继续计入，显式静音的场景除外', () => {
    const store = createStore()
    store.set(notificationSoundsAtom, { taskComplete: 'ding', permissionRequest: 'none' })
    expect(renderSettings(store)).toContain('已启用 3 / 4 个场景')
  })

  test('关闭桌面通知或提示音时，摘要不再显示启用数量', () => {
    for (const setting of [notificationsEnabledAtom, notificationSoundEnabledAtom]) {
      const store = createStore()
      store.set(setting, false)
      const html = renderSettings(store)
      expect(html).toContain('提示音已关闭')
      expect(html).not.toContain('已启用 4 / 4 个场景')
    }
  })
})
