/**
 * GenerateImage 工具闭环集成测试（由 pi-image-generation-tools.test.ts 在独立进程中运行）。
 * 生图服务与视觉助手均为 mock，图片真实写入临时目录。
 */

import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const workDir = mkdtempSync(join(tmpdir(), 'mirage-imagegen-loop-'))
let generateCount = 0
let relayConfigured = false
let relayResult: { ok: true; result: Record<string, unknown> } | { ok: false; code: string; message: string } = { ok: true, result: { verdict: '可用' } }
const relayCalls: Array<{ imagePath: string; instruction?: string }> = []

mock.module('../image-generation-service', () => ({
  isImageGenerationConfigured: () => true,
  getImageGenerationSettings: () => ({ enabled: true, baseUrl: 'https://fixture.invalid/v1', defaultModel: 'gpt-image-2', defaultSize: '', hasApiKey: true }),
  generateImageForSession: async () => {
    generateCount += 1
    const path = join(workDir, `image-${generateCount}.png`)
    await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#335577' } }).png().toFile(path)
    return { path, mimeType: 'image/png', width: 1600, height: 900, model: 'fixture-image-model' }
  },
}))
mock.module('../image-generation-size-memory', () => ({
  getModelSizeMemory: () => ({ verified: [], rejected: [] }),
  describeModelSizeMemory: () => '',
}))
mock.module('../vision-relay-service', () => ({
  isVisionRelayConfigured: () => relayConfigured,
  inspectImageWithVisionRelay: async (input: { imagePath: string; instruction?: string }) => {
    relayCalls.push({ imagePath: input.imagePath, instruction: input.instruction })
    return relayResult
  },
}))

const { buildImageGenerationTools, buildImageSizeParameterDescription } = await import('./pi-image-generation-tools')
const { resetGeneratedImageAttemptsForTest } = await import('../generated-image-review')

interface FakeToolResult {
  content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>
}
interface FakeTool {
  execute: (id: string, input: Record<string, unknown>, signal: AbortSignal | undefined, onUpdate: undefined, ctx: unknown) => Promise<FakeToolResult>
}

const fakeSdk = { defineTool: (definition: unknown) => definition } as unknown as typeof import('@earendil-works/pi-coding-agent')

function buildTool(triggeredBy: 'user' | 'automation' = 'user'): FakeTool {
  const [tool] = buildImageGenerationTools(fakeSdk, { sessionId: 'session-1', channelId: 'c1', agentCwd: workDir, allowedRoots: [workDir], triggeredBy })
  return tool as unknown as FakeTool
}

function modelCtx(input: string[]): unknown {
  return { model: { input } }
}

function payloadOf(result: FakeToolResult): Record<string, unknown> {
  const text = result.content.find((block) => block.type === 'text')?.text
  return JSON.parse(text ?? '{}') as Record<string, unknown>
}

beforeEach(() => {
  resetGeneratedImageAttemptsForTest()
  relayConfigured = false
  relayResult = { ok: true, result: { verdict: '可用' } }
  relayCalls.length = 0
})

afterAll(() => rmSync(workDir, { recursive: true, force: true }))

describe('GenerateImage 生图闭环', () => {
  test('未设默认尺寸时提醒必须填写；带上实测记录与默认尺寸', () => {
    expect(buildImageSizeParameterDescription('gpt-image-2.5-sunburst', '', '')).toContain('按 1:1 取最高画质')
    expect(buildImageSizeParameterDescription('flux-pro', '', '')).toContain('无法推算最高画质')
    const text = buildImageSizeParameterDescription('flux-pro', '1536x1024', '实测可用：1536x1024')
    expect(text).toContain('未识别')
    expect(text).toContain('实测可用：1536x1024。')
    expect(text).toContain('默认尺寸 1536x1024')
  })

  test('size 参数说明来自当前默认模型的尺寸能力', () => {
    const tool = buildTool() as unknown as { parameters: { properties: { size: { description: string } } } }
    expect(tool.parameters.properties.size.description).toContain('最大 3840x2160')
    const props = (tool as unknown as { parameters: { properties: Record<string, { description?: string }> } }).parameters.properties
    expect(props.aspectRatio?.description).toContain('最高画质')
    expect(props.referenceImages?.description).toContain('参考图')
  })

  test('当前模型能看图时，结果附带压缩后的图片供模型自检', async () => {
    const result = await buildTool().execute('t1', { prompt: '海边日落' }, undefined, undefined, modelCtx(['text', 'image']))
    expect(result.content[0]?.type).toBe('text')
    const image = result.content.find((block) => block.type === 'image')
    expect(image?.mimeType).toBe('image/jpeg')
    const metadata = await sharp(Buffer.from(image?.data ?? '', 'base64')).metadata()
    expect(metadata.width).toBe(1024)
    expect(payloadOf(result)).toMatchObject({ review: 'image-attached', attempt: 1, retriesLeft: 2, width: 1600 })
  })

  test('纯文本模型且配置了视觉助手时，转交视觉助手并回传结论', async () => {
    relayConfigured = true
    const result = await buildTool().execute('t2', { prompt: '带“新品上市”字样的海报' }, undefined, undefined, modelCtx(['text']))
    expect(result.content.some((block) => block.type === 'image')).toBe(false)
    expect(relayCalls).toHaveLength(1)
    expect(relayCalls[0]?.instruction).toContain('新品上市')
    expect(payloadOf(result)).toMatchObject({ review: 'vision-relay', visualReview: { verdict: '可用' } })
  })

  test('视觉助手失败时降级为未自检，不让模型误以为检查过', async () => {
    relayConfigured = true
    relayResult = { ok: false, code: 'VISION_PROVIDER_ERROR', message: '视觉模型超时' }
    const payload = payloadOf(await buildTool().execute('t3', { prompt: '猫' }, undefined, undefined, modelCtx(['text'])))
    expect(payload).toMatchObject({ review: 'unavailable', visualReview: { error: '视觉模型超时' } })
    expect(String(payload.next)).toContain('不要声称已检查过图片')
  })

  test('自动化触发时不把图片外发给视觉助手', async () => {
    relayConfigured = true
    const payload = payloadOf(await buildTool('automation').execute('t4', { prompt: '猫' }, undefined, undefined, modelCtx(['text'])))
    expect(relayCalls).toHaveLength(0)
    expect(payload.review).toBe('unavailable')
  })

  test('同一张图最多自动重生 2 次，超限时不再发起付费请求', async () => {
    const tool = buildTool()
    const ctx = modelCtx(['text', 'image'])
    const first = payloadOf(await tool.execute('a', { prompt: '猫' }, undefined, undefined, ctx))
    const second = payloadOf(await tool.execute('b', { prompt: '猫，正脸', retryOf: first.path }, undefined, undefined, ctx))
    const third = payloadOf(await tool.execute('c', { prompt: '猫，正脸，白底', retryOf: second.path }, undefined, undefined, ctx))
    expect([first.attempt, second.attempt, third.attempt]).toEqual([1, 2, 3])
    expect(third.retriesLeft).toBe(0)
    const before = generateCount
    await expect(tool.execute('d', { prompt: '猫', retryOf: third.path }, undefined, undefined, ctx)).rejects.toThrow('停止重试')
    expect(generateCount).toBe(before)
  })
})
