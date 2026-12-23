import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import sharp from 'sharp'

const temporaryPrefix = 'mirage-image-generation-integration-'
const temporaryRoot = mkdtempSync(join(tmpdir(), temporaryPrefix))
const configDir = join(temporaryRoot, 'config')
const workspace = join(temporaryRoot, 'workspace')
const outsideWorkspace = join(temporaryRoot, 'outside-workspace')
const settingsFile = join(configDir, 'image-generation.json')
const fixtureApiKey = 'fixture-only-not-a-real-api-key'
const defaultModel = 'fixture-image-default-model'

let encryptionAvailable = true

interface CapturedImageRequest {
  authorization: string | undefined
  body: Record<string, unknown>
}

interface StoredSettingsFixture {
  /** v2 多供应商格式：Key 存在默认供应商上 */
  apiKeyEncrypted?: string
}

interface CancelRouteFixture {
  started: Promise<void>
  markStarted: () => void
  responseGate: Promise<void>
  releaseResponse: () => void
  handlerFinished: Promise<void>
  markHandlerFinished: () => void
}

let imageRequests: CapturedImageRequest[] = []
let modelAuthorizations: Array<string | undefined> = []
let cancelRoute: CancelRouteFixture | undefined

const safeStorageFixture = {
  isEncryptionAvailable: (): boolean => encryptionAvailable,
  encryptString: (value: string): Buffer => Buffer.from(`fixture-cipher:${value}`, 'utf8'),
  decryptString: (value: Buffer): string => {
    const encoded = value.toString('utf8')
    if (!encoded.startsWith('fixture-cipher:')) throw new Error('fixture 密文无效')
    return encoded.slice('fixture-cipher:'.length)
  },
}

mock.module('electron', () => ({ safeStorage: safeStorageFixture }))
mock.module('./config-paths', () => ({ getConfigDir: () => configDir }))
mock.module('./proxy-settings-service', () => ({ getEffectiveProxyUrl: async () => undefined }))

const {
  discoverImageGenerationModels,
  generateImageForSession,
  getImageGenerationSettings,
  isImageGenerationConfigured,
  updateImageGenerationSettings,
} = await import('./image-generation-service')

const pngFixture = await sharp({
  create: { width: 2, height: 3, channels: 4, background: { r: 20, g: 40, b: 60, alpha: 1 } },
}).png().toBuffer()

function imageResponse(bytes = pngFixture): Response {
  return Response.json({ data: [{ b64_json: bytes.toString('base64'), revised_prompt: '隔离 fixture 图片' }] })
}

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === '/v1/models' && request.method === 'GET') {
      modelAuthorizations.push(request.headers.get('authorization') ?? undefined)
      return Response.json({ data: [
        { id: 'fixture-text-model' },
        { id: 'fixture-image-model' },
        { id: 'fixture-image-model' },
      ] })
    }
    if (url.pathname === '/v1/images/generations' && request.method === 'POST') {
      const body = JSON.parse(await request.text()) as Record<string, unknown>
      imageRequests.push({ authorization: request.headers.get('authorization') ?? undefined, body })
      if (body.prompt === 'fixture cancellation') {
        const route = cancelRoute
        if (route) {
          route.markStarted()
          await route.responseGate
          route.markHandlerFinished()
        }
      }
      if (body.prompt === 'fixture invalid image') return imageResponse(Buffer.from('not an image', 'utf8'))
      // 模拟中转站拒绝某个尺寸，并在报错里列出可用尺寸
      if (body.prompt === 'fixture reject size' && body.size === '1920x1080') {
        return Response.json({ error: { message: 'Invalid size 1920x1080. Supported sizes: 1024x1024, 1536x1024' } }, { status: 400 })
      }
      return imageResponse()
    }
    return new Response('fixture route not found', { status: 404 })
  },
})

function baseUrl(): string {
  return `http://127.0.0.1:${server.port}/v1`
}

function configure(enabled = true): void {
  updateImageGenerationSettings({
    enabled,
    baseUrl: baseUrl(),
    defaultModel,
    apiKey: fixtureApiKey,
  })
}

function readStoredSettings(): StoredSettingsFixture {
  const stored = JSON.parse(readFileSync(settingsFile, 'utf8')) as { defaultProviderId?: string; providers?: Array<{ id: string; apiKeyEncrypted?: string }> }
  const provider = stored.providers?.find((item) => item.id === stored.defaultProviderId)
  return { apiKeyEncrypted: provider?.apiKeyEncrypted }
}

function armCancelRoute(): CancelRouteFixture {
  let markStarted!: () => void
  let releaseResponse!: () => void
  let markHandlerFinished!: () => void
  const fixture: CancelRouteFixture = {
    started: new Promise<void>((resolvePromise) => { markStarted = resolvePromise }),
    markStarted: () => markStarted(),
    responseGate: new Promise<void>((resolvePromise) => { releaseResponse = resolvePromise }),
    releaseResponse: () => releaseResponse(),
    handlerFinished: new Promise<void>((resolvePromise) => { markHandlerFinished = resolvePromise }),
    markHandlerFinished: () => markHandlerFinished(),
  }
  cancelRoute = fixture
  return fixture
}

function clearScenario(): void {
  encryptionAvailable = true
  imageRequests = []
  modelAuthorizations = []
  cancelRoute = undefined
  removeScenarioDirectory(configDir)
  removeScenarioDirectory(workspace)
  removeScenarioDirectory(outsideWorkspace)
  mkdirSync(workspace, { recursive: true })
  mkdirSync(outsideWorkspace, { recursive: true })
}

function samePath(first: string, second: string): boolean {
  return first.toLowerCase() === second.toLowerCase()
}

function validatedTemporaryRoot(): string {
  const absoluteRoot = resolve(temporaryRoot)
  const expectedParent = resolve(tmpdir())
  if (
    !isAbsolute(absoluteRoot)
    || !samePath(dirname(absoluteRoot), expectedParent)
    || !basename(absoluteRoot).startsWith(temporaryPrefix)
    || lstatSync(absoluteRoot).isSymbolicLink()
  ) throw new Error('拒绝清理不符合前缀与绝对路径校验的测试临时目录')
  const canonicalRoot = realpathSync(absoluteRoot)
  if (!samePath(canonicalRoot, absoluteRoot)) throw new Error('拒绝清理真实路径与自建临时根不一致的目录')
  return canonicalRoot
}

function isStrictlyInside(candidate: string, root: string): boolean {
  const relativePath = relative(root, candidate)
  return relativePath !== ''
    && relativePath !== '.'
    && relativePath !== '..'
    && !relativePath.startsWith(`..${sep}`)
    && !isAbsolute(relativePath)
}

function assertNoSymlinkEscape(directory: string, root: string): void {
  for (const entry of readdirSync(directory)) {
    const childPath = join(directory, entry)
    const childStats = lstatSync(childPath)
    if (childStats.isSymbolicLink()) {
      const linkTarget = realpathSync(childPath)
      if (!isStrictlyInside(linkTarget, root)) throw new Error('拒绝递归清理含有越出测试临时根的符号链接或 junction 的目录')
      continue
    }
    if (childStats.isDirectory()) {
      const canonicalChild = realpathSync(childPath)
      if (!isStrictlyInside(canonicalChild, root)) throw new Error('拒绝递归清理真实路径越出测试临时根的目录')
      assertNoSymlinkEscape(canonicalChild, root)
    }
  }
}

function removeScenarioDirectory(target: string): void {
  const root = validatedTemporaryRoot()
  const absoluteTarget = resolve(target)
  if (
    !isAbsolute(absoluteTarget)
    || samePath(absoluteTarget, root)
    || !samePath(dirname(absoluteTarget), root)
    || !isStrictlyInside(absoluteTarget, root)
  ) throw new Error('拒绝清理测试临时根自身或范围外的场景目录')

  let targetStats: ReturnType<typeof lstatSync>
  try {
    targetStats = lstatSync(absoluteTarget)
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return
    throw error
  }
  if (targetStats.isSymbolicLink()) throw new Error('拒绝递归清理作为符号链接或 junction 的场景目录')
  const canonicalTarget = realpathSync(absoluteTarget)
  if (!isStrictlyInside(canonicalTarget, root)) throw new Error('拒绝清理真实路径越出测试临时根的场景目录')
  if (targetStats.isDirectory()) assertNoSymlinkEscape(canonicalTarget, root)
  rmSync(absoluteTarget, { recursive: true, force: true })
}

function removeOwnedTemporaryRoot(): void {
  const absoluteRoot = validatedTemporaryRoot()
  assertNoSymlinkEscape(absoluteRoot, absoluteRoot)
  rmSync(absoluteRoot, { recursive: true, force: true })
}

beforeEach(clearScenario)
afterAll(() => {
  server.stop(true)
  removeOwnedTemporaryRoot()
})

describe('生图配置与会话服务隔离集成', () => {
  test('给定已安全保存的 Key When 留空保留并显式清除且关闭 Then 配置视图与磁盘均不泄漏秘密', async () => {
    const firstView = updateImageGenerationSettings({ enabled: true, baseUrl: baseUrl(), defaultModel, apiKey: fixtureApiKey })
    expect(firstView).toMatchObject({ enabled: true, defaultModel, hasApiKey: true })
    expect(firstView).not.toHaveProperty('apiKey')
    expect(JSON.stringify(firstView)).not.toContain(fixtureApiKey)
    const originalCiphertext = readStoredSettings().apiKeyEncrypted
    expect(originalCiphertext).toBeTruthy()
    expect(readFileSync(settingsFile, 'utf8')).not.toContain(fixtureApiKey)

    const retainedView = updateImageGenerationSettings({ enabled: true, baseUrl: baseUrl(), defaultModel })
    expect(retainedView.hasApiKey).toBe(true)
    expect(readStoredSettings().apiKeyEncrypted).toBe(originalCiphertext)
    expect(JSON.stringify(getImageGenerationSettings())).not.toContain(fixtureApiKey)
    await generateImageForSession({ prompt: 'prove retained fixture key' }, { cwd: workspace, allowedRoots: [workspace] })
    expect(imageRequests[0]?.authorization).toBe(`Bearer ${fixtureApiKey}`)

    const clearedView = updateImageGenerationSettings({ enabled: false, baseUrl: baseUrl(), defaultModel, clearApiKey: true })
    expect(clearedView).toMatchObject({ enabled: false, hasApiKey: false })
    expect(readStoredSettings().apiKeyEncrypted).toBeUndefined()
    expect(isImageGenerationConfigured()).toBe(false)
    await expect(generateImageForSession({ prompt: 'must remain disabled' }, { cwd: workspace, allowedRoots: [workspace] })).rejects.toThrow('请先在设置')
    expect(imageRequests).toHaveLength(1)
  })

  test('给定系统凭据加密不可用 When 保存新的 API Key Then 拒绝保存且不创建配置文件', () => {
    encryptionAvailable = false
    expect(() => configure()).toThrow('系统凭据加密不可用')
    expect(existsSync(settingsFile)).toBe(false)
  })

  test('给定隔离模型目录 When 查询可用模型 Then 返回去重模型且不访问真实服务', async () => {
    const models = await discoverImageGenerationModels({ baseUrl: baseUrl(), apiKey: fixtureApiKey })
    expect(models).toEqual([
      { id: 'fixture-image-model', imageHint: true },
      { id: 'fixture-text-model', imageHint: false },
    ])
    expect(modelAuthorizations).toEqual([`Bearer ${fixtureApiKey}`])
  })

  test('给定已启用默认模型 When 重复生成同名图片 Then 使用默认模型并验证图片写入唯一文件', async () => {
    configure()
    const context = { cwd: workspace, allowedRoots: [workspace] }
    const first = await generateImageForSession({ prompt: 'fixture first image', filename: 'same-name.png' }, context)
    const second = await generateImageForSession({ prompt: 'fixture second image', filename: 'same-name.png' }, context)

    expect(first.path).not.toBe(second.path)
    expect(first).toMatchObject({ mimeType: 'image/png', width: 2, height: 3, model: defaultModel, revisedPrompt: '隔离 fixture 图片' })
    expect(second.model).toBe(defaultModel)
    expect(imageRequests).toHaveLength(2)
    expect(imageRequests.every((item) => item.body.model === defaultModel)).toBe(true)
    expect(imageRequests.every((item) => item.authorization === `Bearer ${fixtureApiKey}`)).toBe(true)
    expect(readdirSync(join(workspace, 'outputs', 'images'))).toHaveLength(2)
    for (const result of [first, second]) {
      expect(existsSync(result.path)).toBe(true)
      expect(readFileSync(result.path).equals(pngFixture)).toBe(true)
      await expect(sharp(result.path).metadata()).resolves.toMatchObject({ format: 'png', width: 2, height: 3 })
    }
  })

  test('给定接口拒绝请求尺寸并列出可用尺寸 When 会话生成 Then 自动改用最接近的尺寸重试一次并说明', async () => {
    configure()
    imageRequests = []
    const result = await generateImageForSession({ prompt: 'fixture reject size', size: '1920x1080' }, { cwd: workspace, allowedRoots: [workspace] })
    expect(imageRequests.map((item) => item.body.size)).toEqual(['1920x1080', '1536x1024'])
    expect(result.requestedSize).toBe('1536x1024')
    expect(result.sizeAdjustment).toContain('已自动改用 1536x1024')
  })

  test('给定生图功能关闭 When 会话请求生成 Then 在发送网络请求前拒绝', async () => {
    configure(false)
    await expect(generateImageForSession({ prompt: 'disabled fixture' }, { cwd: workspace, allowedRoots: [workspace] })).rejects.toThrow('请先在设置')
    expect(imageRequests).toHaveLength(0)
  })

  test('给定未授权工作目录 When 会话请求生成 Then 在发送网络请求前拒绝', async () => {
    configure()
    const unauthorizedWorkspace = join(temporaryRoot, 'unauthorized-workspace')
    mkdirSync(unauthorizedWorkspace)
    await expect(generateImageForSession(
      { prompt: 'unauthorized fixture' },
      { cwd: unauthorizedWorkspace, allowedRoots: [workspace] },
    )).rejects.toThrow('不在当前会话授权范围内')
    expect(imageRequests).toHaveLength(0)
  })

  test('给定 outputs 是越界 junction When 会话请求生成 Then 在发送网络请求前拒绝并保护目标目录', async () => {
    configure()
    symlinkSync(outsideWorkspace, join(workspace, 'outputs'), 'junction')
    await expect(generateImageForSession(
      { prompt: 'junction escape fixture' },
      { cwd: workspace, allowedRoots: [workspace] },
    )).rejects.toThrow('链接越过当前工作目录')
    expect(imageRequests).toHaveLength(0)
    expect(readdirSync(outsideWorkspace)).toEqual([])
  })

  test('给定生成请求已发出 When 会话取消 Then 不返回成功且不落盘', async () => {
    configure()
    const route = armCancelRoute()
    const controller = new AbortController()
    const pending = generateImageForSession(
      { prompt: 'fixture cancellation', filename: 'cancelled.png' },
      { cwd: workspace, allowedRoots: [workspace] },
      controller.signal,
    )
    try {
      await route.started
      controller.abort(new Error('fixture cancellation'))
      await expect(pending).rejects.toThrow()
    } finally {
      route.releaseResponse()
      await route.handlerFinished
    }
    expect(imageRequests).toHaveLength(1)
    expect(readdirSync(join(workspace, 'outputs', 'images'))).toEqual([])
  })

  test('给定接口返回不可解码内容 When 会话请求生成 Then 抛错且不返回成功图片', async () => {
    configure()
    await expect(generateImageForSession(
      { prompt: 'fixture invalid image', filename: 'invalid.png' },
      { cwd: workspace, allowedRoots: [workspace] },
    )).rejects.toThrow('无法解码为有效图片')
    expect(imageRequests).toHaveLength(1)
    expect(readdirSync(join(workspace, 'outputs', 'images'))).toEqual([])
  })
})
