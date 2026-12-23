import { describe, expect, test } from 'bun:test'
import { createGlassFrame, glassPerimeter } from './persistent-optics'

describe('Persistent 曲面材质', () => {
  test('给定减动静帧，同一尺寸和光源重复采样时，按钮和轨道的每个像素都保持一致', () => {
    for (const [width, height, rail] of [[480, 33, true], [162, 48, false], [48, 48, false]] as const) {
      const draw = createGlassFrame(width, height, rail)
      const data = new Uint8ClampedArray(width * height * 4)
      draw(data, 0, 0.26, 0)
      const still = data.slice()
      draw(data, 1.6, 0.8, 0.5)
      expect(data).not.toEqual(still)
      draw(data, 0, 0.26, 0)
      expect(data).toEqual(still)
    }
  })

  test('四个切点连续，光源匀速走完上下直线与两侧圆弧再回到原点', () => {
    const w = 480, h = 44, r = h / 2
    const side = (w - h) / (2 * (w - h) + Math.PI * h)
    expect(glassPerimeter(w, h, r, 0)).toBe(0)
    expect(glassPerimeter(w, h, w - r, 0)).toBeCloseTo(side)
    expect(glassPerimeter(w, h, w, r)).toBeCloseTo((side + .5) / 2)
    expect(glassPerimeter(w, h, w - r, h)).toBeCloseTo(.5)
    expect(glassPerimeter(w, h, r, h)).toBeCloseTo(.5 + side)
    expect(glassPerimeter(w, h, r - .001, 0)).toBeCloseTo(1)
  })

  test('停留和指针经过时光斑沿边缘移动，中心不绘制彩色填充', () => {
    for (const [w, h, rail] of [[480, 44, true], [162, 48, false], [48, 48, false]] as const) {
      const draw = createGlassFrame(w, h, rail)
      const data = new Uint8ClampedArray(w * h * 4)
      const alpha = (x: number, y: number): number => data[(y * w + x) * 4 + 3]!
      const x = w / 2
      draw(data, 0, 0, 0)
      const edge = alpha(x, 1)
      draw(data, 0, glassPerimeter(w, h, x, 0), 1)
      expect(alpha(x, 1)).toBeGreaterThan(edge)
      expect(alpha(x, 1)).toBeGreaterThan(alpha(x, 5))
      expect(alpha(x, h / 2)).toBe(0)
      for (const t of [.8, 1.6, 2.4, 3.2]) {
        draw(data, t, 0, 0)
        expect(alpha(x, h / 2)).toBe(0)
        expect(alpha(0, 0)).toBe(0)
      }
    }
  })
  test('关闭面板后，窄按钮与文字按钮各有局部亮彩经过，中央区域保持全透明', () => {
    for (const w of [64, 224]) {
      const h = 64
      const draw = createGlassFrame(w, h, false)
      const data = new Uint8ClampedArray(w * h * 4)
      const center = Math.floor(w / 2)
      let highlight = 0
      let prism = 0
      let clear = true
      for (let step = 0; step < 80; step++) {
        draw(data, step / 20, 0, 0)
        const i = 4 * (w + center)
        const a = data[i + 3]! / 255
        const colors = [data[i]!, data[i + 1]!, data[i + 2]!]
        highlight = Math.max(highlight, Math.min(...colors) * a)
        prism = Math.max(prism, (Math.max(...colors) - Math.min(...colors)) * a)
        for (let x = 24; x < w - 24; x++) {
          for (let y = 24; y < 40; y++) {
            if (data[(y * w + x) * 4 + 3] !== 0) clear = false
          }
        }
      }
      expect(highlight).toBeGreaterThan(205)
      expect(prism).toBeGreaterThan(95)
      expect(clear).toBe(true)
    }
  })
})
