import { describe, expect, test } from 'bun:test'
import type { NativeImage } from 'electron'
import { previewTitleRange, titleLumaRange } from './browser-preview-heading'

const image = (a: number, b: number) => {
  const pixels = new Uint8Array(4 * 1000)
  for (let i = 0; i < pixels.length; i += 4) {
    pixels.fill(i < 3600 ? a : b, i, i + 3)
    pixels[i + 3] = 255
  }
  return pixels
}

describe('只测已完整显示的主标题框，指标仅作为核对提示', () => {
  test('亮色、暗色和单色都能度量，毛刺、透明和无效采样不误报', () => {
    const pixels = image(33, 75)
    expect(titleLumaRange(pixels)).toBe(42)
    pixels.fill(255, 12, 24)
    expect(titleLumaRange(pixels)).toBe(42)
    pixels[3] = 254
    expect(titleLumaRange(pixels)).toBeUndefined()
    expect(titleLumaRange(new Uint8Array(7))).toBeUndefined()
    expect(titleLumaRange(image(190, 190))).toBe(0)
    expect(titleLumaRange(image(242, 19))).toBe(223)
  })

  test('只向固定的隔离世界请求坐标。缩放后按截图像素裁剪，不保留页面内容', async () => {
    const called: string[] = []
    const capture = {
      getSize: () => ({ width: 900, height: 1050 }),
      crop: (rect: { x: number; y: number; width: number; height: number }) => {
        expect(rect).toEqual({ x: 15, y: 30, width: 300, height: 108 })
        return { getSize: () => rect, isEmpty: () => false, toBitmap: () => image(25, 186) }
      },
    } as unknown as NativeImage
    const result = await previewTitleRange(async (method, options) => {
      called.push(method)
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'local' } } }
      if (method === 'Page.createIsolatedWorld') {
        expect(options?.frameId).toBe('local')
        expect(options?.worldName).toBe('mirage-preview-heading')
        return { executionContextId: 41 }
      }
      expect(options?.executionContextId).toBe(41)
      expect(options?.returnByValue).toBe(true)
      expect(options?.functionDeclaration).not.toMatch(/textContent|innerText|innerHTML|value\b|\.click\(|setAttribute|\.scrollIntoView/)
      return { result: { value: [10, 20, 200, 72, 600, 700] } }
    }, capture)
    expect(result).toBe(161)
    expect(called).toEqual(['Page.getFrameTree', 'Page.createIsolatedWorld', 'Runtime.callFunctionOn'])
  })

  test('未知对象、部分出界、极小、遮挡、非数值与尺寸变化都不产生标题判断', async () => {
    const fixture = { getSize: () => ({ width: 900, height: 1050 }) } as unknown as NativeImage
    for (const value of [
      null, {}, ['10', 20, 200, 72, 600, 700], [NaN, 20, 200, 72, 600, 700],
      [-1, 20, 200, 72, 600, 700], [10, 698, 200, 72, 600, 700], [10, 20, 4, 72, 600, 700],
      [10, 20, 200, 72, 1300, 700], [0, 0, 600, 690, 600, 700],
    ]) {
      const range = await previewTitleRange(async () => ({
        frameTree: { frame: { id: 'local' } }, executionContextId: 7, result: { value },
      }), fixture)
      expect(range).toBeUndefined()
    }
  })
})
