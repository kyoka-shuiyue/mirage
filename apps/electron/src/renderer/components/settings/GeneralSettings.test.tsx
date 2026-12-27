import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { createStore, Provider } from 'jotai'
import type { Channel } from '@proma/shared'
import { channelsAtom, channelsLoadedAtom } from '@/atoms/chat-atoms'
import { agentTabReviewerAtom, agentTabShareArtifactsAtom, agentTabSuggestionsEnabledAtom, persistentAutoTabEnabledAtom } from '@/atoms/ui-preferences'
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

describe('Agent 续接', () => {
  test('Tab 只填草稿，关闭手动建议后仍可单独设置 Persistent 自动接续', () => {
    const store = createStore()
    const html = renderSettings(store)
    expect(html).toContain('按 Tab 把建议填入草稿')
    expect(html).toContain('仅在 Persistent 模式下')
    expect(html).toContain('5～20 轮复核上限')
    expect(html).toContain('本轮任务、结果和相关摘要发给所选模型')
    expect(html).toContain('可能消耗额外额度')
    expect(html).toContain('title="本地检查"')
    store.set(agentTabSuggestionsEnabledAtom, false)
    const manualOff = renderSettings(store)
    expect(manualOff).toMatch(/<button (?=[^>]*aria-label="Tab 建议")(?=[^>]*aria-checked="false")/)
    expect(manualOff).toMatch(/<button (?![^>]*disabled="")(?=[^>]*aria-label="Persistent 自动接续")(?=[^>]*aria-checked="true")/)
    store.set(persistentAutoTabEnabledAtom, false)
    expect(renderSettings(store)).toMatch(/<button (?=[^>]*aria-label="Persistent 自动接续")(?=[^>]*aria-checked="false")/)
  })

  test('指定渠道或模型停用时标明失效，即使其他渠道有同名模型也不改投', () => {
    const store = createStore()
    const first: Channel = {
      id: 'one', name: '甲', provider: 'openai', apiKey: '', baseUrl: '', enabled: true,
      models: [{ id: 'route/m', name: '同名模型', enabled: true }], createdAt: 0, updatedAt: 0,
    }
    const second = { ...first, id: 'two', name: '乙' }
    const selected = { channelId: second.id, modelId: 'route/m' }
    store.set(agentTabReviewerAtom, selected)
    expect(renderSettings(store)).toContain('正在读取模型')
    store.set(channelsLoadedAtom, true)
    store.set(channelsAtom, [first, second])
    expect(renderSettings(store)).toContain('title="乙 · 同名模型"')
    for (const channels of [
      [first],
      [first, { ...second, enabled: false }],
      [first, { ...second, models: second.models.map(model => ({ ...model, enabled: false })) }],
    ]) {
      store.set(channelsAtom, channels)
      expect(renderSettings(store)).toContain('title="不可用 · route/m"')
      expect(store.get(agentTabReviewerAtom)).toEqual(selected)
    }
    store.set(agentTabReviewerAtom, 'follow')
    expect(renderSettings(store)).toContain('title="跟随主模型"')
  })

  test('本地检查无法授权，跟随时说明对象会变，不可用渠道仍能关闭分享', () => {
    const store = createStore()
    expect(renderSettings(store)).toMatch(/<button (?=[^>]*aria-label="分享成品片段")(?=[^>]*disabled="")(?=[^>]*aria-checked="false")/)
    store.set(agentTabReviewerAtom, 'follow')
    const follow = renderSettings(store)
    expect(follow).toContain('接收模型会随会话的主模型改变')
    expect(follow).toContain('在本机查验过的成品节选或画面')
    expect(follow).toMatch(/<button (?![^>]*disabled="")(?=[^>]*aria-label="分享成品片段")(?=[^>]*aria-checked="false")/)
    store.set(agentTabReviewerAtom, { channelId: 'missing', modelId: 'gone' })
    expect(renderSettings(store)).toMatch(/<button (?=[^>]*aria-label="分享成品片段")(?=[^>]*disabled="")/)
    store.set(agentTabShareArtifactsAtom, true)
    expect(renderSettings(store)).toMatch(/<button (?![^>]*disabled="")(?=[^>]*aria-label="分享成品片段")(?=[^>]*aria-checked="true")/)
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
