import { describe, expect, test } from 'bun:test'
import { describeImageSizeProfile, maxImageSizeForAspectRatio, normalizeImageSize, parseAspectRatio, pickFallbackSize, resolveImageSizeProfile } from './image-generation-size'

describe('生图模型尺寸能力识别', () => {
  test('gpt-image-2 及中转变体识别为任意尺寸、最大 4K', () => {
    for (const id of ['gpt-image-2', 'gpt-image-2-2026-04-21', 'gpt-image-2.5-sunburst', 'GPT-Image-2-VIP']) {
      const profile = resolveImageSizeProfile(id)
      expect(profile.mode).toBe('flexible')
      expect(profile.maxSize).toBe('3840x2160')
    }
  })

  test('旧模型识别为固定档位，未知模型为 unknown', () => {
    expect(resolveImageSizeProfile('gpt-image-1').sizes).toEqual(['1024x1024', '1536x1024', '1024x1536'])
    expect(resolveImageSizeProfile('dall-e-3').sizes).toContain('1792x1024')
    expect(resolveImageSizeProfile('flux-pro-1.1').mode).toBe('unknown')
  })

  test('能力说明包含上限与规则', () => {
    expect(describeImageSizeProfile(resolveImageSizeProfile('gpt-image-2'))).toContain('最大 3840x2160')
    expect(describeImageSizeProfile(resolveImageSizeProfile('unknown-model'))).toContain('未识别')
  })
})

describe('尺寸校正', () => {
  const flexible = resolveImageSizeProfile('gpt-image-2.5-sunburst')

  test('合法尺寸原样通过（含 4K 与 auto）', () => {
    expect(normalizeImageSize('3840x2160', flexible)).toEqual({ size: '3840x2160' })
    expect(normalizeImageSize('2048 × 1152', flexible)).toEqual({ size: '2048x1152' })
    expect(normalizeImageSize('auto', flexible)).toEqual({ size: 'auto' })
  })

  test('超出上限按比例缩小并对齐 16 的倍数', () => {
    const result = normalizeImageSize('7680x4320', flexible)
    expect(result).toEqual({ size: '3840x2160', adjustment: expect.stringContaining('已校正为 3840x2160') })
  })

  test('像素不足时放大，非 16 倍数时对齐', () => {
    const small = normalizeImageSize('512x512', flexible)
    expect('size' in small && small.size).toBe('816x816')
    const odd = normalizeImageSize('1000x1000', flexible)
    expect('size' in odd && odd.size).toBe('1008x1008')
  })

  test('长宽比超过 3:1 时拉长短边', () => {
    const result = normalizeImageSize('3840x900', flexible)
    expect('size' in result && result.size).toBe('3840x1280')
  })

  test('固定档位模型选择画幅最接近的档位', () => {
    const result = normalizeImageSize('3840x2160', resolveImageSizeProfile('gpt-image-1'))
    expect('size' in result && result.size).toBe('1536x1024')
    expect(normalizeImageSize('auto', resolveImageSizeProfile('dall-e-3'))).toMatchObject({ size: '1024x1024' })
  })

  test('未知模型透传，格式错误返回 error', () => {
    expect(normalizeImageSize('1920x1080', resolveImageSizeProfile('flux-pro'))).toEqual({ size: '1920x1080' })
    expect(normalizeImageSize('超大', flexible)).toHaveProperty('error')
  })
})

describe('按比例取最高画质', () => {
  const flexible = resolveImageSizeProfile('gpt-image-2.5-sunburst')

  test('常用比例得到该比例的最大合法尺寸', () => {
    expect(maxImageSizeForAspectRatio('16:9', flexible)).toEqual({ size: '3840x2160' })
    expect(maxImageSizeForAspectRatio('9:16', flexible)).toEqual({ size: '2160x3840' })
    expect(maxImageSizeForAspectRatio('1:1', flexible)).toEqual({ size: '2880x2880' })
    expect(maxImageSizeForAspectRatio('2：3', flexible)).toEqual({ size: '2336x3520' })
  })

  test('超出 3:1 时给出最接近的尺寸并说明', () => {
    const result = maxImageSizeForAspectRatio('4:1', flexible)
    expect(result).toEqual({ size: '3840x1280', adjustment: expect.stringContaining('超出模型范围') })
  })

  test('固定档位模型取画幅最接近、面积最大的档位；未知模型无法推算', () => {
    expect(maxImageSizeForAspectRatio('1:1', resolveImageSizeProfile('dall-e-3'))).toEqual({ size: '1024x1024' })
    expect(maxImageSizeForAspectRatio('16:9', resolveImageSizeProfile('dall-e-3'))).toEqual({ size: '1792x1024' })
    expect(maxImageSizeForAspectRatio('16:9', resolveImageSizeProfile('flux-pro'))).toBeUndefined()
  })

  test('比例格式校验', () => {
    expect(parseAspectRatio('16x9')).toEqual({ width: 16, height: 9 })
    expect(parseAspectRatio('1.85')).toEqual({ width: 1.85, height: 1 })
    expect(maxImageSizeForAspectRatio('宽屏', flexible)).toHaveProperty('error')
  })
})

describe('尺寸被拒后的降档', () => {
  const flexible = resolveImageSizeProfile('gpt-image-2.5-sunburst')

  test('优先采用报错里列出的可用尺寸，取画幅最接近的', () => {
    expect(pickFallbackSize('3840x2160', 'Invalid size. Supported: 1024x1024, 1792x1024, 1024x1792', flexible)).toBe('1792x1024')
  })

  test('没有提示时，超过稳定档的 4K 同比例降到 2560x1440', () => {
    expect(pickFallbackSize('3840x2160', 'size not allowed', flexible)).toBe('2560x1440')
    expect(pickFallbackSize('2160x3840', 'size not allowed', flexible)).toBe('1440x2560')
  })

  test('已在稳定档、已拒绝过的尺寸或无法推断时不乱换', () => {
    expect(pickFallbackSize('2048x1152', 'size not allowed', flexible)).toBeUndefined()
    expect(pickFallbackSize('3840x2160', 'size not allowed', flexible, ['2560x1440'])).toBeUndefined()
    expect(pickFallbackSize('1920x1080', 'size not allowed', resolveImageSizeProfile('flux-pro'))).toBeUndefined()
    expect(pickFallbackSize('超大', 'x', flexible)).toBeUndefined()
  })

  test('固定档位模型从剩余档位里选最接近的', () => {
    expect(pickFallbackSize('2048x1152', 'bad size', resolveImageSizeProfile('dall-e-3'))).toBe('1792x1024')
  })
})
