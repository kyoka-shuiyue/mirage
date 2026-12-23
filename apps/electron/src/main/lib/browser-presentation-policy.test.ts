import { describe, expect, it } from 'bun:test'
import { BrowserPresentationScope, isNewBrowserTabLayoutRevision } from './browser-presentation-policy'

const a = { sessionId: 'a', tabId: 'left' }
const b = { sessionId: 'b', tabId: 'right' }
const c = { sessionId: 'a', tabId: 'bottom' }

describe('原生网页分屏的前台归属', () => {
  it('两个会话的 show 乱序时，两者仍可见；未挂载的同名 tab 不可见', () => {
    const scope = new BrowserPresentationScope()
    scope.update(8, 'b', [a, b, c])
    expect(scope.update(7, 'a', [a])).toBe(false)
    expect(scope.allows('a', 'left')).toBe(true)
    expect(scope.allows('b', 'right')).toBe(true)
    expect(scope.allows('a', 'bottom')).toBe(true)
    expect(scope.allows('b', 'left')).toBe(false)
  })
  it('离开布局时未关闭的标签和旧 show 均不能穿透其他页面', () => {
    const scope = new BrowserPresentationScope()
    scope.update(1, 'a', [a, b, c])
    scope.update(3, 'a', [c])
    scope.update(2, 'b', [a, b])
    expect(scope.allows('a', 'left')).toBe(false)
    expect(scope.allows('b', 'right')).toBe(false)
    expect(scope.allows('a', 'bottom')).toBe(true)
    scope.update(4, 'a', [])
    expect(scope.allows('a', 'bottom')).toBe(false)
  })
  it('旧调用方无挂载快照时仍按单会话切换，拒绝无效或迟到代际', () => {
    const scope = new BrowserPresentationScope()
    scope.update(1, 'a')
    expect(scope.allows('a', 'left')).toBe(true)
    scope.update(2, 'b')
    expect(scope.update(1, 'a')).toBe(false)
    expect(scope.allows('a', 'left')).toBe(false)
    expect(scope.allows('b', 'right')).toBe(true)
    expect(isNewBrowserTabLayoutRevision(NaN, 2)).toBe(false)
    expect(isNewBrowserTabLayoutRevision(2, 2)).toBe(false)
    expect(isNewBrowserTabLayoutRevision(3, 2)).toBe(true)
  })
})
