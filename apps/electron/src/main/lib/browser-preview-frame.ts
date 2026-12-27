import type { NativeImage } from 'electron'

/** 只识别整幅几乎单色的画面。深色、低饱和度、没有文字都不是空白的依据。 */
export function uniformPreviewFrame(image: NativeImage): boolean {
  try {
    const { width, height } = image.getSize()
    if (width < 64 || height < 48) return false
    const sample = image.resize({ width: 64, height: 48, quality: 'good' }).toBitmap()
    return uniformBitmap(sample)
  } catch {
    // 辅助观察失败时仍返回原始截图。
    return false
  }
}

export function uniformBitmap(sample: Uint8Array): boolean {
  if (sample.length < 64 * 48 * 4 || sample.length % 4 !== 0) return false
  const low = [255, 255, 255, 255]
  const high = [0, 0, 0, 0]
  for (let i = 0; i < sample.length; i++) {
    const channel = i % 4
    const value = sample[i]!
    if (value < low[channel]!) low[channel] = value
    if (value > high[channel]!) high[channel] = value
    if (high[channel]! - low[channel]! > 2) return false
  }
  return true
}
