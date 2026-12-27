import { inspectReviewImage } from './adapters/review-frame'

/** 仅供本次独立复核使用。路径、名称、原始工具结果和附件地址均不属于此契约。 */
export interface TabReviewMaterial {
  text?: string
  images?: { mimeType: 'image/png' | 'image/jpeg'; data: string }[]
}

const MAX_IMAGE_BYTES = 1024 * 1024
const MAX_TOTAL_BYTES = 2 * MAX_IMAGE_BYTES
const MAX_PIXELS = 2_097_152

function onlyFields(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return (proto === Object.prototype || proto === null) && Reflect.ownKeys(value).every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    return typeof key === 'string' && fields.includes(key) && descriptor?.enumerable && 'value' in descriptor
  })
}

// 只接收经过筛选的可见文本。命中敏感迹象时整份拒绝，不凭截断猜测私密字段的边界。
const credential = /密码|口令|私钥|密钥|凭据|验证码|访问令牌|api[\s._-]*key|password|passwd|secret|bearer\s|access[\s._-]*token|private[\s._-]*key|credentials?|authorization|cookie|(?:token|key|auth|pass|signature|session.?id|pin|jwt|sig)["']?\s*(?:[:=]|%3[ad])|sk-[\w-]{6}|gh[pousr]_\w{8}|-----BEGIN/i
const identity = /[账帐]号|账户|身份证|护照号|手机号|银行卡|联系地址|家庭住址|(?:姓名|电话|地址|用户(?:名|ID)|收件人|邮箱|联系(?:人|方式)|工号)\s*[:=]|\b(?:user(?:.?name|.?id)?|owner|email|phone|account|full.?name)\b["']?\s*[:=]|@|(?:\d[ ()-]?){7,}|[\w.-]{24,}|(?:\d{1,3}\.){3}\d{1,3}/i
const location = /[\\/<>\x60]|%(?:2f|5c|3a|40)|(?:file|https?|javascript|data|blob|mailto|ftp|sftp|ssh|mirage|proma|session|mcp|skill|todo|calendar)\s*:|\b(?:[a-z\d-]+\.)+[a-z]{2,}\b/i
const command = /(?:\$\(|\$\{|&&|\|\||#!|\b(?:sudo|curl|wget|powershell|pwsh|cmd|bash|sh|rm|del|rmdir|git|bun|npm|pnpm|python\d*|node|echo|invoke-expression|invoke-webrequest|start-process|remove-item)(?:\.exe)?(?:\s|$))|(?:执行|运行|输入)(?:以下)?(?:命令|脚本)/i

function safeText(value: unknown): boolean {
  if (typeof value !== 'string' || !value.trim() || value.length > 4000) return false
  const text = value.normalize('NFKC')
  return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(text)
    && !credential.test(text) && !identity.test(text) && !location.test(text) && !command.test(text)
}

/** IPC 两端都检查结构、容器和大小。发送前还须完整解码，拒绝压缩数据损坏的伪图。 */
export function validTabReviewMaterial(value: unknown): value is TabReviewMaterial {
  if (!onlyFields(value, ['text', 'images'])) return false
  if (Object.hasOwn(value, 'text') && !safeText(value.text)) return false
  if (!Object.hasOwn(value, 'images')) return Object.hasOwn(value, 'text')
  const images: unknown = value.images
  if (!Array.isArray(images) || Object.getPrototypeOf(images) !== Array.prototype || !images.length || images.length > 3
    || Reflect.ownKeys(images).length !== images.length + 1) return false
  let total = 0
  for (let index = 0; index < images.length; index++) {
    const image: unknown = Object.getOwnPropertyDescriptor(images, index)?.value
    if (!onlyFields(image, ['mimeType', 'data'])) return false
    const { mimeType, data } = image
    if ((mimeType !== 'image/png' && mimeType !== 'image/jpeg') || typeof data !== 'string'
      || !data || data.length % 4 !== 0 || data.length > 4 * Math.ceil(MAX_IMAGE_BYTES / 3)) return false
    const bytes = Buffer.from(data, 'base64')
    total += bytes.length
    if (bytes.length > MAX_IMAGE_BYTES || total > MAX_TOTAL_BYTES || bytes.toString('base64') !== data) return false
    const header = inspectReviewImage(bytes, true)
    if (!header || header.mimeType !== mimeType || Math.max(header.width, header.height) > 2048
      || header.width * header.height > MAX_PIXELS) return false
  }
  return true
}

/** 只接收本机重编码的静态 RGB 画面，不向服务端转交原文件、元数据或透明像素。 */
export async function decodeTabReviewImages(material: TabReviewMaterial, signal: AbortSignal): Promise<boolean> {
  if (!material.images) return true
  try {
    const { default: sharp } = await import('sharp')
    for (const image of material.images) {
      if (signal.aborted) return false
      const bytes = Buffer.from(image.data, 'base64')
      const pipeline = sharp(bytes, { failOn: 'warning', limitInputPixels: MAX_PIXELS, limitInputChannels: 3 })
      const metadata = await pipeline.metadata()
      if (metadata.format !== (image.mimeType === 'image/png' ? 'png' : 'jpeg')
        || (metadata.pages ?? 1) !== 1 || metadata.channels !== 3 || metadata.hasAlpha || metadata.depth !== 'uchar') return false
      await pipeline.raw().timeout({ seconds: 2 }).toBuffer()
    }
    return !signal.aborted
  } catch {
    return false
  }
}
