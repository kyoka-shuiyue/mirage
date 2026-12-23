import { describe, expect, test } from 'bun:test'
import { createStore } from 'jotai'
import { splitSidePanelOpenAtom } from './agent-atoms'
import { activeTabIdAtom, tabsAtom } from './tab-atoms'
import {
  currentWorkspaceAtom, visibleWorkspaceAgentIdsAtom, visibleWorkspaceStreamsAtom,
  workspaceLayoutAtom, workspaceResourceKeysAtom,
} from './workspace-layout'
import { focusWorkspace, placeWorkspace, resizeWorkspace, workspaceKey } from '@/lib/workspace-layout'

function storeWithAgent() {
  const store = createStore()
  store.set(tabsAtom, [{ id: 'a', type: 'agent', sessionId: 'a', title: '第一个' }])
  store.set(activeTabIdAtom, 'a')
  return store
}

describe('分屏里的实时会话', () => {
  test('两边同时优先推流，换焦点和调宽度不重复发布，放大后只保留可见项', () => {
    const store = storeWithAgent()
    const first = store.get(currentWorkspaceAtom)!
    expect(store.get(visibleWorkspaceStreamsAtom)).toEqual(['a'])
    const updates: string[][] = []
    const unsubscribe = store.sub(visibleWorkspaceStreamsAtom, () => updates.push(store.get(visibleWorkspaceStreamsAtom)))
    const two = placeWorkspace(first, { type: 'agent', sessionId: 'b' }, first.focus, 'right')
    store.set(workspaceLayoutAtom, two)
    const active = focusWorkspace(two, first.focus)
    store.set(workspaceLayoutAtom, active)
    const resized = { ...active, root: resizeWorkspace(active.root, active.root.id, 0.55) }
    store.set(workspaceLayoutAtom, resized)
    expect(store.get(visibleWorkspaceAgentIdsAtom)).toEqual(['a', 'b'])
    expect(updates).toEqual([['a', 'b']])
    store.set(workspaceLayoutAtom, { ...resized, zoom: first.focus })
    expect(store.get(visibleWorkspaceAgentIdsAtom)).toEqual(['a'])
    store.set(workspaceLayoutAtom, resized)
    expect(updates).toEqual([['a', 'b'], ['a'], ['a', 'b']])
    unsubscribe()
  })

  test('执行过程和对话共用同一份推流，普通聊天和网页不占 Agent 名额', () => {
    const store = storeWithAgent()
    const first = store.get(currentWorkspaceAtom)!
    const pair = placeWorkspace(first, { type: 'steps', sessionId: 'a' }, first.focus, 'bottom')
    const page = { type: 'browser', sessionId: 'b', tabId: 'one' } as const
    const grid = placeWorkspace(pair, page, first.focus, 'tab')
    store.set(workspaceLayoutAtom, grid)
    expect(store.get(visibleWorkspaceAgentIdsAtom)).toEqual([])
    expect(store.get(visibleWorkspaceStreamsAtom)).toEqual(['a'])
    expect(store.get(workspaceResourceKeysAtom).has(workspaceKey(page))).toBe(true)
    const chat = placeWorkspace(grid, { type: 'chat', sessionId: 'c' }, pair.focus, 'take')
    store.set(workspaceLayoutAtom, chat)
    expect(store.get(visibleWorkspaceStreamsAtom)).toEqual([])
    expect(store.get(splitSidePanelOpenAtom)).toEqual({})
    store.set(workspaceLayoutAtom, null)
    expect(store.get(splitSidePanelOpenAtom)).toBeNull()
    expect(store.get(workspaceResourceKeysAtom).size).toBe(0)
    expect(store.get(visibleWorkspaceStreamsAtom)).toEqual(['a'])
  })
})
