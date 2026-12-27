import { expect, test } from 'bun:test'
import { getInputSummary } from './tool-utils'

test('画布手势显示实际输入，不宣称已经看到旋转或缩放结果', () => {
  for (const [direction, label] of Object.entries({ left: '左', right: '右', up: '上', down: '下' })) {
    expect(getInputSummary('BrowserDrag', { canvasDirection: direction })).toBe('画布向' + label + '拖动')
  }
  expect(getInputSummary('BrowserScroll', { canvasWheel: true, deltaY: -120 })).toBe('画布滚轮 -120px')
  expect(getInputSummary('BrowserDrag', { sourceRef: 'a', targetRef: 'b' })).toBe('a → b')
  expect(getInputSummary('BrowserScroll', { selector: 'div', deltaY: 120 })).toBe('div')
})
