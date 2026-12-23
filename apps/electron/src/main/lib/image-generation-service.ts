import { safeStorage } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { open, readFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import sharp from 'sharp'
import type { GeneratedImageResult, GenerateImageInput, ImageGenerationModelsInput, ImageGenerationSettingsUpdate, ImageGenerationSettingsView } from '@proma/shared'
import { applyImageGenerationSettingsUpdate, getDefaultImageProvider, migrateImageGenerationSettings, toImageGenerationSettingsView, type StoredImageGenerationSettings } from './image-generation-settings-model'
import { maxImageSizeForAspectRatio, normalizeImageSize, pickFallbackSize, resolveImageSizeProfile } from '@proma/shared'
import { getModelSizeMemory, recordImageSizeAccepted, recordImageSizeRejectedIfRelevant } from './image-generation-size-memory'
import { getConfigDir } from './config-paths'
import { readJsonFileSafe, writeJsonFileAtomic } from './safe-file'
import { createManagedProxyFetch } from './proxy-fetch'
import { getEffectiveProxyUrl } from './proxy-settings-service'
import { fetchImageGenerationModels, normalizeImageGenerationBaseUrl, requestGeneratedImage, type ImageReference } from './image-generation-api'

function settingsPath(): string { return join(getConfigDir(), 'image-generation.json') }
function readSettings(): StoredImageGenerationSettings {
  return migrateImageGenerationSettings(readJsonFileSafe<unknown>(settingsPath()))
}

export function getImageGenerationSettings(): ImageGenerationSettingsView {
  return toImageGenerationSettingsView(readSettings())
}

function decodeKey(encrypted: string | undefined): string {
  if (!encrypted) return ''
  if (!safeStorage.isEncryptionAvailable()) throw new Error('系统凭据加密当前不可用，无法读取生图 API Key')
  try { return safeStorage.decryptString(Buffer.from(encrypted,'base64')) }
  catch { throw new Error('生图 API Key 无法解密，请在生图设置中重新输入') }
}

export function updateImageGenerationSettings(input: ImageGenerationSettingsUpdate): ImageGenerationSettingsView {
  const next = applyImageGenerationSettingsUpdate(readSettings(), input, {
    normalizeBaseUrl: normalizeImageGenerationBaseUrl,
    encrypt: (key) => {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('系统凭据加密不可用，生图 Key 尚未保存')
      return safeStorage.encryptString(key).toString('base64')
    },
    resolveDefaultSize,
    newId: () => randomUUID(),
    now: () => Date.now(),
  })
  mkdirSync(getConfigDir(),{recursive:true})
  writeJsonFileAtomic(settingsPath(), next)
  return getImageGenerationSettings()
}

/** 默认尺寸保存前按模型能力校正；空值表示交给接口默认。 */
function resolveDefaultSize(value: string, model: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  const normalized = normalizeImageSize(trimmed, resolveImageSizeProfile(model))
  if ('error' in normalized) throw new Error(normalized.error)
  return normalized.size
}

/** 未指定比例时的默认画幅 */
const DEFAULT_ASPECT_RATIO = '1:1'

/**
 * 本次请求的尺寸，默认追求最高画质：
 * Agent 指定 size > Agent 指定比例（取该比例最高画质）> 设置里的默认尺寸 > 1:1 最高画质；
 * 未识别的模型无法推算最高画质，只透传明确给出的尺寸。
 */
export function resolveRequestSize(
  requested: string | undefined,
  defaultSize: string,
  model: string,
  aspectRatio?: string,
): { size?: string; adjustment?: string } {
  const profile = resolveImageSizeProfile(model)
  const explicit = requested?.trim()
  const ratio = aspectRatio?.trim()
  if (!explicit && ratio) {
    const best = maxImageSizeForAspectRatio(ratio, profile)
    if (best && 'error' in best) throw new Error(best.error)
    if (best) return { size: best.size, ...(best.adjustment ? { adjustment: best.adjustment } : {}) }
  }
  const value = explicit || defaultSize.trim()
  if (!value) {
    const best = maxImageSizeForAspectRatio(DEFAULT_ASPECT_RATIO, profile)
    return best && !('error' in best) ? { size: best.size } : {}
  }
  const normalized = normalizeImageSize(value, profile)
  if ('error' in normalized) throw new Error(normalized.error)
  return { size: normalized.size, ...(normalized.adjustment ? { adjustment: normalized.adjustment } : {}) }
}

function rememberRejectedSize(model: string, size: string, message: string): boolean {
  try { return recordImageSizeRejectedIfRelevant(model, size, message) } catch { return false }
}

export function isImageGenerationConfigured(): boolean {
  const settings = getImageGenerationSettings()
  return settings.enabled && settings.hasApiKey && Boolean(settings.baseUrl && settings.defaultModel)
}

export async function discoverImageGenerationModels(input: ImageGenerationModelsInput) {
  if (!input || typeof input.baseUrl !== 'string') throw new Error('请输入 API URL')
  const stored = readSettings()
  const saved = input.providerId ? stored.providers.find((item) => item.id === input.providerId) : getDefaultImageProvider(stored)
  const key = input.apiKey?.trim() || decodeKey(saved?.apiKeyEncrypted)
  const managed = createManagedProxyFetch(await getEffectiveProxyUrl())
  try { return await fetchImageGenerationModels(input.baseUrl,key,managed.fetch) }
  finally { await managed.close() }
}

function isInside(path: string, root: string): boolean {
  const value = relative(root,path)
  return !value || !value.startsWith('..') && !isAbsolute(value)
}

function outputDirectory(cwd: string, allowedRoots: string[]): string {
  const root = realpathSync(resolve(cwd))
  if (!allowedRoots.some(allowed => isInside(root,realpathSync(resolve(allowed))))) throw new Error('生图输出目录不在当前会话授权范围内')
  const output = join(root,'outputs','images')
  let ancestor = output
  while (!existsSync(ancestor)) ancestor = dirname(ancestor)
  if (!isInside(realpathSync(ancestor),root)) throw new Error('生图输出目录链接越过当前工作目录')
  mkdirSync(output,{recursive:true})
  const actual = realpathSync(output)
  if (!isInside(actual,root)) throw new Error('生图输出目录链接越过当前工作目录')
  return actual
}

const MAX_REFERENCE_IMAGES = 8
const MAX_REFERENCE_BYTES = 25 * 1024 * 1024
const PASSTHROUGH_REFERENCE_FORMATS: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' }

/**
 * 读取并校验参考图：只接受当前会话授权目录内的真实图片文件；
 * PNG/JPEG/WebP 原样提交，其余可解码格式转为 PNG。
 */
export async function loadImageReferences(paths: string[] | undefined, cwd: string, allowedRoots: string[]): Promise<{ references: ImageReference[]; paths: string[] }> {
  const requested = [...new Set((paths ?? []).map(path => path.trim()).filter(Boolean))]
  if (requested.length === 0) return { references: [], paths: [] }
  if (requested.length > MAX_REFERENCE_IMAGES) throw new Error(`参考图最多 ${MAX_REFERENCE_IMAGES} 张`)
  const roots = allowedRoots.map(root => { try { return realpathSync(resolve(root)) } catch { return resolve(root) } })
  const references: ImageReference[] = []
  const resolvedPaths: string[] = []
  for (const path of requested) {
    const absolute = isAbsolute(path) ? path : resolve(cwd, path)
    let real: string
    try { real = realpathSync(absolute) } catch { throw new Error(`参考图不存在：${path}`) }
    if (!roots.some(root => isInside(real, root))) throw new Error(`参考图不在当前会话授权目录内：${path}。请先把素材保存到工作目录（如 outputs/references）再使用`)
    const stats = statSync(real)
    if (!stats.isFile() || stats.size === 0 || stats.size > MAX_REFERENCE_BYTES) throw new Error(`参考图必须是不超过 25 MB 的图片文件：${path}`)
    const bytes = await readFile(real)
    let format: string | undefined
    try { format = (await sharp(bytes, { limitInputPixels: 64_000_000 }).metadata()).format } catch { throw new Error(`参考图无法解码：${path}`) }
    const stem = basename(real).replace(/\.[^.]+$/, '') || 'reference'
    const mime = format ? PASSTHROUGH_REFERENCE_FORMATS[format] : undefined
    references.push(mime
      ? { bytes, mimeType: mime, filename: basename(real) }
      : { bytes: await sharp(bytes, { limitInputPixels: 64_000_000 }).png().toBuffer(), mimeType: 'image/png', filename: `${stem}.png` })
    resolvedPaths.push(real)
  }
  return { references, paths: resolvedPaths }
}

export async function generateImageForSession(input: GenerateImageInput, context: { cwd: string; allowedRoots: string[] }, signal?: AbortSignal): Promise<GeneratedImageResult> {
  const stored = readSettings()
  const provider = getDefaultImageProvider(stored)
  if (!stored.enabled || !provider?.baseUrl || !stored.defaultModel) throw new Error('请先在设置 → 生图模型中启用并选择默认模型')
  const settings = { baseUrl: provider.baseUrl, apiKeyEncrypted: provider.apiKeyEncrypted, defaultModel: stored.defaultModel, defaultSize: stored.defaultSize }
  // 在产生付费请求前检查本地输出权限；路径和 Key 不交给模型选择。
  const output = outputDirectory(context.cwd,context.allowedRoots)
  const managed = createManagedProxyFetch(await getEffectiveProxyUrl())
  try {
    const sizing = resolveRequestSize(input.size, settings.defaultSize, settings.defaultModel, input.aspectRatio)
    // 参考图在付费请求前校验，越界或损坏直接报错
    const loaded = await loadImageReferences(input.referenceImages, context.cwd, context.allowedRoots)
    const profile = resolveImageSizeProfile(settings.defaultModel)
    const send = (size: string | undefined) => requestGeneratedImage(settings.baseUrl, decodeKey(settings.apiKeyEncrypted), settings.defaultModel, { ...input, size }, managed.fetch, signal, loaded.references)
    let result
    let usedSize = sizing.size
    let sizeAdjustment = sizing.adjustment
    try { result = await send(usedSize) }
    catch (error) {
      // 尺寸被拒：记下来；能找到降档尺寸就自动重试一次，找不到再把建议交给 Agent
      if (!(usedSize && usedSize !== 'auto' && error instanceof Error && rememberRejectedSize(settings.defaultModel, usedSize, error.message))) throw error
      const fallback = pickFallbackSize(usedSize, error.message, profile, getModelSizeMemory(settings.defaultModel).rejected)
      if (!fallback) throw new Error(`${error.message}（尺寸 ${usedSize} 可能不被该模型支持，可换用其他尺寸或不传 size 重试）`)
      sizeAdjustment = `接口拒绝了 ${usedSize}，已自动改用 ${fallback}`
      usedSize = fallback
      result = await send(usedSize)
    }
    let metadata
    try { metadata = await sharp(result.bytes,{limitInputPixels:64_000_000}).metadata() }
    catch { throw new Error('生图接口返回的内容无法解码为有效图片') }
    const format = metadata.format
    const mime = format === 'png' ? 'image/png' : format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : undefined
    if (!mime || !metadata.width || !metadata.height) throw new Error('生图接口需要返回 PNG、JPEG 或 WebP 图片')
    signal?.throwIfAborted()
    const stem = basename(input.filename || 'generated-image').replace(/\.[^.]+$/,'').replace(/[^\p{L}\p{N}_-]/gu,'-').slice(0,64) || 'generated-image'
    const path = join(output,`${stem}-${randomUUID().slice(0,8)}.${format === 'jpeg' ? 'jpg' : format}`)
    const file = await open(path,'wx')
    try { await file.writeFile(result.bytes) } finally { await file.close() }
    if (usedSize && usedSize !== 'auto') {
      try { recordImageSizeAccepted(settings.defaultModel, usedSize) } catch { /* 记录失败不影响已生成的图片 */ }
    }
    return {
      path,mimeType:mime,width:metadata.width,height:metadata.height,model:settings.defaultModel,revisedPrompt:result.revisedPrompt,
      ...(usedSize ? { requestedSize: usedSize } : {}),
      ...(sizeAdjustment ? { sizeAdjustment } : {}),
      ...(loaded.paths.length > 0 ? { referenceImages: loaded.paths } : {}),
    }
  } finally { await managed.close() }
}
