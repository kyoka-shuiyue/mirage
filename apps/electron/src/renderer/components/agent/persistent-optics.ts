/**
 * 透明胶囊。s 从左上切点开始，沿上缘、右弧、下缘、左弧顺时针走一周。
 * 只在斜面存像素，中心的文字、刻度和磨砂底色直接透出。
 */
export function glassPerimeter(width: number, height: number, x: number, y: number): number {
  const radius = height / 2
  const straight = width - height
  const half = straight + Math.PI * radius
  const dy = y - radius
  let arc: number
  if (x < radius) {
    arc = half + straight + radius * (Math.PI / 2 - Math.atan2(dy, radius - x))
  } else if (x > width - radius) {
    arc = straight + radius * (Math.PI / 2 + Math.atan2(dy, x - width + radius))
  } else {
    arc = dy < 0 ? x - radius : half + width - radius - x
  }
  return arc / (half * 2)
}

function falloff(distance: number): number {
  return 1 / (1 + distance * distance)
}

function distanceOnRing(s: number, light: number): number {
  const delta = s - light
  return delta - Math.round(delta)
}

interface RimSample {
  i: number
  s: number
  edge: number
  inner: number
  cut: number
  base: number
  split: number
}

export function createGlassFrame(width: number, height: number, rail: boolean) {
  const radius = height / 2
  const bevel = radius * (rail ? .45 : .40)
  const rim: RimSample[] = []
  for (let y = .5; y < height; y++) {
    for (let x = .5; x < width; x++) {
      const dx = x - Math.max(radius, Math.min(width - radius, x))
      const dy = y - radius
      const length = Math.hypot(dx, dy)
      const d = (radius - length) / bevel
      if (d < 0 || d >= 1) continue
      const s = glassPerimeter(width, height, x, y)
      const slope = (.77 * dy + .45 * dx) / length
      const facing = .5 - .5 * slope
      const edge = falloff((d - .12) * 8)
      // 斜面先反射环境亮部，背光侧在内壁收束出一条更细的回光。
      const inner = falloff((d - .52 - slope * .11) * 8) * (1 - d)
      const cut = falloff((d - .32) * 8) * (1 - d)
      rim.push({
        i: ((y - .5) * width + x - .5) * 4,
        s, edge, inner, cut,
        base: (.08 + facing * .27 + .09 * Math.sin(s * Math.PI * 6)) * edge + (.37 - facing * .26) * inner,
        split: Math.sin(4 * Math.PI * s + d * 3.2),
      })
    }
  }

  // 面板、文字按钮和小圆钮的周长不同。窄按钮也能看清高光经过弧顶。
  const compact = width < height * 2
  const period = rail ? 4.5 : compact ? 2.25 : 3.25
  const spread = rail ? 20 : compact ? 8.5 : 13
  return (data: Uint8ClampedArray, time: number, focus: number, strength: number): void => {
    const head = (time / period + .108) % 1
    for (const { i, s, edge, inner, cut, base, split } of rim) {
      const delta = distanceOnRing(s, head) * spread
      const opposite = distanceOnRing(s, head + .49) * spread
      const cursor = strength * falloff(distanceOnRing(s, focus) * spread * 1.35)
      // 折射光从外缘进入内壁，亮心之后短暂分出蓝紫两道光，再收回银色。
      const core = falloff(delta * 4.8) + cursor
      const lobe = falloff(delta * (delta < 0 ? .93 : 2.3))
      const echo = falloff(opposite * 1.52)
      const cyan = falloff((delta + .5 + .24 * inner) * 2.3)
      const violet = falloff((delta + 1.26 - .25 * edge) * 2.25)
      const gold = falloff((opposite - .42) * 2.15)
      const caustic = .93 * lobe + 1.72 * core + .66 * echo
      const light = base + edge * (caustic + .85 * (violet + gold))
        + inner * (1.78 * echo + 1.52 * cyan + 1.2 * core)
        + cut * (.52 * lobe + 1.38 * core + .52 * echo)
      // 保留一道跟着亮斑移动的暗切面，让亮色背景也看得到光斑前后的反差。
      const leading = falloff((delta - .48 + .12 * inner) * 3.5)
      const focusGain = 1 + 16 * core * core
      const shadow = (cut * (.28 + .71 * violet + .45 * gold) + (.42 * edge + cut) * leading) / focusGain
      const intensity = light / (light + shadow)
      const dispersion = (1 + .18 * split) / focusGain
      data[i] = 18 + (237 - (221 * cyan + 67 * violet) * dispersion) * intensity
      data[i + 1] = 30 + (225 - (31 * cyan + 127 * violet + 51 * gold) * dispersion) * intensity
      data[i + 2] = 55 + (200 - 169 * gold * dispersion) * intensity
      // 高光交叠时逐渐逼近白点，保留悬停造成的亮度差，避免一整片被截成纯白。
      const exposure = light + shadow
      data[i + 3] = 255 * (exposure <= .76 ? exposure : 1 - .0576 / (exposure - .52))
    }
  }
}
