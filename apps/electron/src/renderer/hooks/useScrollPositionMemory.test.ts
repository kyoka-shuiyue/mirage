import { describe, expect, test } from 'bun:test'
import { shouldFollowComposer } from './useScrollPositionMemory'

describe('白色工作台输入框自动增高', () => {
  test('窗口收窄时文字也在换行，应依据重排前的全文高度判断贴底', () => {
    const wrapped = { clientHeight: 534, scrollHeight: 789, scrollTop: 69 }
    expect(shouldFollowComposer(664, wrapped, 734)).toBe(true)
    expect(shouldFollowComposer(664, { ...wrapped, scrollTop: 36 }, 734)).toBe(false)
    expect(shouldFollowComposer(534, wrapped, 603)).toBe(false)
  })

  test('贴底或内容刚好从一屏变为可滚动时保持末条回复可见', () => {
    expect(shouldFollowComposer(700, { clientHeight: 612, scrollHeight: 1420, scrollTop: 719 })).toBe(true)
    expect(shouldFollowComposer(700, { clientHeight: 612, scrollHeight: 664, scrollTop: 0 })).toBe(true)
  })

  test('上翻查看历史、收起草稿和隐藏分栏时不改变阅读位置', () => {
    expect(shouldFollowComposer(700, { clientHeight: 612, scrollHeight: 1420, scrollTop: 655 })).toBe(false)
    expect(shouldFollowComposer(612, { clientHeight: 700, scrollHeight: 1420, scrollTop: 720 })).toBe(false)
    expect(shouldFollowComposer(700, { clientHeight: 0, scrollHeight: 0, scrollTop: 0 })).toBe(false)
  })
})
