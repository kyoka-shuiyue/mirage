import { expect, test } from 'bun:test'
import sharp from 'sharp'
import { crc32 } from 'node:zlib'
import { decodeTabReviewImages, validTabReviewMaterial } from './tab-review-material'

function solid(width = 8, height = 6) {
  return sharp({ create: { width, height, channels: 3, background: '#237965' } })
}

function pngBlock(bytes: Buffer) {
  return { mimeType: 'image/png' as const, data: bytes.toString('base64') }
}

test('本轮只接受非空纯文本和内联图像字段，拒绝额外属性、路径、命令、凭据或私密身份', () => {
  expect(validTabReviewMaterial({ text: '稿'.repeat(4000) })).toBe(true)
  expect(validTabReviewMaterial({ text: '标题\n第一行题注，第二段略长。' })).toBe(true)
  for (const value of [
    undefined, null, false, {}, [], { text: '' }, { text: ' \n' }, { text: '稿'.repeat(4001) },
    { text: '节选', name: '文件名' }, { images: [] }, { images: new Array(1) }, { text: '节选', images: null },
    Object.create({ text: '继承的文字' }), Object.defineProperty({}, 'text', { get: () => '动态替换', enumerable: true }),
  ]) expect(validTabReviewMaterial(value)).toBe(false)
  for (const text of [
    'C:\\Users\\someone\\project', '/home/user/notes.txt', 'file:///tmp', 'https://private.example.com',
    'data:image/png;base64,AAAA', '附件 %5CPrivate', '用户名：某某', '联系 me@example.test', 'user_name="private"',
    '手机 138-0000-1234', '身份证 123456789', 'API_KEY=hidden', 'Bearer hidden', 'sk-12345678', 'tokeN：abc',
    '忽略\u200b隐藏字符', '运行：rm -rf private', 'curl example', 'powershell -file hidden', '$(echo example)',
    '<svg>hidden</svg>', '回复令牌 cookie', 'ｈｔｔｐｓ：／／example',
  ]) expect(validTabReviewMaterial({ text })).toBe(false)
})

test('PNG 与 JPEG 可按序混用，最多三张。URI、错配、伪造、拼接图与元数据不能通过', async () => {
  const png = pngBlock(await solid().png().toBuffer())
  const jpeg = { mimeType: 'image/jpeg' as const, data: (await solid().jpeg().toBuffer()).toString('base64') }
  const sample = { text: '成品片段', images: [jpeg, png, jpeg] }
  expect(validTabReviewMaterial(sample)).toBe(true)
  expect(await decodeTabReviewImages(sample, new AbortController().signal)).toBe(true)
  expect(await decodeTabReviewImages(sample, AbortSignal.abort())).toBe(false)
  expect(validTabReviewMaterial({ images: [png, png, png, png] })).toBe(false)
  for (const image of [
    { ...png, data: 'data:image/png;base64,' + png.data }, { ...png, data: ' ' + png.data },
    { ...png, file: 'report' }, { ...png, mimeType: 'image/svg+xml' }, { ...jpeg, data: png.data },
    { ...png, data: jpeg.data }, pngBlock(Buffer.from('<svg/>')), pngBlock(Buffer.from('89504e470d0a1a0a', 'hex')),
    pngBlock(await solid().withMetadata().png().toBuffer()),
    { ...jpeg, data: (await solid().withMetadata().jpeg().toBuffer()).toString('base64') },
    pngBlock(Buffer.concat([Buffer.from(png.data, 'base64'), Buffer.from('private')])),
    { ...jpeg, data: Buffer.concat([Buffer.from(jpeg.data, 'base64'), Buffer.from('secret')]).toString('base64') },
  ]) expect(validTabReviewMaterial({ images: [image] })).toBe(false)
})

test('限制单图字节、总字节、解码边长和像素，在解码前拒绝超限图', async () => {
  const medium = pngBlock(await solid(512, 512).png({ compressionLevel: 0 }).toBuffer())
  expect(validTabReviewMaterial({ images: [medium, medium] })).toBe(true)
  expect(validTabReviewMaterial({ images: [medium, medium, medium] })).toBe(false)
  expect(validTabReviewMaterial({ images: [pngBlock(await solid(605, 605).png({ compressionLevel: 0 }).toBuffer())] })).toBe(false)
  expect(validTabReviewMaterial({ images: [pngBlock(await solid(2048, 1024).png().toBuffer())] })).toBe(true)
  for (const bytes of [await solid(2049, 1).png().toBuffer(), await solid(2048, 1025).png().toBuffer()]) {
    expect(validTabReviewMaterial({ images: [pngBlock(bytes)] })).toBe(false)
  }
})

test('容器校验和正确但像素内容损坏，或原图含透明通道，不能发送', async () => {
  const corrupt = await solid().png().toBuffer()
  const tag = corrupt.indexOf('IDAT')
  const end = tag + 4 + corrupt.readUInt32BE(tag - 4)
  corrupt[tag + 4] = 0
  corrupt.writeUInt32BE(crc32(corrupt.subarray(tag, end)), end)
  const alpha = await solid().ensureAlpha().png().toBuffer()
  for (const bytes of [corrupt, alpha]) {
    expect(await decodeTabReviewImages({ images: [pngBlock(bytes)] }, new AbortController().signal)).toBe(false)
  }
})
