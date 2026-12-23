import { describe, expect, test } from 'bun:test'
import { isSubmitKey } from './submit-key'

const enter = {
  key: 'Enter', keyCode: 13, isComposing: false,
  ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
}

describe('快速任务与主输入框共用提交规则', () => {
  test('普通模式只在单独按 Enter 时提交，快捷键模式等待 Ctrl 或 Cmd', () => {
    expect(isSubmitKey(enter, false)).toBe(true)
    expect(isSubmitKey(enter, true)).toBe(false)
    for (const key of ['ctrlKey', 'metaKey'] as const) {
      expect(isSubmitKey({ ...enter, [key]: true }, true)).toBe(true)
      expect(isSubmitKey({ ...enter, [key]: true }, false)).toBe(false)
    }
  })

  test('加载偏好、选词和换行期间不误发', () => {
    for (const ctrlKey of [false, true]) {
      const event = { ...enter, ctrlKey }
      expect(isSubmitKey(event, undefined)).toBe(false)
      expect(isSubmitKey({ ...event, shiftKey: true }, ctrlKey)).toBe(false)
      expect(isSubmitKey({ ...event, altKey: true }, ctrlKey)).toBe(false)
      expect(isSubmitKey({ ...event, isComposing: true }, ctrlKey)).toBe(false)
      expect(isSubmitKey({ ...event, keyCode: 229 }, ctrlKey)).toBe(false)
      expect(isSubmitKey({ ...event, key: 'Tab' }, ctrlKey)).toBe(false)
    }
  })
})
