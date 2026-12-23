/**
 * 用圆角矩形的法线生成位移场。R/G 记录折射后的采样方向，128 接近零偏移。
 * 每个像素对应约 1.5 CSS px，中心直接跳过，只计算弧面。与窗口缩放和壁纸资源无关。
 */
export function glassDisplacement(width: number, height: number, radius: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  const neutral = new Uint8Array([128, 128, 0, 255])
  new Uint32Array(data.buffer).fill(new Uint32Array(neutral.buffer)[0]!)
  const rim = Math.min(radius, width / 2, height / 2)
  if (rim <= 0) return data
  for (let y = 0; y < height; y++) {
    const v = y + .5 - height / 2
    const dy = Math.max(0, Math.abs(v) - height / 2 + rim)
    for (let x = 0; x < width; x++) {
      if (dy === 0 && x >= rim && x < width - rim) {
        x = Math.ceil(width - rim) - 1
        continue
      }
      const u = x + .5 - width / 2
      const dx = Math.max(0, Math.abs(u) - width / 2 + rim)
      const d = Math.sqrt(dx * dx + dy * dy)
      if (!d) continue
      // 边缘向内取样，经过曲率顶点后逐渐过渡到平面，斜射光在转角自然收束。
      const slope = Math.min(1, d / rim)
      const amount = 126 * slope * slope / d
      const offset = (y * width + x) * 4
      data[offset] = 127.5 - Math.sign(u) * dx * amount
      data[offset + 1] = 127.5 - Math.sign(v) * dy * amount
    }
  }
  return data
}
