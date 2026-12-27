/**
 * 思考强度的配色、说明文案、刻度映射与滑块运动模型。
 *
 * Ultra、Persistent 是最高档后的两种会话策略，均保留已存的普通档位。
 * 拖动手感：旋钮在整条轨道上连续跟随指针（能看见每个中间位置和颜色渐变），只在刻度附近有一点磁吸式的阻力
 * （指针位置经正弦磁吸曲线整形），再由一条连续的运动律带着轻微惯性追过去；松手滑向最近刻度；
 * 颜色按旋钮的实时位置在 OKLab 空间里连续渐变。
 * 全部是纯函数，供选择器组件、工具栏图标与测试共用。
 */

import type { AgentThinkingLevel, AgentThinkingSelection } from '@proma/shared'

export type ThinkingTone = 'off' | 'blue' | 'purple' | 'gold' | 'ultra' | 'persistent'
export type ThinkingMode = AgentThinkingSelection['mode']

export const ULTRA_NOTCH = 'ultra' as const
export const PERSISTENT_NOTCH = 'persistent' as const

export type ThinkingNotch = AgentThinkingLevel | typeof ULTRA_NOTCH | typeof PERSISTENT_NOTCH

export const ULTRA_LABEL = 'Ultra'
export const PERSISTENT_LABEL = 'Persistent · 持久模式'

export interface ThinkingLevelColor {
  tone: ThinkingTone
  /** 实心色：滑块、图标、文字 */
  solid: string
  /** 渐变终点色：同色系更亮/更深一档，用于滑块高光 */
  accent: string
}

const COLORS: Record<ThinkingNotch, ThinkingLevelColor> = {
  off: { tone: 'off', solid: '#8b8f98', accent: '#a9adb6' },
  minimal: { tone: 'blue', solid: '#7ab8ff', accent: '#a5d0ff' },
  low: { tone: 'blue', solid: '#5aa9ff', accent: '#8cc4ff' },
  medium: { tone: 'blue', solid: '#3b82f6', accent: '#6aa3fb' },
  high: { tone: 'blue', solid: '#2563eb', accent: '#4f86f5' },
  xhigh: { tone: 'purple', solid: '#8b5cf6', accent: '#b18cff' },
  max: { tone: 'gold', solid: '#f2a900', accent: '#ffd45c' },
  // Ultra 底色比最大略深一点的琥珀：最大 → Ultra 之间的颜色渐变走这一小段，渐变层与流光再叠在上面（见 globals.css 的 .thinking-ultra-*）
  ultra: { tone: 'ultra', solid: '#ee9a00', accent: '#ffd45c' },
  persistent: { tone: 'persistent', solid: '#0d9488', accent: '#2dd4bf' },
}

export function getThinkingLevelColor(level: ThinkingNotch): ThinkingLevelColor {
  return COLORS[level] ?? COLORS.high
}

// ---- 连续渐变：OKLab 插值 ----

type Vec3 = readonly [number, number, number]

function srgbToLinear(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function linearToSrgb(linear: number): number {
  const c = Math.min(1, Math.max(0, linear))
  return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)
}

/** #rrggbb → OKLab（L, a, b）；格式不对时按黑色处理。 */
function hexToOklab(hex: string): Vec3 {
  const value = /^#([0-9a-f]{6})$/i.exec(hex)?.[1] ?? '000000'
  const r = srgbToLinear(parseInt(value.slice(0, 2), 16))
  const g = srgbToLinear(parseInt(value.slice(2, 4), 16))
  const b = srgbToLinear(parseInt(value.slice(4, 6), 16))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

/** OKLab → #rrggbb（超出 sRGB 色域的通道夹到边界）。 */
function oklabToHex([lightness, a, b]: Vec3): string {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  const channels = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
  return `#${channels.map((c) => Math.round(linearToSrgb(c)).toString(16).padStart(2, '0')).join('')}`
}

/** 色度补偿强度：0 为纯 OKLab 直线插值（互补色之间会发灰），1 为完全补回（紫金之间会冲到纯红） */
const CHROMA_COMPENSATION = 0.5

/** 位置贴近整数档位的容差：此时直接返回该档的原色，避免浮点误差让静止颜色偏离一个色阶。 */
const COLOR_SNAP_EPSILON = 1e-4

/**
 * 旋钮连续位置（0 … levels.length-1，可带小数）对应的颜色：在相邻两档的实心色之间用 OKLab 插值，
 * 亮度与色相方向按 OKLab 直线走，蓝→紫的过渡不会像 sRGB 直插那样发暗。
 * 紫与金几乎是互补色，OKLab 直线中点会穿过灰轴附近、变成发灰的玫瑰褐，所以再把色度（饱和度）
 * 朝「两端色度的线性插值」补回一半：紫 → 兰紫 → 玫红 → 珊瑚 → 琥珀 → 金，不发灰，也不会冲成纯红（纯红像报错色）。
 * 整数位置原样返回该档颜色；超出范围夹紧到首尾档。
 */
export function interpolateThinkingColor(levels: readonly ThinkingNotch[], position: number): string {
  if (levels.length === 0) return COLORS.high.solid
  const max = levels.length - 1
  const clamped = Math.min(max, Math.max(0, Number.isFinite(position) ? position : 0))
  const lowerIndex = Math.floor(clamped)
  const fraction = clamped - lowerIndex
  const lower = getThinkingLevelColor(levels[lowerIndex] ?? levels[0]!).solid
  if (fraction < COLOR_SNAP_EPSILON || lowerIndex >= max) return lower
  const upper = getThinkingLevelColor(levels[lowerIndex + 1] ?? levels[max]!).solid
  if (fraction > 1 - COLOR_SNAP_EPSILON) return upper
  const from = hexToOklab(lower)
  const to = hexToOklab(upper)
  const lightness = from[0] + (to[0] - from[0]) * fraction
  let a = from[1] + (to[1] - from[1]) * fraction
  let b = from[2] + (to[2] - from[2]) * fraction
  // 色度补偿：把直线插值得到的色度拉回两端色度的线性插值
  const lerpedChroma = Math.hypot(a, b)
  const targetChroma = Math.hypot(from[1], from[2]) * (1 - fraction) + Math.hypot(to[1], to[2]) * fraction
  if (lerpedChroma > 1e-6) {
    const scale = (lerpedChroma + (targetChroma - lerpedChroma) * CHROMA_COMPENSATION) / lerpedChroma
    a *= scale
    b *= scale
  }
  return oklabToHex([lightness, a, b])
}

// ---- 档位说明 ----

export interface ThinkingLevelHint {
  text: string
  /** 完整的边界说明不挤占两行滑块提示。 */
  detail?: string
  /** 为 true 时按「成本提示」展示（警示色 + 图标） */
  warning: boolean
}

const LEVEL_HINTS: Partial<Record<ThinkingNotch, ThinkingLevelHint>> = {
  off: { text: '不思考，直接回答', warning: false },
  minimal: { text: '几乎不思考，最快', warning: false },
  low: { text: '更快，适合简单问题', warning: false },
  medium: { text: '速度与质量平衡', warning: false },
  high: { text: '更深入，适合复杂任务', warning: false },
  xhigh: { text: '消耗明显更多 token，耗时更长', warning: true },
  max: { text: '单次推理使用最高档，耗时和 Token 用量较高。', warning: true },
  ultra: { text: '探索不同方案，按需派子 Agent 复核。\n可能消耗更多 Token。', warning: true },
  persistent: {
    text: '创作时实测择优，按需自动接续，可早停。\n复杂任务 2 倍起步，目标约 3 倍 Max。',
    detail: '只复核当前任务，达标或需授权即停。用量因任务而异。',
    warning: true,
  },
}

/** 滑块下方的说明与用量提示。 */
export function getThinkingLevelHint(level: ThinkingNotch): ThinkingLevelHint {
  return LEVEL_HINTS[level] ?? { text: '', warning: false }
}

// ---- 协作策略只在主会话的滑条末尾出现，不进入模型档位列表 ----

export function getThinkingNotches(levels: readonly AgentThinkingLevel[], withCollaboration: boolean): ThinkingNotch[] {
  return withCollaboration && levels.length > 0 ? [...levels, ULTRA_NOTCH, PERSISTENT_NOTCH] : [...levels]
}

export function getThinkingNotchIndex(levels: readonly AgentThinkingLevel[], value: AgentThinkingLevel, mode?: ThinkingMode): number {
  if (mode === 'persistent' && levels.length) return levels.length + 1
  if (mode === 'ultra' && levels.length) return levels.length
  return Math.max(0, levels.indexOf(value))
}

/** 只有手动改到另一个普通档位时才写 level，保留原来的默认档保存逻辑。 */
export function resolveThinkingCommit(
  levels: readonly AgentThinkingLevel[],
  value: AgentThinkingLevel,
  mode: ThinkingMode | undefined,
  landedIndex: number,
): AgentThinkingSelection | null {
  if (levels.length === 0 || !Number.isFinite(landedIndex)) return null
  const notches = getThinkingNotches(levels, mode !== undefined)
  const notch = notches[nearestNotchIndex(landedIndex, notches.length)]!
  if (notch === ULTRA_NOTCH || notch === PERSISTENT_NOTCH) return notch === mode ? null : { mode: notch }
  if (notch !== value) return { mode: 'standard', level: notch }
  return mode && mode !== 'standard' ? { mode: 'standard' } : null
}

/**
 * 各策略的渐变层在相邻刻度之间交叉淡化，离开相邻区间就停止流光。
 */
export function notchBlendWeight(position: number, notchIndex: number): number {
  if (notchIndex < 0 || !Number.isFinite(position)) return 0
  return Math.max(0, 1 - Math.abs(position - notchIndex))
}

// ---- 轨道几何 ----

/** 某档位在轨道上的位置，0–1；只有一档时居中。 */
export function levelRatio(index: number, count: number): number {
  return count > 1 ? Math.min(1, Math.max(0, index / (count - 1))) : 0.5
}

/** 指针位置（0–1）吸附到最近的档位索引。 */
export function nearestLevelIndex(ratio: number, count: number): number {
  if (count <= 1) return 0
  return Math.min(count - 1, Math.max(0, Math.round(ratio * (count - 1))))
}

/**
 * 指针横坐标 → 档位坐标（0 … count-1，连续，已夹紧）。
 * 旋钮圆心只能在轨道两端各内缩 endInset 的范围内活动，所以指针也按这一段换算，
 * 拖到最左/最右一定命中端点档位。轨道过窄返回 null。
 */
export function pointerLevelPosition(
  clientX: number,
  trackLeft: number,
  trackWidth: number,
  endInset: number,
  count: number,
): number | null {
  const usable = trackWidth - endInset * 2
  if (usable <= 0 || count <= 0) return null
  const ratio = Math.min(1, Math.max(0, (clientX - trackLeft - endInset) / usable))
  return ratio * Math.max(0, count - 1)
}

// ---- 拖动：连续跟随 + 刻度附近的磁吸阻力 ----

/**
 * 磁吸强度 k（0–1）：指针位置经 p − k·sin(2πp)/(2π) 整形后才交给旋钮去追。
 * 导数 1 − k·cos(2πp)：刻度上只有 1−k（旋钮比指针慢，像被吸住），两个刻度正中是 1+k（旋钮比指针快，很快滑出去）；
 * k ≤ 1 时处处单调、不会倒退，所以旋钮永远在连续地动，只是经过刻度时慢一点。
 * 旋钮追目标的运动律本身会把这种速度起伏抹平一部分（实测指针 2 档/秒时，k=0.45 的旋钮最低只降到 0.62 倍指针速度，
 * k=0.55 为 0.53，k=0.6 为 0.49，k=0.65 为 0.45），所以取 0.6：平滑之后刻度上约 0.5 倍速、两刻度之间约 1.5 倍速。
 * 想调手感只改这一个常量：越大刻度越「吸」，越小越像无阻力跟手。
 */
export const KNOB_MAGNET_STRENGTH = 0.6

/**
 * 磁吸整形：档位坐标（0 … count-1，连续）→ 旋钮应追的目标坐标。
 * 整数点（每个刻度）与半整数点（两刻度正中）都是不动点，两端也固定，所以整形不改变「最近刻度」的判定：
 * round(整形后) 恒等于 round(整形前)，松手落在哪一格与拖动时标题显示的一致。
 */
export function magneticPosition(position: number, count: number, strength: number = KNOB_MAGNET_STRENGTH): number {
  if (count <= 1) return 0
  const max = count - 1
  const p = Math.min(max, Math.max(0, Number.isFinite(position) ? position : 0))
  const k = Math.min(1, Math.max(0, Number.isFinite(strength) ? strength : 0))
  return Math.min(max, Math.max(0, p - (k * Math.sin(2 * Math.PI * p)) / (2 * Math.PI)))
}

/**
 * 按下时的指针与旋钮对齐：按在滑块边缘（或点轨道别处）时，旋钮先去最近的刻度，指针可能偏在刻度一侧；
 * 这里用一条分段线性映射，让「按下的指针位置」恰好对应「按下时停靠的刻度」，旋钮不会因为偏移而一抖，
 * 同时轨道两端仍然一一对应（拖到最右一定是最后一格）。
 * - position：指针当前的档位坐标；anchor：按下时的指针档位坐标；notch：按下时停靠的刻度下标。
 */
export function anchoredPointerPosition(position: number, anchor: number, notch: number, count: number): number {
  if (count <= 1) return 0
  const max = count - 1
  const clamp = (value: number): number => Math.min(max, Math.max(0, Number.isFinite(value) ? value : 0))
  const p = clamp(position)
  const a = clamp(anchor)
  const n = clamp(notch)
  if (p <= a) return a > 1e-9 ? (p * n) / a : n
  return max - a > 1e-9 ? n + ((p - a) * (max - n)) / (max - a) : n
}

/** 档位坐标 → 最近的刻度下标（夹紧） */
export function nearestNotchIndex(position: number, count: number): number {
  if (count <= 1) return 0
  return Math.min(count - 1, Math.max(0, Math.round(Number.isFinite(position) ? position : 0)))
}

// ---- 旋钮运动：由位置误差算期望速度，再用速度差算加速度 ----

/** 旋钮在轨道上的运动状态；x / target 为 0–1 的轨道比例，v 的单位是「轨道/秒」。 */
export interface KnobMotionState {
  x: number
  v: number
  target: number
}

export interface KnobMotionParams {
  /** 位置误差 → 期望速度的线性增益（1/s）：决定尾段「收」得多快 */
  gain: number
  /** 刹车减速度，仅用来限制「还能刹住的最大速度」 */
  brake: number
  /** 速度跟踪增益（1/s）：越大越接近 bang-bang，越小起步越柔 */
  track: number
  /** 加速度上限：决定起步有多柔 */
  maxAcceleration: number
  /** 速度上限：决定整条轨道的滑行时长 */
  maxSpeed: number
  /** 到位判定：位置误差阈值 */
  epsilonPosition: number
  /** 到位判定：速度阈值 */
  epsilonSpeed: number
}

/**
 * 顺滑手感：60fps 下滑过一档约 200ms（到位误差 1px 内）、整条轨道约 350ms；起步有加速过程、收尾缓缓减速，无回弹。
 * 调参时保持 maxAcceleration / 60 ≤ maxSpeed / 2，否则一帧内速度可翻转，控制器退化成来回振荡。
 */
export const KNOB_MOTION_GLIDE: KnobMotionParams = {
  gain: 14,
  brake: 50,
  track: 42,
  maxAcceleration: 60,
  maxSpeed: 5,
  epsilonPosition: 0.0015,
  epsilonSpeed: 0.02,
}

/** 单帧时长上限（秒）：切后台回来或卡顿时，不让旋钮一帧跳一大段。 */
export const KNOB_MAX_FRAME_SECONDS = 0.05

/** 内部积分步长上限（秒）：把一帧切成不超过 1/240s 的小步，让手感与屏幕刷新率无关。 */
const MAX_SUBSTEP_SECONDS = 1 / 240

function clampAbs(value: number, limit: number): number {
  return Math.min(limit, Math.max(-limit, value))
}

/** 是否已到位（位置与速度都足够小），到位后可以停掉帧循环。 */
export function isKnobMotionSettled(state: KnobMotionState, params: KnobMotionParams = KNOB_MOTION_GLIDE): boolean {
  return Math.abs(state.target - state.x) < params.epsilonPosition && Math.abs(state.v) < params.epsilonSpeed
}

/** 一个积分小步（纯函数）。 */
function integrateKnobMotion(state: KnobMotionState, step: number, params: KnobMotionParams): KnobMotionState {
  const error = state.target - state.x
  const desiredSpeed = Math.min(
    params.gain * Math.abs(error),
    Math.sqrt(2 * params.brake * Math.abs(error)),
    params.maxSpeed,
  )
  const desiredVelocity = Math.sign(error) * desiredSpeed
  const acceleration = clampAbs(params.track * (desiredVelocity - state.v), params.maxAcceleration)
  const velocity = clampAbs(state.v + acceleration * step, params.maxSpeed)

  // 本步朝着目标走、且位移已够到目标：直接精确落点，避免量化冲过头再弹回。
  // 若旋钮正背离新目标（中途反向），不能在这里落点，否则位置会瞬移，速度也被清零。
  const approaching = Math.sign(velocity) === Math.sign(error)
  if (error !== 0 && approaching && Math.abs(velocity * step) >= Math.abs(error)) {
    return { x: state.target, v: 0, target: state.target }
  }

  const rawX = state.x + velocity * step
  const x = Math.min(1, Math.max(0, rawX))
  // 被端点夹住时同时停掉朝外的速度，否则会在端点顶着抖
  const v = x !== rawX ? 0 : velocity
  const next: KnobMotionState = { x, v, target: state.target }
  return isKnobMotionSettled(next, params) ? { x: state.target, v: 0, target: state.target } : next
}

/**
 * 运动单步（纯函数，返回新状态）。
 *
 * 目标可以随时改（换档、拖动拉伸都会每帧改目标），位置与速度不会被重置：中途改目标只会让速度平滑地转向，
 * 不会重播固定曲线。期望速度取三者最小：K·|e|（线性映射，收尾呈指数衰减）、√(2·A·|e|)（刹车上限）、vmax；
 * 加速度由速度差连续算出并限幅，起步因此有一段加速过程；一帧内部再切成 ≤1/240s 的小步积分，
 * 所以 30 / 60 / 144Hz 下的运动一致。
 */
export function stepKnobMotion(
  state: KnobMotionState,
  dt: number,
  params: KnobMotionParams = KNOB_MOTION_GLIDE,
): KnobMotionState {
  const total = Math.min(KNOB_MAX_FRAME_SECONDS, Math.max(0, dt))
  const count = Math.max(1, Math.ceil(total / MAX_SUBSTEP_SECONDS - 1e-9))
  let current = state
  for (let i = 0; i < count; i += 1) current = integrateKnobMotion(current, total / count, params)
  return current
}

// ---- 工具栏脑图标的提示文字 ----

/** 快速模式开启时的提示文字（脑图标角标的 aria-label，也并入悬停提示） */
export const FAST_MODE_ENABLED_LABEL = '快速模式已开启'

export interface ThinkingTriggerTextInput {
  /** 是否是带档位滑条的模型（false = 只有开 / 关两种状态） */
  isCodex: boolean
  /** 思考当前是否生效（Ultra 开着时一定为 true） */
  enabled: boolean
  mode?: ThinkingMode
  capabilityLabel?: string
  level: AgentThinkingLevel
  labels: Record<AgentThinkingLevel, string>
  fastMode: boolean
}

/**
 * 工具栏脑图标的悬停提示与 aria-label：只说当前档位名（或开 / 关），快速模式开启时再并入一句。
 * 例：「思考强度：高」「思考强度：Ultra · 快速模式已开启」「思考：关闭」。
 */
export function describeThinkingTrigger(input: ThinkingTriggerTextInput): string {
  let text: string
  if (input.mode === 'ultra' || input.mode === 'persistent') {
    const label = input.mode === 'ultra' ? ULTRA_LABEL : PERSISTENT_LABEL
    text = input.isCodex ? `思考强度：${label}` : `${label} · ${input.capabilityLabel ?? '思考：开启'}`
  } else if (!input.isCodex) text = input.capabilityLabel ?? (input.enabled ? '思考：开启' : '思考：关闭')
  else text = `思考强度：${input.labels[input.level]}`
  return input.fastMode ? `${text} · ${FAST_MODE_ENABLED_LABEL}` : text
}
