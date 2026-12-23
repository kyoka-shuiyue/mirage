import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { createStore, Provider } from 'jotai'
import { renderToStaticMarkup } from 'react-dom/server'
import { currentConversationIdAtom } from '@/atoms/chat-atoms'
import { activeTabAtom, tabsAtom } from '@/atoms/tab-atoms'
import { channelFormDirtyAtom, settingsOpenAtom, settingsPendingSessionNavigationAtom } from '@/atoms/settings-tab'
import { useOpenSession } from './useOpenSession'

/** 保留异步操作开始时的回调，模拟等待快速任务保存附件的间隙。 */
function setup() {
  const store = createStore()
  let open!: ReturnType<typeof useOpenSession>
  function Capture(): null {
    open = useOpenSession()
    return null
  }
  renderToStaticMarkup(<Provider store={store}><Capture /></Provider>)
  return { store, open }
}

describe('快速任务打开会话', () => {
  test('在设置中收到新任务时按单会话规则切换，重复打开不覆盖最新标题', () => {
    const { store, open } = setup()
    open('chat', 'first', '第一条')
    store.set(settingsOpenAtom, true)
    open('chat', 'second', '第二条')
    expect(store.get(settingsOpenAtom)).toBe(false)
    expect(store.get(tabsAtom).map(tab => tab.sessionId)).toEqual(['second'])
    open('chat', 'second', '过期标题')
    expect(store.get(activeTabAtom)?.title).toBe('第二条')
    expect(store.get(activeTabAtom)?.sessionId).toBe('second')
    expect(store.get(currentConversationIdAtom)).toBe('second')
  })

  test('设置出现未保存内容时先等待确认，取消不切换，确认后只执行一次', () => {
    const { store, open } = setup()
    store.set(settingsOpenAtom, true)
    store.set(channelFormDirtyAtom, true)
    let count = 0
    const onOpened = (): void => { count++ }
    open('chat', 'draft', '核对草稿', { onOpened })
    expect(store.get(settingsOpenAtom)).toBe(true)
    expect(store.get(settingsPendingSessionNavigationAtom)?.sessionId).toBe('draft')
    store.set(settingsPendingSessionNavigationAtom, null)
    expect(store.get(tabsAtom)).toHaveLength(0)
    expect(count).toBe(0)
    open('chat', 'draft', '核对草稿', { bypassSettingsGuard: true, onOpened })
    expect(store.get(settingsOpenAtom)).toBe(false)
    expect(store.get(activeTabAtom)?.sessionId).toBe('draft')
    expect(count).toBe(1)
  })
})
