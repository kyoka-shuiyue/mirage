import { describe, expect, test } from 'bun:test'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { inspectReviewImage, reviewFrame } from './review-frame'

function block(bytes: Buffer, mimeType = 'image/png') {
  return { type: 'image', mimeType, data: bytes.toString('base64') }
}

function solid(background: string, width = 64, height = 32) {
  return sharp({ create: { width, height, channels: 4, background } })
}

function pngChunk(name: string, payload: Buffer): Buffer {
  const chunk = Buffer.alloc(payload.length + 12)
  chunk.writeUInt32BE(payload.length)
  chunk.write(name, 4)
  payload.copy(chunk, 8)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
  return chunk
}

describe('只从 Pi 工具回执里接收唯一一张内联静态截图', () => {
  test('忽略地址、文字与其中的编码内容，未授权时只返回本机观察及去重键', async () => {
    const source = await solid('#fafafa').png().toBuffer()
    const image = block(source)
    const frame = await reviewFrame([
      { type: 'text', text: 'https://local.invalid/private?token=hidden' },
      { type: 'text', text: image.data },
      image,
    ], false)
    expect(frame).toEqual({
      width: 64, height: 32, tone: 'light', contrast: 'flat', digest: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    expect(frame).not.toHaveProperty('image')
    expect(frame?.digest).toBe((await reviewFrame([image], true))?.digest)
    expect(frame?.digest).not.toBe((await reviewFrame([block(await solid('#fafafa', 32, 64).png().toBuffer())], false))?.digest)
  })

  test('多图、文件、路径、网址、文本、假 MIME 和非标准编码均不给出画面', async () => {
    const image = block(await solid('#332211').png().toBuffer())
    for (const invalid of [
      null, [], image, image.data, [null], [image, image], [image, { type: 'image' }],
      [image, { type: 'file', path: 'a.jpg' }], [{ ...image, type: 'text' }], [{ ...image, type: 'image_url' }],
      [{ ...image, mimeType: undefined }], [{ ...image, mimeType: 'image/jpeg' }], [{ ...image, mimeType: 'image/webp' }],
      [{ type: 'image', mimeType: 'image/png', url: 'https://local.invalid/image' }],
      [{ type: 'image', mimeType: 'image/png', get data() { throw new Error('无效工具回执') } }],
    ]) {
      expect(await reviewFrame(invalid, true)).toBeUndefined()
    }
    for (const data of [
      'C:/example.png', 'https://local.invalid/frame', 'file:///example.png', 'data:image/png;base64,' + image.data,
      Buffer.from('<svg/>').toString('base64'), image.data + '    ', 'iVBORw0KGgoA' + 'A'.repeat(14 * 1024 * 1024),
    ]) {
      expect(await reviewFrame([{ ...image, data }], true)).toBeUndefined()
    }
  })

  test('拒绝超长边、超像素和动画，完整容器中的坏像素也必须解码失败', async () => {
    const png = await solid('#000').png().toBuffer()
    const ihdr = png.subarray(16, 29)
    const badPixels = Buffer.concat([png.subarray(0, 33), pngChunk('IDAT', Buffer.alloc(16)), png.subarray(-12)])
    expect(inspectReviewImage(badPixels)).toBeDefined()
    expect(await reviewFrame([block(badPixels)], false)).toBeUndefined()
    for (const [width, height] of [[8193, 1], [1, 8193], [5000, 5000], [0, 1]] as const) {
      const payload = Buffer.from(ihdr)
      payload.writeUInt32BE(width)
      payload.writeUInt32BE(height, 4)
      const excessive = Buffer.concat([png.subarray(0, 8), pngChunk('IHDR', payload), png.subarray(33)])
      expect(inspectReviewImage(excessive)).toBeUndefined()
      expect(await reviewFrame([block(excessive)], true)).toBeUndefined()
    }
    const apng = Buffer.concat([png.subarray(0, 33), pngChunk('acTL', Buffer.alloc(8)), png.subarray(33)])
    expect(await reviewFrame([block(apng)], true)).toBeUndefined()
  })

  test.each(['png', 'jpeg'] as const)('%s 拒绝截断、拼接与尾随内容，即使伪造了第二个结束标记', async format => {
    const bytes = await solid('#fff')[format]().toBuffer()
    for (const invalid of [
      bytes.subarray(0, -1), Buffer.concat([bytes, bytes]),
      Buffer.concat([bytes, Buffer.from('PRIVATE'), bytes.subarray(format === 'png' ? -12 : -2)]),
    ]) {
      expect(inspectReviewImage(invalid)).toBeUndefined()
      expect(await reviewFrame([block(invalid, 'image/' + format)], true)).toBeUndefined()
    }
  })
})

describe('画面只描述真实可见的明暗和对比，附图必须来自重新编码的像素', () => {
  test('同编码器生成的单像素 PNG 保留像素和去重键，绝不复用原文件字节', async () => {
    const source = await sharp(Buffer.from([11, 29, 146]), { raw: { width: 1, height: 1, channels: 3 } })
      .png({ compressionLevel: 8, adaptiveFiltering: true }).toBuffer()
    const frame = await reviewFrame([block(source)], true)
    expect(frame?.image?.mimeType).toBe('image/png')
    const preview = Buffer.from(frame!.image!.data, 'base64')
    expect(preview.equals(source)).toBe(false)
    expect(await sharp(preview).raw().toBuffer()).toEqual(Buffer.from([11, 29, 146]))
    expect((await reviewFrame([block(preview)], false))?.digest).toBe(frame?.digest)
  })

  test.each([
    ['#101010', 'dark'], ['#828282', 'balanced'], ['#fefefe', 'light'], ['#00000000', 'light'],
  ] as const)('对白底合成后的单色 %s 识别为 %s 且变化小', async (color, tone) => {
    const frame = await reviewFrame([block(await solid(color).png().toBuffer())], false)
    expect(frame?.tone).toBe(tone)
    expect(frame?.contrast).toBe('flat')
  })

  test('明暗各半和细线保持清晰，按原始尺寸报告并等比压缩', async () => {
    const pixels = Buffer.alloc(2560 * 1280 * 3)
    pixels.fill(255, pixels.length / 2)
    for (let row = 0; row < 640; row++) {
      const start = (row * 2560 + 128) * 3
      pixels.fill(255, start, start + 6)
    }
    const source = await sharp(pixels, { raw: { width: 2560, height: 1280, channels: 3 } }).png().toBuffer()
    const frame = await reviewFrame([block(source)], true)
    expect(frame).toMatchObject({ width: 2560, height: 1280, tone: 'balanced', contrast: 'varied' })
    expect(frame?.image?.mimeType).toBe('image/png')
    const image = Buffer.from(frame!.image!.data, 'base64')
    expect(inspectReviewImage(image, true)).toEqual({ width: 1280, height: 640, mimeType: 'image/png' })
    expect(image.length).toBeLessThanOrEqual(600 * 1024)
    const row = await sharp(image).extract({ left: 63, top: 100, width: 3, height: 1 }).greyscale().raw().toBuffer()
    expect(row[0]!).toBeLessThan(50)
    expect(row[1]!).toBeGreaterThan(200)
    expect(row[2]!).toBeLessThan(50)
  })

  test.each(['png', 'jpeg'] as const)('%s 先按 EXIF 旋正，保留小图尺寸，剔除隐私元数据', async format => {
    const source = await solid('#c5dded', 120, 40).withMetadata({ orientation: 6 })
      .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/">PRIVATE-FRAME</x:xmpmeta>')
      [format]({ progressive: true }).toBuffer()
    expect((await sharp(source).metadata()).xmp?.includes('PRIVATE-FRAME')).toBe(true)
    expect(inspectReviewImage(source, true)).toBeUndefined()
    const frame = await reviewFrame([block(source, 'image/' + format)], true)
    expect([frame?.width, frame?.height]).toEqual([40, 120])
    const bytes = Buffer.from(frame!.image!.data, 'base64')
    expect(bytes.equals(source)).toBe(false)
    expect(bytes.includes('PRIVATE-FRAME')).toBe(false)
    const metadata = await sharp(bytes).metadata()
    expect([metadata.width, metadata.height]).toEqual([40, 120])
    expect([metadata.exif, metadata.icc, metadata.xmp, metadata.orientation, metadata.iptc].every(v => !v)).toBe(true)
    expect(inspectReviewImage(bytes, true)?.mimeType).toBe(frame?.image?.mimeType)
  })

  test('高噪声 PNG 触发有界 JPEG 降采样，重新解码的图仍满足传输限制', async () => {
    const pixels = Buffer.alloc(1280 * 1280 * 3)
    let state = 42
    for (let i = 0; i < pixels.length; i++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0
      pixels[i] = state >>> 24
    }
    const source = await sharp(pixels, { raw: { width: 1280, height: 1280, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer()
    const frame = await reviewFrame([block(source)], true)
    expect(frame?.image?.mimeType).toBe('image/jpeg')
    const bytes = Buffer.from(frame!.image!.data, 'base64')
    expect(bytes.length).toBeLessThanOrEqual(600 * 1024)
    const info = await sharp(bytes).raw().toBuffer({ resolveWithObject: true })
    expect(info.info.width).toBeLessThanOrEqual(1280)
    expect(info.info.height).toBe(info.info.width)
    expect(inspectReviewImage(bytes, true)?.mimeType).toBe('image/jpeg')
  })
})
