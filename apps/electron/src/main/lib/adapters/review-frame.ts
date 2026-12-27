import { createHash } from 'node:crypto'
import { crc32 } from 'node:zlib'

interface ImageHeader {
  width: number
  height: number
  mimeType: 'image/png' | 'image/jpeg'
}

export interface ReviewFrame {
  width: number
  height: number
  /** 只供本轮在本机去重，不能放进提示或日志。 */
  digest: string
  tone: 'dark' | 'light' | 'balanced'
  contrast: 'flat' | 'varied'
  image?: { mimeType: ImageHeader['mimeType']; data: string }
}

const MAX_SOURCE_BYTES = 10 * 1024 * 1024
const MAX_SOURCE_PIXELS = 20_000_000
const MAX_SOURCE_EDGE = 8192
const MAX_FRAME_BYTES = 600 * 1024
const MAX_FRAME_EDGE = 1280
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex')
const DEFAULT_DENSITY = Buffer.from('000003e8000003e801', 'hex')

function pngHeader(bytes: Buffer, strict: boolean): ImageHeader | undefined {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return
  let pixels = false
  let density = false
  let offset = 8
  for (let chunks = 0; chunks < 4096 && offset + 12 <= bytes.length; chunks++) {
    const size = bytes.readUInt32BE(offset)
    const end = offset + 12 + size
    if (end > bytes.length || crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return
    const tag = bytes.toString('latin1', offset + 4, offset + 8)
    if (offset === 8) {
      if (tag !== 'IHDR' || size !== 13) return
    } else if (tag === 'IEND') {
      if (!pixels || size !== 0 || end !== bytes.length) return
      return { mimeType: 'image/png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
    } else if (tag === 'IDAT') {
      pixels ||= size > 0
    } else if (tag === 'IHDR' || tag === 'acTL' || tag === 'fcTL' || tag === 'fdAT') {
      return
    } else if (strict) {
      // 重编码后只允许像素和 sharp 写入的固定默认密度，不带文本、色彩配置或 EXIF。
      if (tag !== 'pHYs' || density || pixels || !bytes.subarray(offset + 8, end - 4).equals(DEFAULT_DENSITY)) return
      density = true
    }
    offset = end
  }
}

function jpegHeader(bytes: Buffer, strict: boolean): ImageHeader | undefined {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return
  let header: ImageHeader | undefined
  let scanning = false
  let offset = 2
  let segments = 0
  while (offset < bytes.length) {
    // 扫描数据中 FF00 表示普通字节，FFD0～FFD7 为重启标记。不可把缩略图的 EOI 当作文件末尾。
    if (scanning) offset = bytes.indexOf(0xff, offset)
    if (offset < 0 || bytes[offset++] !== 0xff) return
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker === undefined) return
    if (scanning && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) continue
    if (marker === 0xd9) return scanning && offset === bytes.length ? header : undefined
    if (++segments > 4096 || offset + 2 > bytes.length) return
    const size = bytes.readUInt16BE(offset)
    if (size < 2 || offset + size > bytes.length) return
    if (marker >= 0xc0 && marker <= 0xc2) {
      if (header || size < 8) return
      header = { mimeType: 'image/jpeg', width: bytes.readUInt16BE(offset + 5), height: bytes.readUInt16BE(offset + 3) }
    } else if (marker === 0xda) {
      if (!header || size < 6) return
    } else if (marker === 0xfe || (marker >= 0xe0 && marker <= 0xef)) {
      // 只放行不带缩略图的标准 JFIF 头。源图允许携带 EXIF，在解码后统一丢弃。
      if (strict && (marker !== 0xe0 || offset !== 4 || size !== 16
        || bytes.toString('latin1', offset + 2, offset + 7) !== 'JFIF\0' || bytes.readUInt16BE(offset + 14) !== 0)) return
    } else if (marker !== 0xdb && marker !== 0xc4 && marker !== 0xdd) {
      return
    }
    scanning = marker === 0xda
    offset += size
  }
}

/** 只检查静态图容器和输入限额。strict 另拒绝附带元数据，调用方仍须完整解码并检查各自的传输限额。 */
export function inspectReviewImage(bytes: Buffer, strict = false): ImageHeader | undefined {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_SOURCE_BYTES) return
  const header = bytes[0] === 0xff ? jpegHeader(bytes, strict) : pngHeader(bytes, strict)
  if (!header) return
  const { width, height } = header
  if (!width || !height || Math.max(width, height) > MAX_SOURCE_EDGE || width * height > MAX_SOURCE_PIXELS) return
  return header
}

function inlineImage(content: unknown): Buffer | undefined {
  if (!Array.isArray(content) || content.length > 8) return
  let image: ReviewFrame['image']
  for (const block of content as unknown[]) {
    if (!block || typeof block !== 'object' || Array.isArray(block)) return
    const item = block as Record<string, unknown>
    if (item.type === 'text') continue
    if (item.type !== 'image' || image) return
    const { mimeType, data } = item
    if ((mimeType !== 'image/png' && mimeType !== 'image/jpeg') || typeof data !== 'string') return
    image = { mimeType, data }
  }
  if (!image) return
  const { mimeType, data } = image
  if (data.length > 4 * Math.ceil(MAX_SOURCE_BYTES / 3) || data.length % 4 !== 0
    || !data.startsWith(mimeType === 'image/png' ? 'iVBORw0KGgo' : '/9j/')) return
  const bytes = Buffer.from(data, 'base64')
  // Buffer.from 容忍空格、截断和 URL 安全字母，严格回转只接受 Pi 的标准内联编码。
  if (bytes.toString('base64') !== data || inspectReviewImage(bytes)?.mimeType !== mimeType) return
  return bytes
}

/** 对白底合成后的缩略图计算亮度均值与标准差，只描述分布，不据此判断美观或合格。 */
function distribution(rgb: Buffer): Pick<ReviewFrame, 'tone' | 'contrast'> {
  let sum = 0
  let squares = 0
  for (let i = 0; i < rgb.length; i += 3) {
    const luma = 0.2126 * rgb[i]! + 0.7152 * rgb[i + 1]! + 0.0722 * rgb[i + 2]!
    sum += luma
    squares += luma * luma
  }
  const count = rgb.length / 3
  const mean = sum / count
  return {
    tone: mean < 85 ? 'dark' : mean > 170 ? 'light' : 'balanced',
    contrast: squares / count - mean * mean < 12 ** 2 ? 'flat' : 'varied',
  }
}

export async function reviewFrame(content: unknown, allowImage: boolean): Promise<ReviewFrame | undefined> {
  try {
    const source = inlineImage(content)
    if (!source) return
    const { default: sharp } = await import('sharp')
    const pipeline = sharp(source, { failOn: 'warning', limitInputPixels: MAX_SOURCE_PIXELS, limitInputChannels: 4 })
    const metadata = await pipeline.metadata()
    if (metadata.format !== (source[0] === 0xff ? 'jpeg' : 'png') || (metadata.pages ?? 1) !== 1) return
    const { width, height } = metadata.autoOrient
    const { data, info } = await pipeline.autoOrient()
      .resize(MAX_FRAME_EDGE, MAX_FRAME_EDGE, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#fff' }).toColourspace('srgb').raw().timeout({ seconds: 4 })
      .toBuffer({ resolveWithObject: true })
    if (info.channels !== 3 || !data.length || Math.max(info.width, info.height) > MAX_FRAME_EDGE) return
    const frame: ReviewFrame = {
      width, height,
      digest: createHash('sha256').update(`${width}x${height}\0`).update(data).digest('hex'),
      ...distribution(data),
    }
    if (allowImage !== true) return frame

    // 从独立像素缓冲重新编码，杜绝容器、附带文本、透明像素下的隐藏颜色随图带出。
    const preview = () => sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } })
    let bytes = await preview().png({ compressionLevel: 8, adaptiveFiltering: true }).toBuffer()
    // 同一编码器处理小图可能产生完全相同的文件，换压缩级别仍可无损保留线条。
    if (bytes.equals(source)) bytes = await preview().png({ compressionLevel: 1 }).toBuffer()
    if (bytes.length > MAX_FRAME_BYTES) {
      bytes = await preview().jpeg({ quality: 88, chromaSubsampling: '4:4:4' }).toBuffer()
    }
    if (bytes.length > MAX_FRAME_BYTES || bytes.equals(source)) {
      bytes = await preview().resize(896, 896, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 76 }).toBuffer()
    }
    if (bytes.length > MAX_FRAME_BYTES || bytes.equals(source)) return
    const header = inspectReviewImage(bytes, true)
    if (!header || Math.max(header.width, header.height) > MAX_FRAME_EDGE) return
    frame.image = { mimeType: header.mimeType, data: bytes.toString('base64') }
    return frame
  } catch {
    // 工具结果和解码异常可能含本地资料，不记录原文。复核缺少可用画面时由调用方降级。
    return
  }
}
