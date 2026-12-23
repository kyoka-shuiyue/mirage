/** 从顶边中点开始顺时针计长。直边和圆角共用同一段弧长坐标。 */
export function glassContour(width: number, height: number, radius: number) {
  const cx = width / 2
  const cy = height / 2
  const r = Math.max(0, Math.min(radius, cx, cy))
  const top = cx - r
  const corner = top + r * Math.PI / 2
  const quarter = corner + cy - r
  const length = 4 * quarter

  function project(x: number, y: number): number {
    const u = Math.abs(x - cx)
    const v = Math.abs(y - cy)
    const dx = u - top
    const dy = v - (cy - r)
    let s = dx > 0 && dy > 0
      ? top + r * Math.atan2(dx, dy)
      : dx > dy ? quarter - v : u
    if (y > cy) s = 2 * quarter - s
    return x < cx ? length - s : s
  }

  function pointAt(position: number): { x: number; y: number } {
    const s = Math.abs(delta(position, 0))
    const t = Math.min(s, 2 * quarter - s)
    const a = (t - top) / (r || 1)
    const x = t <= top ? t : t >= corner ? cx : top + r * Math.sin(a)
    const y = t <= top ? cy : t >= corner ? quarter - t : cy - r + r * Math.cos(a)
    return { x: cx + Math.sign(delta(position, 0)) * x, y: cy + (s > quarter ? y : -y) }
  }

  function delta(to: number, from: number): number {
    const d = to - from
    return length ? d - Math.round(d / length) * length : 0
  }

  return { length, project, pointAt, delta }
}
