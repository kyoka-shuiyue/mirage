import { describe, expect, test } from 'bun:test'
import type { AgentThinkingLevel } from '@proma/shared'
import {
  KNOB_MAGNET_STRENGTH,
  KNOB_MOTION_GLIDE,
  ULTRA_NOTCH,
  anchoredPointerPosition,
  getThinkingLevelColor,
  getThinkingLevelHint,
  getThinkingNotchIndex,
  getThinkingNotches,
  interpolateThinkingColor,
  isKnobMotionSettled,
  levelRatio,
  magneticPosition,
  nearestLevelIndex,
  nearestNotchIndex,
  pointerLevelPosition,
  resolveThinkingCommit,
  stepKnobMotion,
  notchBlendWeight,
  type KnobMotionState,
  FAST_MODE_ENABLED_LABEL,
  describeThinkingTrigger,
} from './thinking-level-style'

describe('思考强度配色', () => {
  test('低/中/高为由浅到深的蓝，极高为紫，最大为金，关闭为灰', () => {
    expect(['low', 'medium', 'high'].map(l => getThinkingLevelColor(l as 'low').tone)).toEqual(['blue', 'blue', 'blue'])
    expect(getThinkingLevelColor('low').solid).not.toBe(getThinkingLevelColor('high').solid)
    expect(getThinkingLevelColor('xhigh').tone).toBe('purple')
    expect(getThinkingLevelColor('max').tone).toBe('gold')
    expect(getThinkingLevelColor('off').tone).toBe('off')
  })

  test('Given Ultra When 取颜色 Then 与最大同属金色系但不是同一个色值（底色略深的琥珀）', () => {
    expect(getThinkingLevelColor(ULTRA_NOTCH).tone).toBe('ultra')
    expect(getThinkingLevelColor(ULTRA_NOTCH).solid).not.toBe(getThinkingLevelColor('max').solid)
    expect(getThinkingLevelColor('max').solid).toBe('#f2a900')
  })
})

describe('档位说明', () => {
  test('Given 极高、最大或 Ultra When 取说明 Then 作为成本警示并写明 token 与耗时', () => {
    expect(getThinkingLevelHint('xhigh')).toEqual({ text: '消耗明显更多 token，耗时更长', warning: true })
    expect(getThinkingLevelHint('max')).toEqual({ text: '单次推理使用最高档，耗时和 Token 用量较高。', warning: true })
    expect(getThinkingLevelHint(ULTRA_NOTCH).warning).toBe(true)
    expect(getThinkingLevelHint(ULTRA_NOTCH).text).toContain('子 Agent')
    expect(getThinkingLevelHint('persistent').warning).toBe(true)
    expect(getThinkingLevelHint('persistent').text).toContain('创作时实测择优')
    expect(getThinkingLevelHint('persistent').text).toContain('按需自动接续')
    expect(getThinkingLevelHint('persistent').text.split('\n')).toHaveLength(2)
    expect(getThinkingLevelHint('persistent').detail).toContain('达标或需授权即停')
    expect(getThinkingLevelHint('persistent').text).toContain('可早停')
    expect(getThinkingLevelHint('persistent').text).toContain('2 倍起步')
    expect(getThinkingLevelHint('persistent').text).toContain('约 3 倍 Max')
    expect(getThinkingLevelHint('persistent').detail).toContain('用量因任务而异')
    expect(getThinkingLevelHint('persistent').text).not.toContain('沿用 Ultra')
  })

  test('Given 关闭到高 When 取说明 Then 是普通提示而非警示', () => {
    for (const level of ['off', 'low', 'medium', 'high'] as const) {
      const hint = getThinkingLevelHint(level)
      expect(hint.warning).toBe(false)
      expect(hint.text.length).toBeGreaterThan(0)
    }
  })
})

describe('轨道几何', () => {
  test('档位位置等距，单档居中', () => {
    expect([0, 1, 2].map(i => levelRatio(i, 3))).toEqual([0, 0.5, 1])
    expect(levelRatio(0, 1)).toBe(0.5)
  })

  test('指针位置吸附到最近档位并限制在范围内', () => {
    expect(nearestLevelIndex(0.26, 6)).toBe(1)
    expect(nearestLevelIndex(0.49, 6)).toBe(2)
    expect(nearestLevelIndex(-0.3, 6)).toBe(0)
    expect(nearestLevelIndex(1.4, 6)).toBe(5)
    expect(nearestLevelIndex(0.7, 1)).toBe(0)
  })

  test('Given 轨道 264px、两端内缩 11px When 指针落在两端内缩区 Then 夹紧到首尾档', () => {
    expect(pointerLevelPosition(100 + 3, 100, 264, 11, 6)).toBe(0)
    expect(pointerLevelPosition(100 + 264 - 3, 100, 264, 11, 6)).toBe(5)
    expect(pointerLevelPosition(100 + 11, 100, 264, 11, 6)).toBe(0)
    expect(pointerLevelPosition(100 + 132, 100, 264, 11, 6)).toBeCloseTo(2.5, 10)
  })

  test('Given 轨道比内缩量还窄 When 换算指针 Then 返回 null', () => {
    expect(pointerLevelPosition(5, 0, 20, 11, 6)).toBeNull()
  })
})

describe('Ultra 刻度与提交', () => {
  const LEVELS: AgentThinkingLevel[] = ['off', 'low', 'medium', 'high', 'xhigh', 'max']

  test('主会话在最高档后追加 Ultra 和 Persistent，子会话不追加协作策略', () => {
    expect(getThinkingNotches(LEVELS, true)).toEqual([...LEVELS, 'ultra', 'persistent'])
    expect(getThinkingNotches(LEVELS, false)).toEqual(LEVELS)
    expect(getThinkingNotches([], true)).toEqual([])
    expect(getThinkingNotchIndex(LEVELS, 'high', 'standard')).toBe(3)
    expect(getThinkingNotchIndex(LEVELS, 'minimal', 'standard')).toBe(0)
    expect(getThinkingNotchIndex(LEVELS, 'off', 'ultra')).toBe(6)
    expect(getThinkingNotchIndex(LEVELS, 'off', 'persistent')).toBe(7)
    expect(getThinkingNotchIndex(LEVELS, 'high', undefined)).toBe(3)
  })

  test('协作模式之间来回切换时，只传会话策略，保留已存的模型档位', () => {
    expect(resolveThinkingCommit(LEVELS, 'max', 'standard', 6)).toEqual({ mode: 'ultra' })
    expect(resolveThinkingCommit(LEVELS, 'high', 'ultra', 7)).toEqual({ mode: 'persistent' })
    expect(resolveThinkingCommit(LEVELS, 'off', 'persistent', 6)).toEqual({ mode: 'ultra' })
    expect(resolveThinkingCommit(LEVELS, 'high', 'standard', 7)).toEqual({ mode: 'persistent' })
    expect(resolveThinkingCommit(LEVELS, 'max', 'ultra', 6)).toBeNull()
    expect(resolveThinkingCommit(LEVELS, 'max', 'persistent', 7)).toBeNull()
  })

  test('退出协作时同档只关协作，改档与关协作用一次提交完成', () => {
    for (const mode of ['ultra', 'persistent'] as const) {
      expect(resolveThinkingCommit(LEVELS, 'max', mode, 3)).toEqual({ mode: 'standard', level: 'high' })
      expect(resolveThinkingCommit(LEVELS, 'high', mode, 3)).toEqual({ mode: 'standard' })
    }
    expect(resolveThinkingCommit(LEVELS, 'medium', 'standard', 4)).toEqual({ mode: 'standard', level: 'xhigh' })
    expect(resolveThinkingCommit(LEVELS, 'medium', 'standard', 2)).toBeNull()
  })

  test('恢复默认时同时退出协作，仅当前档不同才写入模型默认档', () => {
    const defaultIndex = LEVELS.indexOf('medium')
    for (const mode of ['ultra', 'persistent'] as const) {
      expect(resolveThinkingCommit(LEVELS, 'max', mode, defaultIndex)).toEqual({ mode: 'standard', level: 'medium' })
      expect(resolveThinkingCommit(LEVELS, 'medium', mode, defaultIndex)).toEqual({ mode: 'standard' })
    }
    expect(resolveThinkingCommit(LEVELS, 'max', 'standard', defaultIndex)).toEqual({ mode: 'standard', level: 'medium' })
  })

  test('越界位置按可见刻度夹紧，子会话操作 End 也不会开启协作', () => {
    expect(resolveThinkingCommit(LEVELS, 'medium', 'standard', -3)).toEqual({ mode: 'standard', level: 'off' })
    expect(resolveThinkingCommit(LEVELS, 'medium', 'standard', 99)).toEqual({ mode: 'persistent' })
    expect(resolveThinkingCommit(LEVELS, 'medium', undefined, 99)).toEqual({ mode: 'standard', level: 'max' })
    expect(resolveThinkingCommit(LEVELS, 'medium', 'standard', Number.NaN)).toBeNull()
    expect(resolveThinkingCommit([], 'medium', 'standard', 0)).toBeNull()
  })

  test('Given Ultra 与 Persistent 相邻 When 跨档拖动 Then 两层交替显现，普通档和无策略面板不发光', () => {
    const notches = getThinkingNotches(['low', 'high'], true)
    const ultra = notches.indexOf('ultra')
    const persistent = notches.indexOf('persistent')
    expect(notchBlendWeight(1, persistent)).toBe(0)
    expect(notchBlendWeight(2.75, ultra)).toBe(0.25)
    expect(notchBlendWeight(2.75, persistent)).toBe(0.75)
    expect(notchBlendWeight(3, persistent)).toBe(1)
    expect(notchBlendWeight(1, getThinkingNotches(['low', 'high'], false).indexOf('persistent'))).toBe(0)
  })

  test('Given 旋钮在 Ultra 前一格与 Ultra 之间 When 取渐变层显现程度 Then 0 → 1 线性淡入，其余位置为 0', () => {
    expect(notchBlendWeight(0, 6)).toBe(0)
    expect(notchBlendWeight(4.9, 6)).toBe(0)
    expect(notchBlendWeight(5, 6)).toBe(0)
    expect(notchBlendWeight(5.25, 6)).toBeCloseTo(0.25, 10)
    expect(notchBlendWeight(5.5, 6)).toBeCloseTo(0.5, 10)
    expect(notchBlendWeight(6, 6)).toBe(1)
    expect(notchBlendWeight(6.5, 6)).toBe(0.5)
    expect(notchBlendWeight(7, 6)).toBe(0)
    expect(notchBlendWeight(5.5, -1)).toBe(0)
    expect(notchBlendWeight(Number.NaN, 6)).toBe(0)
  })
})

describe('拖动：磁吸整形（连续跟随，只在刻度附近有一点阻力）', () => {
  const COUNT = 7

  test('Given 指针正好在刻度或两刻度正中 When 整形 Then 目标就是指针位置（不动点），两端固定', () => {
    for (let notch = 0; notch < COUNT; notch += 1) {
      expect(magneticPosition(notch, COUNT)).toBeCloseTo(notch, 10)
    }
    for (let notch = 0; notch < COUNT - 1; notch += 1) {
      expect(magneticPosition(notch + 0.5, COUNT)).toBeCloseTo(notch + 0.5, 10)
    }
  })

  test('Given 指针连续扫过整条轨道 When 整形 Then 严格单调递增，旋钮不会倒退或原地停住（能看见每个中间位置）', () => {
    let previous = magneticPosition(0, COUNT)
    for (let p = 0.001; p <= COUNT - 1 + 1e-9; p += 0.001) {
      const shaped = magneticPosition(p, COUNT)
      expect(shaped).toBeGreaterThan(previous)
      previous = shaped
    }
  })

  test('Given 任意指针位置 When 整形 Then 结果始终在轨道范围内', () => {
    for (let p = -2; p <= COUNT + 2; p += 0.013) {
      const shaped = magneticPosition(p, COUNT)
      expect(shaped).toBeGreaterThanOrEqual(0)
      expect(shaped).toBeLessThanOrEqual(COUNT - 1)
    }
  })

  test('Given 整形前后 When 取最近刻度 Then 完全一致（松手落在哪一格与拖动时标题显示的一致）', () => {
    for (let p = 0; p <= COUNT - 1 + 1e-9; p += 0.0037) {
      expect(nearestNotchIndex(magneticPosition(p, COUNT), COUNT)).toBe(nearestNotchIndex(p, COUNT))
    }
  })

  test('Given 磁吸强度 k When 比较刻度上与两刻度之间的跟随速度 Then 刻度上约 (1−k) 倍、两刻度正中约 (1+k) 倍', () => {
    const slope = (p: number): number => (magneticPosition(p + 1e-4, COUNT) - magneticPosition(p - 1e-4, COUNT)) / 2e-4
    expect(slope(3)).toBeCloseTo(1 - KNOB_MAGNET_STRENGTH, 3)
    expect(slope(3.5)).toBeCloseTo(1 + KNOB_MAGNET_STRENGTH, 3)
    // 阻力是「轻」的：刻度上仍然有三成以上的速度，旋钮不会被卡住
    expect(slope(3)).toBeGreaterThan(0.3)
    expect(slope(3)).toBeLessThan(0.5)
  })

  test('Given 指针在刻度旁边一点 When 整形 Then 旋钮落在更靠近该刻度的一侧（被吸住）', () => {
    expect(magneticPosition(2.2, COUNT)).toBeLessThan(2.2)
    expect(magneticPosition(2.2, COUNT)).toBeGreaterThan(2)
    expect(magneticPosition(1.8, COUNT)).toBeGreaterThan(1.8)
    expect(magneticPosition(1.8, COUNT)).toBeLessThan(2)
  })

  test('Given 强度超出 0–1 或不是数字 When 整形 Then 夹到 0–1，仍保持单调', () => {
    expect(magneticPosition(2.3, COUNT, 0)).toBeCloseTo(2.3, 10)
    expect(magneticPosition(2.3, COUNT, 5)).toBeCloseTo(magneticPosition(2.3, COUNT, 1), 10)
    expect(magneticPosition(2.3, COUNT, Number.NaN)).toBeCloseTo(2.3, 10)
    let previous = -1
    for (let p = 0; p <= COUNT - 1; p += 0.01) {
      const shaped = magneticPosition(p, COUNT, 5)
      expect(shaped).toBeGreaterThanOrEqual(previous)
      previous = shaped
    }
  })

  test('Given 单刻度、非数字位置 When 整形 Then 不抛错', () => {
    expect(magneticPosition(0.7, 1)).toBe(0)
    expect(magneticPosition(Number.NaN, COUNT)).toBe(0)
    expect(magneticPosition(Number.POSITIVE_INFINITY, COUNT)).toBe(0)
  })

  test('Given 档位坐标 When 取最近刻度 Then 四舍五入并夹紧', () => {
    expect(nearestNotchIndex(2.49, COUNT)).toBe(2)
    expect(nearestNotchIndex(2.5, COUNT)).toBe(3)
    expect(nearestNotchIndex(-1, COUNT)).toBe(0)
    expect(nearestNotchIndex(99, COUNT)).toBe(COUNT - 1)
    expect(nearestNotchIndex(3.2, 1)).toBe(0)
    expect(nearestNotchIndex(Number.NaN, COUNT)).toBe(0)
  })
})

describe('拖动：按下锚点对齐', () => {
  const COUNT = 7

  test('Given 按在刻度 2 旁边 0.3 格 When 指针没动 Then 对应位置正好是刻度 2（旋钮不会一抖）', () => {
    expect(anchoredPointerPosition(2.3, 2.3, 2, COUNT)).toBeCloseTo(2, 10)
    expect(anchoredPointerPosition(1.8, 1.8, 2, COUNT)).toBeCloseTo(2, 10)
  })

  test('Given 任意按下位置 When 指针拖到轨道两端 Then 仍然一一对应到首尾刻度', () => {
    for (const [anchor, notch] of [[2.3, 2], [0.4, 0], [5.4, 5], [3.5, 4], [5.9, 6], [0, 0], [6, 6]] as const) {
      expect(anchoredPointerPosition(0, anchor, notch, COUNT)).toBeCloseTo(0, 10)
      expect(anchoredPointerPosition(COUNT - 1, anchor, notch, COUNT)).toBeCloseTo(COUNT - 1, 10)
    }
  })

  test('Given 任意按下位置 When 指针连续扫过轨道 Then 对应位置单调不减，且速度接近 1（不是另一套手感）', () => {
    for (const [anchor, notch] of [[2.3, 2], [0.4, 0], [5.4, 5], [3.5, 4]] as const) {
      let previous = -1
      for (let p = 0; p <= COUNT - 1 + 1e-9; p += 0.01) {
        const mapped = anchoredPointerPosition(p, anchor, notch, COUNT)
        expect(mapped).toBeGreaterThanOrEqual(previous - 1e-12)
        previous = mapped
      }
      // 按下点之后的斜率：(max − notch) / (max − anchor)；按下点最多偏离刻度 0.5 格，斜率仍在 0.75–1.25 之间
      if (anchor + 1.01 <= COUNT - 1) {
        const slope = anchoredPointerPosition(anchor + 1.01, anchor, notch, COUNT) - anchoredPointerPosition(anchor + 0.01, anchor, notch, COUNT)
        expect(slope).toBeGreaterThan(0.75)
        expect(slope).toBeLessThan(1.25)
      }
    }
  })

  test('Given 单刻度或非数字 When 对齐 Then 不抛错', () => {
    expect(anchoredPointerPosition(0.5, 0, 0, 1)).toBe(0)
    expect(anchoredPointerPosition(Number.NaN, 2, 2, COUNT)).toBeCloseTo(0, 10)
  })
})

describe('连续渐变颜色（OKLab）', () => {
  const LEVELS: AgentThinkingLevel[] = ['off', 'low', 'medium', 'high', 'xhigh', 'max']

  const channels = (hex: string): [number, number, number] => [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ]
  const maxChannelGap = (a: string, b: string): number => {
    const [ar, ag, ab] = channels(a)
    const [br, bg, bb] = channels(b)
    return Math.max(Math.abs(ar - br), Math.abs(ag - bg), Math.abs(ab - bb))
  }
  const linear = (channel: number): number => {
    const c = channel / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const luminance = (hex: string): number => {
    const [r, g, b] = channels(hex)
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
  }

  test('Given 整数位置 When 取颜色 Then 精确返回该档颜色', () => {
    LEVELS.forEach((level, index) => {
      expect(interpolateThinkingColor(LEVELS, index)).toBe(getThinkingLevelColor(level).solid)
    })
  })

  test('Given 浮点误差造成的近整数位置 When 取颜色 Then 仍是该档原色', () => {
    expect(interpolateThinkingColor(LEVELS, 3.0000000000000004)).toBe(getThinkingLevelColor('high').solid)
    expect(interpolateThinkingColor(LEVELS, 2.9999999999999996)).toBe(getThinkingLevelColor('high').solid)
  })

  test('Given 高到极高之间（蓝到紫） When 取中点 Then 既不是蓝也不是紫，亮度介于两者之间', () => {
    const blue = getThinkingLevelColor('high').solid
    const purple = getThinkingLevelColor('xhigh').solid
    const mid = interpolateThinkingColor(LEVELS, 3.5)
    expect(mid).not.toBe(blue)
    expect(mid).not.toBe(purple)
    expect(luminance(mid)).toBeGreaterThan(Math.min(luminance(blue), luminance(purple)))
    expect(luminance(mid)).toBeLessThan(Math.max(luminance(blue), luminance(purple)))
  })

  test('Given 极高到最大之间（紫到金） When 取中点 Then 既不是紫也不是金', () => {
    const purple = getThinkingLevelColor('xhigh').solid
    const gold = getThinkingLevelColor('max').solid
    const mid = interpolateThinkingColor(LEVELS, 4.5)
    expect(mid).not.toBe(purple)
    expect(mid).not.toBe(gold)
    expect(maxChannelGap(mid, purple)).toBeGreaterThan(20)
    expect(maxChannelGap(mid, gold)).toBeGreaterThan(20)
  })

  test('Given 紫到金的互补色过渡 When 取中段 Then 色度被补回一半，不会发灰（纯 OKLab 直线中点只有两端的约 1/4 鲜艳），也不会冲成纯红', () => {
    const spread = (hex: string): number => { const [r, g, b] = channels(hex); return Math.max(r, g, b) - Math.min(r, g, b) }
    const purple = getThinkingLevelColor('xhigh').solid
    const gold = getThinkingLevelColor('max').solid
    for (const position of [4.3, 4.5, 4.7]) {
      expect(spread(interpolateThinkingColor(LEVELS, position))).toBeGreaterThanOrEqual(0.45 * Math.min(spread(purple), spread(gold)))
    }
    // 绿通道不会塌到 0：整段都不是纯红 / 纯品红
    for (let position = 4; position <= 5 + 1e-9; position += 0.05) {
      expect(channels(interpolateThinkingColor(LEVELS, position))[1]).toBeGreaterThanOrEqual(80)
    }
  })

  test('Given 位置贴近某档 When 取颜色 Then 与该档颜色只差一个色阶左右（OKLab 往返无明显误差）', () => {
    for (let index = 0; index < LEVELS.length - 1; index += 1) {
      const level = getThinkingLevelColor(LEVELS[index]!).solid
      expect(maxChannelGap(interpolateThinkingColor(LEVELS, index + 0.001), level)).toBeLessThanOrEqual(2)
    }
  })

  test('Given 位置连续扫过整条轨道 When 逐步取颜色 Then 相邻两步（0.5% 档距）的颜色变化很小，没有跳变', () => {
    let previous = interpolateThinkingColor(LEVELS, 0)
    for (let position = 0.005; position <= 5 + 1e-9; position += 0.005) {
      const color = interpolateThinkingColor(LEVELS, position)
      // 金色的蓝通道接近 0，sRGB 伽马在那里很陡，末端一步最多差 11 个色阶；其余位置远小于此
      expect(maxChannelGap(previous, color)).toBeLessThanOrEqual(12)
      previous = color
    }
  })

  test('Given 位置越界或不是数字 When 取颜色 Then 夹紧到首尾档', () => {
    expect(interpolateThinkingColor(LEVELS, -3)).toBe(getThinkingLevelColor('off').solid)
    expect(interpolateThinkingColor(LEVELS, 99)).toBe(getThinkingLevelColor('max').solid)
    expect(interpolateThinkingColor(LEVELS, Number.NaN)).toBe(getThinkingLevelColor('off').solid)
  })

  test('Given 只有一档或没有档位 When 取颜色 Then 不抛错', () => {
    expect(interpolateThinkingColor(['high'], 0.7)).toBe(getThinkingLevelColor('high').solid)
    expect(interpolateThinkingColor([], 1)).toBe(getThinkingLevelColor('high').solid)
  })

  test('Given 刻度序列末尾多出 Ultra When 取颜色 Then 最大 → Ultra 是连续的：端点精确，中间是两者的混合，相邻两步没有跳变', () => {
    const notches = getThinkingNotches(LEVELS, true)
    expect(interpolateThinkingColor(notches, 5)).toBe(getThinkingLevelColor('max').solid)
    expect(interpolateThinkingColor(notches, 6)).toBe(getThinkingLevelColor('ultra').solid)
    const mid = interpolateThinkingColor(notches, 5.5)
    expect(mid).not.toBe(getThinkingLevelColor('max').solid)
    expect(mid).not.toBe(getThinkingLevelColor('ultra').solid)
    let previous = interpolateThinkingColor(notches, 5)
    for (let position = 5.005; position <= 6 + 1e-9; position += 0.005) {
      const color = interpolateThinkingColor(notches, position)
      expect(maxChannelGap(previous, color)).toBeLessThanOrEqual(3)
      previous = color
    }
    // 极高 → 最大 → Ultra 一路走下来也没有跳变
    previous = interpolateThinkingColor(notches, 4)
    for (let position = 4.005; position <= 6 + 1e-9; position += 0.005) {
      const color = interpolateThinkingColor(notches, position)
      expect(maxChannelGap(previous, color)).toBeLessThanOrEqual(12)
      previous = color
    }
  })

  test('Given 不含关闭档的序列 When 取颜色 Then 按序列下标插值', () => {
    const levels: AgentThinkingLevel[] = ['medium', 'high', 'max']
    expect(interpolateThinkingColor(levels, 1)).toBe(getThinkingLevelColor('high').solid)
    expect(interpolateThinkingColor(levels, 1.5)).not.toBe(getThinkingLevelColor('high').solid)
    expect(interpolateThinkingColor(levels, 2)).toBe(getThinkingLevelColor('max').solid)
  })
})

describe('旋钮运动（顺滑）', () => {
  const FRAME = 1 / 60
  /** 与真实组件一致：滑块圆心可动范围约 241px，到位误差 0.5px 以内视为肉眼已到 */
  const ARRIVAL_EPSILON = 0.5 / 241
  /** 一档 = 轨道的 1/5 */
  const ONE_STEP = 0.2

  /** 以固定帧长推进到到位，返回每帧状态（含起点） */
  const simulate = (start: KnobMotionState, dt: number, maxFrames = 240): KnobMotionState[] => {
    const frames = [start]
    let state = start
    for (let i = 0; i < maxFrames && !isKnobMotionSettled(state); i += 1) {
      state = stepKnobMotion(state, dt)
      frames.push(state)
    }
    return frames
  }

  /** 肉眼到位时间（毫秒）：第一次与目标相差不到 0.5px 的帧 */
  const arrivalMs = (frames: KnobMotionState[], dt: number): number => {
    const target = frames[0]!.target
    const index = frames.findIndex((frame) => Math.abs(frame.x - target) < ARRIVAL_EPSILON)
    return index < 0 ? Number.POSITIVE_INFINITY : index * dt * 1000
  }

  test('Given 滑过一档 When 60fps 推进 Then 约 160–260ms 到位（不是 4 帧的瞬移）', () => {
    const ms = arrivalMs(simulate({ x: 0.4, v: 0, target: 0.4 + ONE_STEP }, FRAME), FRAME)
    expect(ms).toBeGreaterThanOrEqual(160)
    expect(ms).toBeLessThanOrEqual(260)
  })

  test('Given 滑过整条轨道 When 60fps 推进 Then 约 260–420ms 到位，整条轨道比一档慢但不拖沓', () => {
    const full = arrivalMs(simulate({ x: 0, v: 0, target: 1 }, FRAME), FRAME)
    const one = arrivalMs(simulate({ x: 0.4, v: 0, target: 0.6 }, FRAME), FRAME)
    expect(full).toBeGreaterThanOrEqual(260)
    expect(full).toBeLessThanOrEqual(420)
    expect(full).toBeGreaterThan(one)
    expect(simulate({ x: 1, v: 0, target: 0 }, FRAME).length).toBeGreaterThan(10)
    expect(arrivalMs(simulate({ x: 1, v: 0, target: 0 }, FRAME), FRAME)).toBeCloseTo(full, 0)
  })

  test('Given 不同屏幕刷新率 When 推进同样的距离 Then 到位时间基本一致（积分与帧率无关）', () => {
    const oneStep = [30, 60, 120, 144].map((fps) => arrivalMs(simulate({ x: 0.4, v: 0, target: 0.6 }, 1 / fps, 600), 1 / fps))
    const fullTrack = [30, 60, 120, 144].map((fps) => arrivalMs(simulate({ x: 0, v: 0, target: 1 }, 1 / fps, 600), 1 / fps))
    expect(Math.max(...oneStep) - Math.min(...oneStep)).toBeLessThanOrEqual(70)
    expect(Math.max(...fullTrack) - Math.min(...fullTrack)).toBeLessThanOrEqual(70)
    for (const ms of oneStep) expect(ms).toBeGreaterThanOrEqual(150)
    for (const ms of fullTrack) expect(ms).toBeGreaterThanOrEqual(250)
  })

  test('Given 各种起点、目标和帧率 When 推进 Then 过冲不超过一档的 2%（实际为零）并精确落点', () => {
    for (const dt of [1 / 30, 1 / 60, 1 / 120, 1 / 144]) {
      for (const [from, to] of [[0, 1], [1, 0], [0, 0.2], [0.8, 0.6], [0.4, 0.41], [0.3, 0.9], [0.2, 0.8]] as const) {
        const direction = Math.sign(to - from)
        const frames = simulate({ x: from, v: 0, target: to }, dt, 600)
        for (const state of frames) {
          expect((to - state.x) * direction).toBeGreaterThanOrEqual(-ONE_STEP * 0.02)
          expect(state.x).toBeGreaterThanOrEqual(0)
          expect(state.x).toBeLessThanOrEqual(1)
        }
        const last = frames.at(-1)!
        expect(last.x).toBe(to)
        expect(last.v).toBe(0)
      }
    }
  })

  test('Given 从静止出发 When 开始滑动 Then 有加速过程：第一帧只走一小段，速度逐帧增大', () => {
    const frames = simulate({ x: 0.4, v: 0, target: 0.6 }, FRAME)
    expect(frames[1]!.x - frames[0]!.x).toBeLessThan(ONE_STEP * 0.12)
    expect(frames[1]!.v).toBeGreaterThan(0)
    expect(frames[2]!.v).toBeGreaterThan(frames[1]!.v)
    expect(frames[3]!.v).toBeGreaterThan(frames[2]!.v)
    // 起步加速度被限幅，速度不会在一帧内蹿到峰值
    expect(frames[1]!.v).toBeLessThanOrEqual(KNOB_MOTION_GLIDE.maxAcceleration * FRAME + 1e-9)
  })

  test('Given 滑向目标 When 过了速度峰值 Then 一路平滑减速直到停下（不是匀速撞停）', () => {
    for (const [from, to] of [[0.4, 0.6], [0, 1], [0.2, 0.8]] as const) {
      const frames = simulate({ x: from, v: 0, target: to }, FRAME)
      const speeds = frames.map((frame) => Math.abs(frame.v))
      const peak = speeds.indexOf(Math.max(...speeds))
      for (let i = peak + 1; i < speeds.length; i += 1) {
        expect(speeds[i]!).toBeLessThanOrEqual(speeds[i - 1]! + 1e-9)
      }
      // 收尾速度已经很小：落点处每帧位移不到 1px
      const beforeLast = frames.at(-2)!
      expect(Math.abs(beforeLast.v) * FRAME * 241).toBeLessThan(1)
    }
  })

  test('Given 任意推进 When 逐帧检查 Then 速度不超过上限、每帧加速度不超过上限', () => {
    const frames = simulate({ x: 0, v: 0, target: 1 }, FRAME)
    for (let i = 1; i < frames.length; i += 1) {
      expect(Math.abs(frames[i]!.v)).toBeLessThanOrEqual(KNOB_MOTION_GLIDE.maxSpeed + 1e-9)
      expect(Math.abs(frames[i]!.v - frames[i - 1]!.v)).toBeLessThanOrEqual(KNOB_MOTION_GLIDE.maxAcceleration * FRAME + 1e-9)
    }
  })

  test('Given 参数 When 检查稳定性规则 Then 满足 maxAcceleration/60 ≤ maxSpeed/2', () => {
    expect(KNOB_MOTION_GLIDE.maxAcceleration / 60).toBeLessThanOrEqual(KNOB_MOTION_GLIDE.maxSpeed / 2)
  })

  test('Given 已在目标上 When 推进 Then 保持不动并视为到位', () => {
    const state = stepKnobMotion({ x: 0.4, v: 0, target: 0.4 }, FRAME)
    expect(state).toEqual({ x: 0.4, v: 0, target: 0.4 })
    expect(isKnobMotionSettled(state)).toBe(true)
  })

  test('Given 滑行途中改变目标 When 继续推进 Then 位置与速度连续，不重播固定曲线', () => {
    let state: KnobMotionState = { x: 0, v: 0, target: 0.6 }
    for (let i = 0; i < 5; i += 1) state = stepKnobMotion(state, FRAME)
    const before = state
    expect(before.v).toBeGreaterThan(0)

    const retargeted = { ...before, target: 0.2 }
    // 改目标本身不碰位置与速度
    expect(retargeted.x).toBe(before.x)
    expect(retargeted.v).toBe(before.v)

    const next = stepKnobMotion(retargeted, FRAME)
    // 一帧内速度最多变 maxAcceleration·dt，位置只按速度推进，没有瞬移
    expect(Math.abs(next.v - before.v)).toBeLessThanOrEqual(KNOB_MOTION_GLIDE.maxAcceleration * FRAME + 1e-9)
    expect(Math.abs(next.x - before.x)).toBeLessThanOrEqual(KNOB_MOTION_GLIDE.maxSpeed * FRAME + 1e-9)

    const finish = simulate(retargeted, FRAME).at(-1)!
    expect(finish.x).toBe(0.2)
  })

  test('Given 滑行途中把目标改到身后 When 继续推进 Then 带着动量减速转向，每一帧位移都不超过 vmax·dt', () => {
    let state: KnobMotionState = { x: 0, v: 0, target: 0.9 }
    for (let i = 0; i < 8; i += 1) state = stepKnobMotion(state, FRAME)
    const velocityBefore = state.v
    state = { ...state, target: state.x - 0.03 }
    for (let i = 0; i < 90 && !isKnobMotionSettled(state); i += 1) {
      const next = stepKnobMotion(state, FRAME)
      expect(Math.abs(next.x - state.x)).toBeLessThanOrEqual(KNOB_MOTION_GLIDE.maxSpeed * FRAME + 1e-9)
      expect(Math.abs(next.v - state.v)).toBeLessThanOrEqual(KNOB_MOTION_GLIDE.maxAcceleration * FRAME + 1e-9)
      state = next
    }
    expect(velocityBefore).toBeGreaterThan(0)
    expect(isKnobMotionSettled(state)).toBe(true)
  })

  test('Given 滑行途中把目标改回前方 When 继续推进 Then 仍然落在新目标且不越界', () => {
    let state: KnobMotionState = { x: 0.1, v: 0, target: 0.9 }
    state = stepKnobMotion(state, FRAME)
    state = stepKnobMotion({ ...state, target: 0.3 }, FRAME)
    state = stepKnobMotion({ ...state, target: 0.7 }, FRAME)
    const finish = simulate(state, FRAME).at(-1)!
    expect(finish.x).toBe(0.7)
    expect(finish.v).toBe(0)
  })

  /** 7 个刻度（关闭…最大 + Ultra）时，指针从第 from 格匀速拖到第 to 格，每帧把目标改成磁吸整形后的位置；返回每帧旋钮状态 */
  const dragSweep = (from: number, to: number, seconds: number, count = 7): { state: KnobMotionState; target: number }[] => {
    const frames = Math.round(seconds * 60)
    let state: KnobMotionState = { x: from / (count - 1), v: 0, target: from / (count - 1) }
    const out: { state: KnobMotionState; target: number }[] = []
    for (let i = 1; i <= frames; i += 1) {
      const target = magneticPosition(from + ((to - from) * i) / frames, count) / (count - 1)
      state = stepKnobMotion({ ...state, target }, FRAME)
      out.push({ state, target })
    }
    return out
  }

  test('Given 指针匀速向前拖过整条轨道 When 目标每帧跟随磁吸整形后的指针 Then 旋钮位置单调前进、没有倒退，也没有一帧跳一大段', () => {
    const frames = dragSweep(0, 6, 1.5)
    let previous = 0
    for (const { state } of frames) {
      expect(state.x).toBeGreaterThanOrEqual(previous - 1e-12)
      // 指针平均 0.67 轨道/秒，刻度之间最快 1.55 倍；每帧远小于 3% 轨道（≈ 7px）
      expect(state.x - previous).toBeLessThan(0.03)
      previous = state.x
    }
    // 拖到头：旋钮追上指针（目标 = 最后一格）
    expect(frames.at(-1)!.state.x).toBeGreaterThan(0.95)
  })

  test('Given 指针反向拖回 When 目标每帧跟随 Then 旋钮单调后退，没有前冲', () => {
    const frames = dragSweep(6, 0, 1.5)
    let previous = 1
    for (const { state } of frames) {
      expect(state.x).toBeLessThanOrEqual(previous + 1e-12)
      previous = state.x
    }
  })

  test('Given 旋钮追着移动的目标 When 逐帧比较 Then 只是轻微落后（有柔和的滞后感），不会冲到目标前面，也不会落后超过半个刻度', () => {
    const frames = dragSweep(0, 6, 1.5)
    let maxLag = 0
    for (const { state, target } of frames) {
      expect(state.x - target).toBeLessThan(0.002)
      maxLag = Math.max(maxLag, target - state.x)
    }
    // 半个刻度 = 1/12 轨道
    expect(maxLag).toBeLessThan(1 / 12)
    expect(maxLag).toBeGreaterThan(0.005)
  })

  test('Given 指针停在两刻度之间 When 旋钮追上整形后的目标 Then 静止在磁吸位置（比指针更靠近最近刻度），松手前不提交也不动', () => {
    const raw = 2.4
    const target = magneticPosition(raw, 7) / 6
    const settled = simulate({ x: 2 / 6, v: 0, target }, FRAME).at(-1)!
    expect(settled.x).toBe(target)
    expect(settled.x * 6).toBeGreaterThan(2)
    expect(settled.x * 6).toBeLessThan(raw)
  })

  test('Given 松手时旋钮还停在磁吸位置 When 目标改为最近刻度 Then 平滑滑过去且不过冲、约 260ms 内到位', () => {
    // 指针在 0.4 格：磁吸位置约 0.35，最近刻度是第 0 格
    const hold = magneticPosition(0.4, 7) / 6
    const back = simulate({ x: hold, v: 0, target: 0 }, FRAME)
    for (const frame of back) expect(frame.x).toBeGreaterThanOrEqual(-1e-12)
    expect(back.at(-1)!.x).toBe(0)
    expect(back.length * FRAME * 1000).toBeLessThanOrEqual(400)
    // 指针在 0.6 格：磁吸位置约 0.65，最近刻度是第 1 格
    const holdForward = magneticPosition(0.6, 7) / 6
    const forward = simulate({ x: holdForward, v: 0, target: 1 / 6 }, FRAME)
    for (let i = 1; i < forward.length; i += 1) expect(forward[i]!.x).toBeGreaterThanOrEqual(forward[i - 1]!.x)
    expect(forward.at(-1)!.x).toBe(1 / 6)
    expect(arrivalMs(forward, FRAME)).toBeLessThanOrEqual(260)
  })

  test('Given 一次推进的间隔很长（切后台） When 推进 Then 帧长被限制，不会一步跳过一大段', () => {
    const state = stepKnobMotion({ x: 0, v: 0, target: 1 }, 5)
    expect(state.x).toBeLessThanOrEqual(0.5 + 1e-9)
    expect(state.x).toBeLessThan(0.2)
  })

  test('Given 在端点附近 When 推进 Then 夹在 0–1 内并停掉朝外的速度', () => {
    const state = stepKnobMotion({ x: 0.001, v: -5, target: 0 }, FRAME)
    expect(state.x).toBeGreaterThanOrEqual(0)
    expect(state.x).toBeLessThanOrEqual(0.001)
  })
})

describe('工具栏脑图标的提示文字', () => {
  const labels: Record<AgentThinkingLevel, string> = { off: '关闭', minimal: '最小', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最大' }
  const base = { isCodex: true, enabled: true, level: 'high' as AgentThinkingLevel, labels, fastMode: false }

  test('Given 带档位的模型 When 悬停 Then 只显示当前档位名', () => {
    expect(describeThinkingTrigger(base)).toBe('思考强度：高')
    expect(describeThinkingTrigger({ ...base, level: 'off', enabled: false })).toBe('思考强度：关闭')
    expect(describeThinkingTrigger({ ...base, level: 'max' })).toBe('思考强度：最大')
  })

  test('Given Ultra 开着 When 悬停 Then 显示 Ultra，不管已存档位是什么', () => {
    expect(describeThinkingTrigger({ ...base, mode: 'ultra', level: 'off' })).toBe('思考强度：Ultra')
    expect(describeThinkingTrigger({ ...base, mode: 'persistent', fastMode: true })).toBe('思考强度：Persistent · 持久模式 · 快速模式已开启')
    expect(describeThinkingTrigger({ ...base, mode: 'persistent', isCodex: false, capabilityLabel: '固定 · XHigh' })).toBe('Persistent · 持久模式 · 固定 · XHigh')
  })

  test('Given 快速模式开启 When 悬停 Then 并入一句「快速模式已开启」', () => {
    expect(describeThinkingTrigger({ ...base, fastMode: true })).toBe('思考强度：高 · 快速模式已开启')
    expect(FAST_MODE_ENABLED_LABEL).toBe('快速模式已开启')
  })

  test('Given 只有开 / 关的模型 When 悬停 Then 显示思考开启或关闭', () => {
    expect(describeThinkingTrigger({ ...base, isCodex: false, enabled: true })).toBe('思考：开启')
    expect(describeThinkingTrigger({ ...base, isCodex: false, enabled: false })).toBe('思考：关闭')
  })
})
