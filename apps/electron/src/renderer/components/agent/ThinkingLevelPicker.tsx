/**
 * 思考强度选择器：Codex 式紧凑面板。
 *
 * - 头部三列：左为快速模式开关（仅 Codex 可用时出现），中为当前档位大字与所用模型（点击打开模型选择器），
 *   右为「恢复默认」；两端没有内容时仍占位，标题始终居中；
 * - 滑条：粗胶囊轨道，滑块左侧用颜色填充，白色圆滑块略高于轨道，每个刻度一个小圆点；
 * - 主会话在模型档位后追加 Ultra 和 Persistent。Ultra 沿用金色流光，Persistent 沿弧面流光并带无限符号。
 * - 拖动手感：旋钮在整条轨道上连续跟随指针，能一直看到中间位置与颜色渐变；只在刻度附近有一点磁吸式阻力
 *   （指针位置先经 magneticPosition 整形：刻度上约 0.45 倍速，两刻度之间约 1.55 倍速）。
 *   旋钮再用 rAF 驱动的连续运动律去追整形后的目标（无回弹、中途改目标不重置速度），所以有一点柔和的滞后；
 *   松手滑向最近的刻度并提交；
 * - 填充色、小圆点与标题颜色每帧按滑块的实时位置在相邻刻度色之间连续渐变（OKLab），所以由 rAF 直接写 style；
 * - 标题在拖动中实时变化，松手 / 点击轨道 / 键盘才提交；按住时滑块轻微放大；
 * - 极高、最大与 Ultra 在滑条下方给出成本警示；系统开启「减少动态效果」时无跟随、无滑动、无流光，
 *   滑块直接跳到最近刻度，颜色即刻度色。
 */

import * as React from 'react'
import { PersistentGlass } from './PersistentGlass'
import { ChevronRight, Infinity as InfinityIcon, RotateCcw, TriangleAlert, Zap } from 'lucide-react'
import type { AgentThinkingLevel, AgentThinkingSelection } from '@proma/shared'
import { cn } from '@/lib/utils'
import { iconButtonNoRingFocusClass } from '@/components/ui/icon-button-styles'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  KNOB_MAX_FRAME_SECONDS,
  PERSISTENT_LABEL,
  PERSISTENT_NOTCH,
  ULTRA_LABEL,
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
  nearestNotchIndex,
  pointerLevelPosition,
  resolveThinkingCommit,
  stepKnobMotion,
  notchBlendWeight,
  type KnobMotionState,
  type ThinkingMode,
  type ThinkingNotch,
} from './thinking-level-style'

/** 轨道高度（px） */
const TRACK_HEIGHT = 22
/** 滑块直径（px），略高于轨道 */
const KNOB_SIZE = 26
/** 滑块圆心活动范围两端的内缩量：半个轨道高度，使最左/最右的滑块正好落在圆头里 */
const END_INSET = TRACK_HEIGHT / 2
/** 小圆点直径（px） */
const DOT_SIZE = 3
/** 小圆点：滑块已经过 → 白，未到 → 灰 */
const DOT_REACHED_COLOR = 'rgb(255 255 255 / 0.9)'
const DOT_IDLE_COLOR = 'hsl(var(--foreground) / 0.28)'
/** 小圆点由灰渐变到白所跨的距离（刻度单位）：小于滑块半径，整个过渡都发生在滑块底下 */
const DOT_BLEND_STEPS = 0.3
/** 按住时滑块放大的倍数与回弹时长 */
const KNOB_PRESSED_SCALE = 1.05
const KNOB_PRESS_TRANSITION = 'transform 150ms cubic-bezier(0.2, 0.8, 0.2, 1)'
/** 标题文字的中性色（关闭档用） */
const TITLE_NEUTRAL_COLOR = 'hsl(var(--foreground))'
/** 第一帧没有上一帧时间可参照，按 60fps 估算 */
const NOMINAL_FRAME_SECONDS = 1 / 60

/**
 * Ultra 填充里闪烁的四角星：中心位置（相对填充区宽度 / 距顶 px，轨道高 22）、大小（px）、一圈时长与相位（负延迟 = 已经在中途）。
 * 故意错开时长、相位、大小与高低，闪烁才不齐步走；都在填充区靠左 82% 以内，不会被右端的滑块盖住。
 */
const ULTRA_SPARKS: readonly { left: string; top: number; size: number; duration: number; delay: number }[] = [
  { left: '8%', top: 7, size: 8, duration: 2.1, delay: -0.3 },
  { left: '20%', top: 15, size: 11, duration: 2.6, delay: -1.7 },
  { left: '32%', top: 7, size: 7, duration: 1.9, delay: -1.0 },
  { left: '44%', top: 14, size: 13, duration: 2.4, delay: -0.6 },
  { left: '56%', top: 8, size: 9, duration: 2.0, delay: -1.4 },
  { left: '68%', top: 15, size: 10, duration: 2.7, delay: -2.2 },
  { left: '80%', top: 8, size: 7, duration: 1.8, delay: -0.8 },
]

const FAST_MODE_LABEL = '快速模式：优先响应，消耗更多额度'

/** 头部两端图标按钮的共用样式 */
const HEADER_BUTTON_CLASS = cn(
  'flex size-7 shrink-0 items-center justify-center rounded-md transition-colors',
  'disabled:pointer-events-none disabled:opacity-40',
  'focus-visible:bg-foreground/10',
  iconButtonNoRingFocusClass,
)

export interface ThinkingFastModeProps {
  enabled: boolean
  disabled: boolean
  onToggle: () => void
}

interface ThinkingLevelPickerProps {
  levels: readonly AgentThinkingLevel[]
  value: AgentThinkingLevel
  labels: Record<AgentThinkingLevel, string>
  /** 松手 / 点击 / 键盘 / 恢复默认时提交；没有变化时不会调用 */
  onCommit: (action: AgentThinkingSelection) => void
  disabled?: boolean
  /** 仅主会话提供，缺省时仅显示模型支持的档位。 */
  mode?: ThinkingMode
  /** 当前模型的默认档位；缺省或不在档位列表中时不显示「恢复默认」 */
  defaultLevel?: AgentThinkingLevel
  /** 当前模型的显示名；与 onOpenModelSelector 同时提供时，标题下方显示可点击的模型行 */
  modelName?: string
  onOpenModelSelector?: () => void
  /** 提供时在头部左侧显示快速模式开关 */
  fastMode?: ThinkingFastModeProps
}

/** 轨道比例（0–1）→ 滑块圆心 / 填充右缘的 CSS 水平坐标 */
function trackOffset(ratio: number): string {
  return `calc(${END_INSET}px + (100% - ${END_INSET * 2}px) * ${ratio})`
}

/** 小圆点颜色：滑块圆心到达该刻度前的一小段距离内由灰渐变到白；两端取常量，避免静止时出现混色字符串。 */
function dotColorAt(position: number, index: number): string {
  const reach = Math.min(1, Math.max(0, (position - index) / DOT_BLEND_STEPS + 1))
  if (reach >= 0.999) return DOT_REACHED_COLOR
  if (reach <= 0.001) return DOT_IDLE_COLOR
  return `color-mix(in srgb, ${DOT_REACHED_COLOR} ${(reach * 100).toFixed(1)}%, ${DOT_IDLE_COLOR})`
}

/** 标题颜色：与填充同色；关闭档用前景色，所以关闭 → 第一个有色档之间向前景色混合。 */
function titleColorAt(notches: readonly ThinkingNotch[], position: number, fillColor: string): string {
  const firstColored = notches[1]
  if (notches[0] !== 'off' || firstColored === undefined || position >= 1) return fillColor
  const share = Math.max(0, position)
  if (share < 0.001) return TITLE_NEUTRAL_COLOR
  return `color-mix(in oklab, ${getThinkingLevelColor(firstColored).solid} ${(share * 100).toFixed(1)}%, ${TITLE_NEUTRAL_COLOR})`
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = React.useState<boolean>(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  React.useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (): void => setReduced(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return reduced
}

export function ThinkingLevelPicker({
  levels,
  value,
  labels,
  onCommit,
  disabled = false,
  mode,
  defaultLevel,
  modelName,
  onOpenModelSelector,
  fastMode,
}: ThinkingLevelPickerProps): React.ReactElement {
  const trackRef = React.useRef<HTMLDivElement>(null)
  const knobRef = React.useRef<HTMLDivElement>(null)
  const fillRef = React.useRef<HTMLDivElement>(null)
  const persistentLayerRef = React.useRef<HTMLDivElement>(null)
  const persistentKnobRef = React.useRef<HTMLDivElement>(null)
  const ultraLayerRef = React.useRef<HTMLDivElement>(null)
  /** 轨道外缘光晕（宽度跟随填充）与滑块金环：都按 Ultra 的显现程度写 opacity / display */
  const ultraHaloRef = React.useRef<HTMLDivElement>(null)
  const ultraKnobGlowRef = React.useRef<HTMLDivElement>(null)
  const labelRef = React.useRef<HTMLSpanElement>(null)
  const pressedRef = React.useRef(false)
  /** 按下时的指针档位坐标与停靠刻度：拖动按它做分段线性对齐，按在滑块边缘不会让旋钮瞬间一抖 */
  const anchorRef = React.useRef({ position: 0, notch: 0 })
  const reduced = useReducedMotion()
  const reducedRef = React.useRef(reduced)
  reducedRef.current = reduced

  const ultraSupported = mode !== undefined
  const notches = getThinkingNotches(levels, ultraSupported)
  const count = Math.max(1, notches.length)
  const committedIndex = Math.min(count - 1, getThinkingNotchIndex(levels, value, mode))
  // 当前停靠的刻度：显示用 state，拖动中的同步判定用 ref（同一帧内可能连续收到多个 pointermove）
  const [detentIndex, setDetentIndex] = React.useState(committedIndex)
  const detentRef = React.useRef(committedIndex)
  const [pressed, setPressed] = React.useState(false)

  // 滑块 / 填充的位置由 rAF 直接写 style，不走 React 渲染（每秒 60 帧不值得重渲染）。
  // 注意 left / width 不能出现在 JSX 的 style 里，否则刻度变化时 React 会把它们直接写成终点而没有滑动。
  const startRatio = levelRatio(committedIndex, count)
  const motionRef = React.useRef<KnobMotionState>({ x: startRatio, v: 0, target: startRatio })
  const frameRef = React.useRef<number | null>(null)
  const lastFrameTimeRef = React.useRef<number | null>(null)

  // 填充 / 小圆点 / 标题的颜色都由滑块的实时位置算出，所以也由 rAF 直接写，不用 CSS transition
  const dotRefs = React.useRef(new Map<number, HTMLSpanElement>())
  const countRef = React.useRef(count)
  countRef.current = count
  const notchesRef = React.useRef(notches)
  notchesRef.current = notches
  const applyKnobPosition = React.useCallback((x: number): void => {
    const offset = trackOffset(x)
    const position = x * Math.max(0, countRef.current - 1)
    const color = interpolateThinkingColor(notchesRef.current, position)
    if (knobRef.current) knobRef.current.style.left = offset
    if (fillRef.current) {
      fillRef.current.style.width = offset
      const weight = notchBlendWeight(position, notchesRef.current.indexOf(PERSISTENT_NOTCH))
      fillRef.current.style.backgroundColor = weight === 0 ? color
        : `color-mix(in srgb, ${color}, transparent ${weight * 100}%)`
    }
    // 用实际刻度，支持无策略的子会话。完全隐藏时停止图层的动画。
    const blend = (notch: ThinkingNotch, ...layers: (HTMLElement | null)[]): void => {
      const weight = notchBlendWeight(position, notchesRef.current.indexOf(notch))
      for (const layer of layers) {
        if (!layer) continue
        layer.style.display = weight < 0.001 ? 'none' : ''
        layer.style.opacity = weight.toFixed(3)
      }
    }
    blend(ULTRA_NOTCH, ultraLayerRef.current, ultraHaloRef.current, ultraKnobGlowRef.current)
    blend(PERSISTENT_NOTCH, persistentLayerRef.current, persistentKnobRef.current)
    if (ultraHaloRef.current) ultraHaloRef.current.style.width = offset
    if (labelRef.current) labelRef.current.style.color = titleColorAt(notchesRef.current, position, color)
    dotRefs.current.forEach((dot, index) => {
      dot.style.backgroundColor = dotColorAt(position, index)
    })
  }, [])

  const stopFrames = React.useCallback((): void => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    frameRef.current = null
    lastFrameTimeRef.current = null
  }, [])

  const startFrames = React.useCallback((): void => {
    if (frameRef.current !== null) return
    const tick = (timestamp: number): void => {
      frameRef.current = null
      const previous = lastFrameTimeRef.current
      lastFrameTimeRef.current = timestamp
      const dt = previous === null ? NOMINAL_FRAME_SECONDS : Math.min(KNOB_MAX_FRAME_SECONDS, Math.max(0.001, (timestamp - previous) / 1000))
      motionRef.current = stepKnobMotion(motionRef.current, dt)
      applyKnobPosition(motionRef.current.x)
      if (isKnobMotionSettled(motionRef.current)) {
        lastFrameTimeRef.current = null
        return
      }
      frameRef.current = requestAnimationFrame(tick)
    }
    frameRef.current = requestAnimationFrame(tick)
  }, [applyKnobPosition])

  /** 只改旋钮的目标（轨道比例）：位置与速度保持连续，旋钮由运动律带着追过去。减少动态效果时直接跳到位。 */
  const steerKnob = React.useCallback((target: number): void => {
    if (reducedRef.current) {
      stopFrames()
      motionRef.current = { x: target, v: 0, target }
      applyKnobPosition(target)
      return
    }
    if (Math.abs(motionRef.current.target - target) < 1e-9) return
    motionRef.current = { ...motionRef.current, target }
    startFrames()
  }, [applyKnobPosition, startFrames, stopFrames])

  /** 停靠到某个刻度：更新显示刻度，旋钮顺滑地滑过去（位置与速度保持连续）。 */
  const moveDetent = React.useCallback((index: number): void => {
    const next = nearestNotchIndex(index, count)
    detentRef.current = next
    setDetentIndex(next)
    steerKnob(levelRatio(next, count))
  }, [count, steerKnob])

  // 首次渲染、刻度列表变化（小圆点重建、颜色序列改变）后，先按当前位置画一次
  const notchesKey = notches.join('|')
  React.useLayoutEffect(() => {
    applyKnobPosition(motionRef.current.x)
  }, [applyKnobPosition, count, notchesKey])

  React.useEffect(() => stopFrames, [stopFrames])

  // 外部改动（恢复默认、切换模型后刻度列表变化、Ultra 开关回滚等）：按下期间由指针说了算，其余时候跟随已提交刻度
  React.useEffect(() => {
    if (!pressedRef.current) moveDetent(committedIndex)
  }, [committedIndex, moveDetent])

  const activeIndex = Math.min(count - 1, detentIndex)
  const activeNotch: ThinkingNotch = notches[activeIndex] ?? value
  const activeIsUltra = activeNotch === ULTRA_NOTCH
  const hint = getThinkingLevelHint(activeNotch)
  const [description, cost] = hint.text.split('\n')
  const labelOf = (notch: ThinkingNotch): string =>
    notch === ULTRA_NOTCH ? ULTRA_LABEL : notch === PERSISTENT_NOTCH ? PERSISTENT_LABEL : labels[notch]

  // 刻度变化时，标题轻微淡入并上移 3px；首次渲染与减少动态效果时跳过
  const previousNotchRef = React.useRef(activeNotch)
  React.useEffect(() => {
    if (previousNotchRef.current === activeNotch) return
    previousNotchRef.current = activeNotch
    if (reduced) return
    labelRef.current?.animate(
      [{ opacity: 0.35, transform: 'translateY(3px)' }, { opacity: 1, transform: 'translateY(0)' }],
      { duration: 160, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    )
  }, [activeNotch, reduced])

  const commit = (index: number): void => {
    const action = resolveThinkingCommit(levels, value, mode, index)
    if (action) onCommit(action)
  }

  const levelPositionAt = (clientX: number): number | null => {
    const rect = trackRef.current?.getBoundingClientRect()
    return rect ? pointerLevelPosition(clientX, rect.left, rect.width, END_INSET, count) : null
  }

  /**
   * 拖动：指针位置先按按下时的锚点对齐，再经磁吸曲线整形，作为旋钮的目标；旋钮由运动律连续地追过去。
   * 显示的刻度取指针最近的刻度（磁吸整形不改变最近刻度），松手提交的就是此刻标题显示的那一格。
   */
  const dragTo = (clientX: number): void => {
    const raw = levelPositionAt(clientX)
    if (raw === null) return
    const anchor = anchorRef.current
    const position = anchoredPointerPosition(raw, anchor.position, anchor.notch, count)
    // 减少动态效果：不跟随，旋钮直接停在最近刻度
    if (reducedRef.current) {
      moveDetent(position)
      return
    }
    const next = nearestNotchIndex(position, count)
    detentRef.current = next
    setDetentIndex(next)
    steerKnob(count > 1 ? magneticPosition(position, count) / (count - 1) : 0.5)
  }

  const finishPress = (commitResult: boolean): void => {
    if (!pressedRef.current) return
    pressedRef.current = false
    setPressed(false)
    if (commitResult) {
      moveDetent(detentRef.current)
      commit(detentRef.current)
    } else {
      moveDetent(committedIndex)
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (disabled) return
    const step = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 0
    let next: number
    if (step !== 0) next = detentRef.current + step
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = count - 1
    else return
    event.preventDefault()
    next = Math.min(count - 1, Math.max(0, next))
    moveDetent(next)
    commit(next)
  }

  const defaultIndex = defaultLevel ? levels.indexOf(defaultLevel) : -1
  const canReset = defaultIndex >= 0 && !disabled && activeIndex !== defaultIndex
  const handleReset = (): void => {
    if (defaultIndex < 0) return
    moveDetent(defaultIndex)
    commit(defaultIndex)
  }

  return (
    <div className="select-none">
      {/* 头部：快速模式 | 档位与模型 | 恢复默认；两端固定占位，标题永远居中 */}
      <div className="grid grid-cols-[28px_minmax(0,1fr)_28px] items-start gap-1">
        <div className="flex justify-start">
          {fastMode && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={FAST_MODE_LABEL}
                  aria-pressed={fastMode.enabled}
                  disabled={fastMode.disabled}
                  onClick={fastMode.onToggle}
                  className={cn(
                    HEADER_BUTTON_CLASS,
                    fastMode.enabled
                      ? 'bg-amber-500/15 text-amber-600 hover:bg-amber-500/25 dark:text-amber-400'
                      : 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground',
                  )}
                >
                  <Zap className={cn('size-4', fastMode.enabled && 'fill-current')} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top"><p>{FAST_MODE_LABEL}</p></TooltipContent>
            </Tooltip>
          )}
        </div>

        <div className="flex min-w-0 flex-col items-center">
          <span
            ref={labelRef}
            className={cn(
              'text-[15px] font-semibold leading-7',
              activeIsUltra && 'thinking-ultra-title',
              activeNotch === PERSISTENT_NOTCH && 'thinking-persistent-title !text-teal-700 dark:!text-teal-300',
            )}
          >
            {labelOf(activeNotch)}
          </span>
          {modelName && onOpenModelSelector && (
            <button
              type="button"
              onClick={onOpenModelSelector}
              aria-label={`当前模型：${modelName}，点击切换模型`}
              className="-mt-1 flex max-w-full items-center gap-0.5 rounded px-1 text-xs leading-5 text-muted-foreground transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-none"
            >
              <span className="truncate">{modelName}</span>
              <ChevronRight className="size-3 shrink-0" />
            </button>
          )}
        </div>

        <div className="flex justify-end">
          {defaultIndex >= 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={`恢复默认（${labels[levels[defaultIndex]!]}）`}
                  disabled={!canReset}
                  onClick={handleReset}
                  className={cn(HEADER_BUTTON_CLASS, 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground')}
                >
                  <RotateCcw className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top"><p>恢复默认（{labels[levels[defaultIndex]!]}）</p></TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>

      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label="思考强度"
        aria-valuemin={0}
        aria-valuemax={count - 1}
        aria-valuenow={committedIndex}
        aria-valuetext={labelOf(notches[committedIndex] ?? value)}
        aria-disabled={disabled || undefined}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return
          pressedRef.current = true
          setPressed(true)
          try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* 捕获失败时仍按指针事件继续 */ }
          // 按下即对齐到指针所在的刻度：点击轨道 = 滑到最近刻度，拖动则从这里开始；
          // 记下指针落点与刻度，拖动时按分段线性对齐，旋钮不会因为按在边缘而一抖
          const position = levelPositionAt(event.clientX)
          if (position !== null) {
            const index = nearestNotchIndex(position, count)
            anchorRef.current = { position, notch: index }
            moveDetent(index)
          }
        }}
        onPointerMove={(event) => {
          if (pressedRef.current) dragTo(event.clientX)
        }}
        // 松手不再重新判定：提交的就是用户此刻看到的刻度（标题与滑块位置）
        onPointerUp={() => finishPress(true)}
        onPointerCancel={() => finishPress(false)}
        onLostPointerCapture={() => finishPress(false)}
        onKeyDown={handleKeyDown}
        className={cn(
          'relative mt-2 w-full touch-none rounded-full outline-none',
          disabled ? 'cursor-not-allowed opacity-50' : pressed ? 'cursor-grabbing' : 'cursor-pointer',
          'focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-2 focus-visible:ring-offset-popover',
        )}
        style={{ height: KNOB_SIZE }}
      >
        {/* 轨道：浅灰底，填充与小圆点都被圆头裁剪 */}
        <div
          ref={trackRef}
          className="absolute inset-x-0 overflow-hidden rounded-full"
          style={{ top: (KNOB_SIZE - TRACK_HEIGHT) / 2, height: TRACK_HEIGHT, backgroundColor: 'hsl(var(--foreground) / 0.1)' }}
        >
          {/* 填充：从左端到滑块圆心，颜色随滑块位置在相邻刻度色之间连续渐变（由 rAF 写入）；
              Ultra 渐变层叠在里面（虹彩流层 → 光带 → 星点），由 rAF 按旋钮位置写 opacity / display；
              减少动态效果时只留静态的渐变与定格的虹彩层 */}
          <div
            ref={fillRef}
            aria-hidden
            className="thinking-progress absolute inset-y-0 left-0 overflow-hidden"
            style={{ '--track-inset': `${END_INSET}px` } as React.CSSProperties}
          >
            {ultraSupported && (
              <div ref={ultraLayerRef} className="thinking-ultra-fill absolute inset-0 overflow-hidden">
                <div className="thinking-ultra-sheen" />
                {!reduced && (
                  <>
                    <div className="thinking-ultra-shimmer absolute inset-0" />
                    {ULTRA_SPARKS.map((spark) => (
                      <span
                        key={spark.left}
                        aria-hidden
                        className="thinking-ultra-spark"
                        style={{
                          left: spark.left,
                          top: spark.top,
                          width: spark.size,
                          height: spark.size,
                          animationDuration: `${spark.duration}s`,
                          animationDelay: `${spark.delay}s`,
                        }}
                      />
                    ))}
                  </>
                )}
              </div>
            )}
            {ultraSupported && (
              <div ref={persistentLayerRef} className="thinking-persistent-fill absolute inset-0 hidden">
                <PersistentGlass rail />
              </div>
            )}
          </div>
          {notches.map((notch, index) => (
            <span
              key={notch}
              ref={(dot) => {
                if (dot) dotRefs.current.set(index, dot)
                else dotRefs.current.delete(index)
              }}
              aria-hidden
              className="absolute top-1/2 rounded-full"
              style={{
                width: DOT_SIZE,
                height: DOT_SIZE,
                marginLeft: -DOT_SIZE / 2,
                marginTop: -DOT_SIZE / 2,
                left: trackOffset(levelRatio(index, count)),
              }}
            />
          ))}
        </div>

        {/* Ultra 轨道外缘光晕：轨道的 overflow 会裁掉里面的阴影，所以放在轨道外，宽度与显现程度由 rAF 跟随填充写入 */}
        {ultraSupported && (
          <div
            ref={ultraHaloRef}
            aria-hidden
            className="thinking-ultra-halo"
            style={{ top: (KNOB_SIZE - TRACK_HEIGHT) / 2, height: TRACK_HEIGHT }}
          >
            <i />
          </div>
        )}

        {/* 滑块：纯白圆，比轨道略大，柔和投影；按住时轻微放大；落在 Ultra 时外圈多一道呼吸的金环 */}
        <div
          ref={knobRef}
          aria-hidden
          className="pointer-events-none absolute top-0 rounded-full bg-white"
          style={{
            width: KNOB_SIZE,
            height: KNOB_SIZE,
            marginLeft: -KNOB_SIZE / 2,
            boxShadow: '0 1px 4px rgb(0 0 0 / 0.22), 0 0 0 0.5px rgb(0 0 0 / 0.08)',
            transform: pressed && !reduced ? `scale(${KNOB_PRESSED_SCALE})` : 'scale(1)',
            transition: reduced ? undefined : KNOB_PRESS_TRANSITION,
          }}
        >
          {ultraSupported && (
            <div ref={persistentKnobRef} className="thinking-persistent-knob absolute inset-0 hidden">
              <InfinityIcon size={18} strokeWidth={2.4} />
            </div>
          )}
          {ultraSupported && (
            <div ref={ultraKnobGlowRef} className="thinking-ultra-knob-glow">
              <i />
            </div>
          )}
        </div>
      </div>

      {/* 主会话预留两行说明高度，切到协作模式时滑条位置不变。 */}
      <div
        aria-live="polite"
        title={hint.detail}
        aria-description={hint.detail}
        className={cn(
          'mt-2.5 flex items-center justify-center gap-1 text-center text-xs leading-4',
          ultraSupported ? 'min-h-8' : 'min-h-4',
          hint.warning ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground',
        )}
      >
        {hint.warning && <TriangleAlert className={cn('size-3 shrink-0', cost && 'strategy-warning')} aria-hidden />}
        <span className="whitespace-pre-line text-balance">
          <span className={cost ? 'strategy-description' : undefined}>{description}</span>
          {cost && (
            <>
              {'\n'}
              <span className="strategy-cost"><TriangleAlert className="hidden size-3" aria-hidden />{cost}</span>
            </>
          )}
        </span>
      </div>
    </div>
  )
}
