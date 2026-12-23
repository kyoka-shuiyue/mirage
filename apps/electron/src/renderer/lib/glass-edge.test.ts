import { describe, expect, test } from 'bun:test'
import { glassContour } from './glass-contour'
import { glassDisplacement } from './glass-edge'

describe('普通浅色界面的圆角折射', () => {
  test('保持中心平面，四边向内采样，转角同时沿两个方向弯折', () => {
    const map = glassDisplacement(100, 60, 12)
    const at = (x: number, y: number, channel = 0): number => map[(y * 100 + x) * 4 + channel]!
    expect([at(50, 30), at(50, 30, 1)]).toEqual([128, 128])
    expect(at(0, 30)).toBeGreaterThan(at(6, 30))
    expect(at(6, 30)).toBeGreaterThan(128)
    expect(at(0, 30) + at(99, 30)).toBe(255)
    expect(at(50, 0, 1) + at(50, 59, 1)).toBe(255)
    expect(at(4, 4)).toBeGreaterThan(128)
    expect(at(4, 4, 1)).toBe(at(4, 4))
  })

  test('收起、零半径和极小尺寸仍能生成匹配大小的有效图层', () => {
    expect(glassDisplacement(0, 15, 8)).toHaveLength(0)
    expect([...glassDisplacement(1, 1, 0)]).toEqual([128, 128, 0, 255])
    expect(glassDisplacement(3, 5, 18)).toHaveLength(60)
  })
})

describe('指针在玻璃边缘的投影', () => {
  test('横向输入框和纵向侧栏的四段圆角与直边连续相接', () => {
    for (const [width, height, radius] of [[1081, 149, 17], [233, 914, 19], [430.5, 121.5, 16]] as const) {
      const rim = glassContour(width, height, radius)
      expect(rim.length).toBeCloseTo(2 * (width + height - 4 * radius) + 2 * Math.PI * radius)
      for (let s = -15; s < rim.length + 15; s += 3.25) {
        const p = rim.pointAt(s)
        const next = rim.pointAt(s + 1)
        expect(Math.hypot(p.x - next.x, p.y - next.y)).toBeCloseTo(1, 3)
        expect(rim.delta(rim.project(p.x, p.y), s)).toBeCloseTo(0, 6)
      }
    }
  })

  test('跨过顶边接缝时走更短的弧，越过圆角边界时仍贴住弧面', () => {
    const rim = glassContour(800, 140, 18)
    const a = rim.project(398, 5)
    const b = rim.project(402, 5)
    expect(rim.delta(b, a)).toBeCloseTo(4)
    expect(rim.delta(a, b)).toBeCloseTo(-4)
    const corner = rim.pointAt(rim.project(802, -2))
    expect(corner.x).toBeCloseTo(782 + 18 / Math.SQRT2)
    expect(corner.y).toBeCloseTo(18 - 18 / Math.SQRT2)
    expect(glassContour(0, 0, 18).pointAt(0)).toEqual({ x: 0, y: 0 })
  })
})
