import { describe, expect, test } from 'bun:test'
import { createSpringEasing, LIST_SPRING } from './spring-easing'

function parse(easing: string): number[] {
  return easing.replace(/^linear\(|\)$/g, '').split(',').map(Number)
}

describe('弹簧缓动', () => {
  test('从 0 出发、落在 1，生成合法的 linear() 采样', () => {
    const { easing } = createSpringEasing({ samples: 24 })
    const points = parse(easing)
    expect(easing.startsWith('linear(0, ')).toBe(true)
    expect(points).toHaveLength(25)
    expect(points[0]).toBe(0)
    expect(points.at(-1)).toBe(1)
    expect(points.every(Number.isFinite)).toBe(true)
  })

  test('欠阻尼会轻微过冲，阻尼越大过冲越小', () => {
    const bouncy = createSpringEasing({ damping: 0.5 })
    const calm = createSpringEasing({ damping: 0.9 })
    expect(bouncy.peak).toBeGreaterThan(1.1)
    expect(calm.peak).toBeLessThan(bouncy.peak)
    expect(LIST_SPRING.peak).toBeGreaterThan(1)
    expect(LIST_SPRING.peak).toBeLessThan(1.06)
  })

  test('频率越高，衰减越快', () => {
    expect(createSpringEasing({ frequency: 30 }).durationMs).toBeLessThan(createSpringEasing({ frequency: 12 }).durationMs)
    expect(LIST_SPRING.durationMs).toBeGreaterThan(200)
    expect(LIST_SPRING.durationMs).toBeLessThan(600)
  })

  test('非法参数被限制在安全范围内', () => {
    const { easing, durationMs } = createSpringEasing({ damping: 5, frequency: -3, samples: 8 })
    expect(parse(easing).every(Number.isFinite)).toBe(true)
    expect(durationMs).toBeGreaterThan(0)
  })
})
