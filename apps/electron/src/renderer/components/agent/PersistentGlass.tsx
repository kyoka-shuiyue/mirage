import * as React from 'react'
import { createGlassFrame, glassPerimeter } from './persistent-optics'

/** 所有主题共用持续模式的边缘反光。文字、刻度、快速角标仍由原控件绘制。 */
export function PersistentGlass({ rail = false }: { rail?: boolean }): React.ReactElement {
  const ref = React.useRef<HTMLCanvasElement>(null)
  React.useLayoutEffect(() => {
    const canvas = ref.current
    const target = canvas?.closest<HTMLElement>('button, [role="slider"], [data-mode-switch]')
    const context = canvas?.getContext('2d')
    if (!canvas || !context || !target) return

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let visible = false
    let frame = 0
    let last = 0
    let time = 0
    let pointer: number | null = null
    let strength = 0
    let focus = 0.26
    let pixels: ImageData | undefined
    let paint: ReturnType<typeof createGlassFrame> | undefined
    const draw = (): void => {
      if (!paint || !pixels) return
      paint(pixels.data, time, focus, strength)
      context.putImageData(pixels, 0, 0)
    }
    const tick = (now: number): void => {
      const dt = Math.min(0.08, (now - last) / 1000)
      if (dt >= 1 / 64) {
        last = now
        time += dt
        const shift = (pointer ?? focus) - focus
        focus += (shift - Math.round(shift)) * (1 - Math.exp(-dt * 17))
        strength += ((pointer == null ? 0 : 1) - strength) * (1 - Math.exp(-dt * 10))
        draw()
      }
      frame = requestAnimationFrame(tick)
    }
    const sync = (): void => {
      cancelAnimationFrame(frame)
      if (!visible || document.hidden) return
      if (reduced.matches) {
        time = 0
        focus = 0.26
        strength = 0
        draw()
      } else {
        last = performance.now()
        frame = requestAnimationFrame(tick)
      }
    }
    const resize = new ResizeObserver(([entry]) => {
      if (!entry || !entry.contentRect.width || !entry.contentRect.height) return
      const scale = 2
      // 拖动时填充宽度一直在变，整条滑轨复用同一张映射。
      const height = Math.round(entry.contentRect.height * scale)
      const track = rail ? canvas.closest('[role="slider"]') : null
      const width = Math.max(height, Math.round((track?.clientWidth || entry.contentRect.width) * scale))
      if (pixels?.width === width && pixels.height === height) return
      canvas.width = width
      canvas.height = height
      pixels = context.createImageData(width, height)
      paint = createGlassFrame(width, height, rail)
      draw()
    })
    const visibility = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting
      sync()
    })
    const follow = (event: PointerEvent): void => {
      if (reduced.matches) return
      const box = canvas.getBoundingClientRect()
      if (!box.width || !box.height) return
      const next = glassPerimeter(box.width, box.height, event.clientX - box.left, event.clientY - box.top)
      // 从指针进入的位置直接显现，跨过周长零点时仍走短弧。
      if (pointer == null && strength < .04) focus = next
      pointer = next
    }
    const release = (): void => { pointer = null }
    resize.observe(canvas)
    visibility.observe(canvas)
    target.addEventListener('pointermove', follow)
    target.addEventListener('pointerleave', release)
    target.addEventListener('pointercancel', release)
    document.addEventListener('visibilitychange', sync)
    reduced.addEventListener('change', sync)
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      visibility.disconnect()
      target.removeEventListener('pointermove', follow)
      target.removeEventListener('pointerleave', release)
      target.removeEventListener('pointercancel', release)
      document.removeEventListener('visibilitychange', sync)
      reduced.removeEventListener('change', sync)
    }
  }, [rail])
  return <canvas aria-hidden ref={ref} className="persistent-glass" />
}
