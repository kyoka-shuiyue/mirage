import type { Palette } from '../../types'
import { glassContour } from './glass-contour'

const halfSpan = 112
const bevel = 12
const samples = 3
const stride = halfSpan * 2 * samples

export type GlassTint = Palette

/** 仅变化入射色和色散，所有浅色面的折射宽度和光斑速度一致。 */
const reflectionColors: Record<GlassTint, readonly [number, number, number, number]> = {
  tide: [48, 98, 161, 75],
  ocean: [16, 102, 152, 42],
  pine: [13, 114, 111, 35],
  clay: [170, 79, 48, 85],
  crystal: [22, 128, 178, 84],
  obsidian: [40, 73, 143, 99],
  carbon: [158, 78, 48, 98],
  vellum: [192, 116, 39, 112],
}

/**
 * 光源在弧面上的截面。按折射角错开透射光和窄高光，离开边缘时逐渐消失。
 * 只在首次进入时生成一小条采样表，移动时不用逐像素计算光线。
 */
function lightStrip(tint: GlassTint): Uint32Array {
  const data = new Uint8ClampedArray(stride * bevel * samples * 4)
  const [red, green, blue, fringe] = reflectionColors[tint]
  const bell = (x: number): number => Math.exp(-x * x)
  for (let row = 0; row < bevel * samples; row++) {
    const depth = (row + .5) / samples
    const normal = 1 - depth / bevel
    const bend = Math.tan(Math.asin(normal) - Math.asin(normal / 1.46))
    for (let col = 0; col < stride; col++) {
      const x = col / samples - halfSpan
      const ray = x + 24 * bend
      const focus = 2.6 + .00037 * ray * ray
      const bright = bell((depth - 1) / .93) * bell(x / 50)
      const shade = bell((depth - focus) / 1.25) * bell(ray / 48)
      const prism = bell((depth - focus - 1.7) / 1.45) * bell((ray - 14) / 38)
      const caustic = bell((depth - 5.7) / 3.9) * bell((ray + 14) / 61)
      const warm = bell((ray + 42) / 22) * bell((depth - 3.5) / 1.9)
      const offset = (row * stride + col) * 4
      data[offset] = red + 245 * bright + 234 * warm + fringe * prism
      data[offset + 1] = green + 160 * bright + 124 * prism + 82 * warm
      data[offset + 2] = blue + 157 * bright + 140 * prism + 58 * caustic
      data[offset + 3] = (239 * bright + 154 * shade + 121 * prism + 46 * caustic + 74 * warm)
        * Math.min(1, (halfSpan - Math.abs(x)) / 24, (bevel - depth) / 3)
    }
  }
  return new Uint32Array(data.buffer)
}

/** 只重绘指针附近的一小段弧面。玻璃内部完全透明，掠过拐角时按曲率压缩内侧光纹。 */
function makePainter(canvas: HTMLCanvasElement, tint: GlassTint, width: number, height: number, radius: number) {
  const scale = Math.min(window.devicePixelRatio, 2)
  const size = Math.ceil(halfSpan * 2 * scale)
  canvas.width = canvas.height = size
  canvas.style.width = canvas.style.height = `${halfSpan * 2}px`
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const image = ctx.createImageData(size, size)
  const pixels = new Uint32Array(image.data.buffer)
  const strip = lightStrip(tint)
  const path = glassContour(width, height, radius)
  const r = Math.min(radius, width / 2, height / 2)

  const paint = (position: number): void => {
    const p = path.pointAt(position)
    const left = Math.round(p.x) - halfSpan
    const top = Math.round(p.y) - halfSpan
    canvas.style.transform = `translate(${left}px, ${top}px)`
    pixels.fill(0)
    for (let j = 0; j < size; j++) {
      const y = top + (j + .5) / scale
      const dy = Math.min(y, height - y)
      if (dy < 0) continue
      for (let i = 0; i < size; i++) {
        const x = left + (i + .5) / scale
        const dx = Math.min(x, width - x)
        if (dx < 0) continue
        if (dy >= r && dx >= r) {
          i = Math.max(i, Math.floor((width - r - left) * scale - .5))
          continue
        }
        const depth = dx < r && dy < r ? r - Math.hypot(r - dx, r - dy) : Math.min(dx, dy)
        if (depth < 0 || depth >= bevel) continue
        const distance = path.delta(path.project(x, y), position)
        if (Math.abs(distance) >= halfSpan) continue
        const index = Math.floor(depth * samples) * stride + Math.floor((distance + halfSpan) * samples)
        pixels[j * size + i] = strip[index]!
      }
    }
    ctx.putImageData(image, 0, 0)
  }
  return { ...path, paint }
}

/** 沿最短弧追随鼠标，移出时短暂滑行。静止、失焦、减动时不保留绘制循环。 */
export function attachGlassLight(layer: HTMLElement, canvas: HTMLCanvasElement, tint: GlassTint): () => void {
  const host = layer.parentElement!
  const enabled = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)')
  let painter: ReturnType<typeof makePainter>
  let position = 0
  let target = 0
  let frame = 0
  let last = 0
  let active = false

  function tick(now: number): void {
    frame = 0
    if (!painter) return
    const remaining = painter.delta(target, position)
    const dt = Math.min(40, now - last)
    last = now
    position += Math.abs(remaining) < .25 ? remaining : remaining * (1 - Math.exp(-dt / 44))
    painter.paint(position)
    if (Math.abs(remaining) >= .25) frame = requestAnimationFrame(tick)
  }
  function move(event: PointerEvent): void {
    if (!enabled.matches || event.pointerType === 'touch') return
    const box = layer.getBoundingClientRect()
    if (!box.width || !box.height) return
    painter ??= makePainter(canvas, tint, box.width, box.height, parseFloat(getComputedStyle(layer).borderTopLeftRadius))
    if (!painter) return
    target = painter.project(event.clientX - box.left, event.clientY - box.top)
    // 跨越中轴时直接换到对侧，避免长输入框的光点绕行半圈。
    if (!active) position = target - Math.min(56, painter.length * .08)
    else if (Math.abs(painter.delta(target, position)) > painter.length * .23) position = target
    active = true
    canvas.style.opacity = '1'
    if (!frame) {
      last = performance.now() - 16
      frame = requestAnimationFrame(tick)
    }
  }
  function leave(): void {
    active = false
    canvas.style.opacity = '0'
    if (painter) target = position + Math.max(-22, Math.min(22, painter.delta(target, position)))
  }
  function reset(): void {
    leave()
    cancelAnimationFrame(frame)
    frame = 0
    painter = undefined
  }
  const observer = new ResizeObserver(reset)
  observer.observe(layer)
  host.addEventListener('pointermove', move, { passive: true })
  host.addEventListener('pointerleave', leave)
  host.addEventListener('pointercancel', leave)
  enabled.addEventListener('change', reset)
  window.addEventListener('blur', reset)
  return () => {
    observer.disconnect()
    host.removeEventListener('pointermove', move)
    host.removeEventListener('pointerleave', leave)
    host.removeEventListener('pointercancel', leave)
    enabled.removeEventListener('change', reset)
    window.removeEventListener('blur', reset)
    reset()
  }
}
