import * as React from 'react'
import { useAtomValue } from 'jotai'
import { lightWorkbenchPaletteAtom } from '@/atoms/theme'
import { glassDisplacement } from '@/lib/glass-edge'
import { attachGlassLight, type GlassTint } from '@/lib/glass-light'
import '@/styles/workbench-glass.css'

/** 只折射控件下方的光场。编辑器、图标与点击目标保持在独立的清晰平面。 */
export function GlassSurface(): React.ReactElement | null {
  const palette = useAtomValue(lightWorkbenchPaletteAtom)
  if (!palette) return null
  return <Lens tint={palette === 'pine' || palette === 'tide' ? palette : undefined} />
}

function Lens({ tint }: { tint?: GlassTint }): React.ReactElement {
  const id = 'lens-' + React.useId().replace(/[^a-z0-9_-]/gi, '')
  const plane = React.useRef<HTMLDivElement>(null)
  const light = React.useRef<HTMLCanvasElement>(null)
  const map = React.useRef<SVGFEImageElement>(null)

  React.useLayoutEffect(() => {
    const layer = plane.current
    const image = map.current
    if (!layer || !image) return
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 0
    const ctx = canvas.getContext('2d')
    let resizeFrame = 0
    function resize(): void {
      if (!layer || !image || !ctx) return
      const w = Math.ceil(layer.clientWidth / 1.5)
      const h = Math.ceil(layer.clientHeight / 1.5)
      if (!w || !h || (canvas.width === w && canvas.height === h)) return
      canvas.width = w
      canvas.height = h
      const radius = parseFloat(getComputedStyle(layer).borderTopLeftRadius) / 1.5
      const pixels = ctx.createImageData(w, h)
      pixels.data.set(glassDisplacement(w, h, radius))
      ctx.putImageData(pixels, 0, 0)
      image.setAttribute('href', canvas.toDataURL())
      layer.style.setProperty('--lens', `url("#${id}")`)
    }
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(resizeFrame)
      resizeFrame = requestAnimationFrame(resize)
    })
    observer.observe(layer)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(resizeFrame)
    }
  }, [id])

  React.useEffect(() => {
    const layer = plane.current
    const host = layer?.parentElement
    if (!layer || !host) return
    if (tint && light.current) return attachGlassLight(layer, light.current, tint)

    const motion = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)')
    let pointerFrame = 0
    const follow = (event: PointerEvent): void => {
      if (event.pointerType === 'touch' || !motion.matches) return
      cancelAnimationFrame(pointerFrame)
      pointerFrame = requestAnimationFrame(() => {
        const rect = layer.getBoundingClientRect()
        layer.style.setProperty('--lit-x', `${Math.round(event.clientX - rect.left)}px`)
        layer.style.setProperty('--lit-y', `${Math.round(event.clientY - rect.top)}px`)
      })
    }
    host.addEventListener('pointermove', follow, { passive: true })
    return () => {
      host.removeEventListener('pointermove', follow)
      cancelAnimationFrame(pointerFrame)
    }
  }, [tint])

  return (
    <div ref={plane} className="glass-surface" aria-hidden="true" data-glass-tint={tint}>
      {tint && <canvas ref={light} className="glass-light" />}
      <svg width="0" height="0" focusable="false">
        <defs>
          <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feImage ref={map} width="100%" height="100%" preserveAspectRatio="none" result="curvature" />
            <feDisplacementMap in="SourceGraphic" in2="curvature" scale="48" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>
    </div>
  )
}
