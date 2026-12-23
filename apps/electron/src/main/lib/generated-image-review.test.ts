import { beforeEach, describe, expect, test } from 'bun:test'
import sharp from 'sharp'
import {
  MAX_GENERATED_IMAGE_RETRIES,
  buildGeneratedImageNextStep,
  buildGeneratedImageReviewPreview,
  buildVisionReviewInstruction,
  recordGeneratedImageAttempt,
  reserveGeneratedImageAttempt,
  resetGeneratedImageAttemptsForTest,
  resolveGeneratedImageReviewMode,
} from './generated-image-review'

describe('生图重生次数', () => {
  beforeEach(() => resetGeneratedImageAttemptsForTest())

  test('新图片从第 1 张开始，并保留 2 次自动重生', () => {
    expect(reserveGeneratedImageAttempt('s1', undefined)).toEqual({ attempt: 1, retriesLeft: 2 })
  })

  test('沿 retryOf 链递增，超过上限时拒绝继续', () => {
    recordGeneratedImageAttempt('s1', '/tmp/a.png', 1)
    expect(reserveGeneratedImageAttempt('s1', '/tmp/a.png')).toEqual({ attempt: 2, retriesLeft: 1 })
    recordGeneratedImageAttempt('s1', '/tmp/b.png', 2)
    expect(reserveGeneratedImageAttempt('s1', '/tmp/b.png')).toEqual({ attempt: 3, retriesLeft: 0 })
    recordGeneratedImageAttempt('s1', '/tmp/c.png', 3)
    expect(() => reserveGeneratedImageAttempt('s1', '/tmp/c.png')).toThrow(`已自动重生 ${MAX_GENERATED_IMAGE_RETRIES} 次`)
  })

  test('不同会话的重生链互不影响', () => {
    recordGeneratedImageAttempt('s1', '/tmp/a.png', 3)
    expect(reserveGeneratedImageAttempt('s2', '/tmp/a.png')).toEqual({ attempt: 2, retriesLeft: 1 })
  })

  test('未知的 retryOf（如重启后）按第 2 张保守计算', () => {
    expect(reserveGeneratedImageAttempt('s1', '/tmp/unknown.png')).toEqual({ attempt: 2, retriesLeft: 1 })
  })
})

describe('生图自检方式', () => {
  test('模型能看图或能力未知时附图，否则优先视觉助手', () => {
    expect(resolveGeneratedImageReviewMode({ modelSupportsImages: true, visionRelayAvailable: true })).toBe('image-attached')
    expect(resolveGeneratedImageReviewMode({ modelSupportsImages: undefined, visionRelayAvailable: false })).toBe('image-attached')
    expect(resolveGeneratedImageReviewMode({ modelSupportsImages: false, visionRelayAvailable: true })).toBe('vision-relay')
    expect(resolveGeneratedImageReviewMode({ modelSupportsImages: false, visionRelayAvailable: false })).toBe('unavailable')
  })

  test('无法自检时明确要求不要声称已检查', () => {
    expect(buildGeneratedImageNextStep('unavailable', 2)).toContain('不要声称已检查过图片')
    expect(buildGeneratedImageNextStep('image-attached', 0)).toContain('自动重生次数已用完')
    expect(buildGeneratedImageNextStep('image-attached', 1)).toContain('还可自动重生 1 次')
  })

  test('视觉助手问题不超过 1000 字', () => {
    const instruction = buildVisionReviewInstruction('猫'.repeat(5_000))
    expect(instruction.length).toBeLessThanOrEqual(1_000)
    expect(instruction).toContain('生图要求：猫')
  })
})

describe('回传给模型的预览图', () => {
  test('大图缩到 1024 内并转 JPEG', async () => {
    const source = await sharp({ create: { width: 2048, height: 1024, channels: 3, background: '#4060a0' } }).png().toBuffer()
    const preview = await buildGeneratedImageReviewPreview(source)
    expect(preview.mimeType).toBe('image/jpeg')
    const metadata = await sharp(Buffer.from(preview.data, 'base64')).metadata()
    expect([metadata.width, metadata.height]).toEqual([1024, 512])
  })

  test('透明图保留 PNG，小图不放大', async () => {
    const source = await sharp({ create: { width: 64, height: 32, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()
    const preview = await buildGeneratedImageReviewPreview(source)
    expect(preview.mimeType).toBe('image/png')
    const metadata = await sharp(Buffer.from(preview.data, 'base64')).metadata()
    expect([metadata.width, metadata.height, metadata.hasAlpha]).toEqual([64, 32, true])
  })
})
