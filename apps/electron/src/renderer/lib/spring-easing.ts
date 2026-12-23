/**
 * 物理弹簧 → CSS `linear()` 缓动。
 *
 * 欠阻尼弹簧的位移曲线采样成 `linear(...)`，可直接用于 CSS transition 与 WAAPI，
 * 不需要在 JS 里逐帧计算。轻微过冲（约 2–4%）让落位有「吸」住的手感。
 */

export interface SpringEasing {
  /** 例：`linear(0, 0.12, 0.46, ...)` */
  easing: string
  /** 弹簧衰减到可忽略（包络 < 0.2%）所需毫秒数 */
  durationMs: number
  /** 曲线最大值；> 1 表示过冲 */
  peak: number
}

export interface SpringOptions {
  /** 阻尼比 ζ：<1 欠阻尼（有过冲）；越小越弹 */
  damping?: number
  /** 角频率 ω（rad/s）：越大越快 */
  frequency?: number
  /** 采样点数 */
  samples?: number
}

export function createSpringEasing({ damping = 0.72, frequency = 19, samples = 48 }: SpringOptions = {}): SpringEasing {
  const zeta = Math.min(0.999, Math.max(0.05, damping))
  const omega = Math.max(1, frequency)
  const dampedOmega = omega * Math.sqrt(1 - zeta * zeta)
  const duration = Math.log(500) / (zeta * omega)
  const position = (t: number): number => 1 - Math.exp(-zeta * omega * t)
    * (Math.cos(dampedOmega * t) + (zeta * omega / dampedOmega) * Math.sin(dampedOmega * t))

  const points: number[] = []
  let peak = 1
  for (let i = 0; i <= samples; i += 1) {
    const value = i === samples ? 1 : position((i / samples) * duration)
    peak = Math.max(peak, value)
    points.push(Number(value.toFixed(4)))
  }
  points[0] = 0
  return { easing: `linear(${points.join(', ')})`, durationMs: Math.round(duration * 1000), peak }
}

/** 列表拖拽使用的弹簧：快、稳、轻微过冲。 */
export const LIST_SPRING: SpringEasing = createSpringEasing({ damping: 0.74, frequency: 21 })
