/**
 * 生图闭环：把刚生成的图片交回文本模型自检，并限制自动重生次数。
 *
 * - 当前模型能看图：工具结果直接附带压缩后的图片；
 * - 不能看图但用户配置了视觉助手：由调用方转交视觉模型，结果以文本回传；
 * - 两者都不可用：如实告知模型无法自检，不让它假装看过。
 */

import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import sharp from 'sharp'

/** 同一张图最多自动重生的次数（不含首张）。 */
export const MAX_GENERATED_IMAGE_RETRIES = 2
/** 回传给模型的预览图最长边；够看清构图与文字，同时控制上下文占用。 */
const REVIEW_PREVIEW_MAX_EDGE = 1024

export type GeneratedImageReviewMode = 'image-attached' | 'vision-relay' | 'unavailable'

export interface GeneratedImageAttempt {
  /** 这张图在重生链中的序号，首张为 1。 */
  attempt: number
  /** 还允许自动重生的次数。 */
  retriesLeft: number
}

/** 每个会话里「生成路径 → 重生序号」；只保存在内存，应用重启后按保守值处理。 */
const attemptsBySession = new Map<string, Map<string, number>>()

function normalizePath(path: string): string {
  const absolute = resolve(path)
  try { return realpathSync(absolute) } catch { return absolute }
}

/**
 * 计算本次生成的重生序号；超过上限时抛错，让模型停下来向用户说明。
 * `retryOf` 不在本会话记录中（如应用重启后）时按第 2 张处理，避免绕过上限。
 */
export function reserveGeneratedImageAttempt(sessionId: string, retryOf: string | undefined): GeneratedImageAttempt {
  let attempt = 1
  if (retryOf?.trim()) {
    const previous = attemptsBySession.get(sessionId)?.get(normalizePath(retryOf.trim()))
    attempt = (previous ?? 1) + 1
  }
  if (attempt > MAX_GENERATED_IMAGE_RETRIES + 1) {
    throw new Error(`这张图已自动重生 ${MAX_GENERATED_IMAGE_RETRIES} 次，按约定停止重试。请向用户展示已有结果并说明仍存在的问题，由用户决定是否继续。`)
  }
  return { attempt, retriesLeft: MAX_GENERATED_IMAGE_RETRIES + 1 - attempt }
}

/** 生成成功后登记路径，供下一次 `retryOf` 追溯。 */
export function recordGeneratedImageAttempt(sessionId: string, path: string, attempt: number): void {
  let attempts = attemptsBySession.get(sessionId)
  if (!attempts) {
    attempts = new Map()
    attemptsBySession.set(sessionId, attempts)
  }
  attempts.set(normalizePath(path), attempt)
}

/** 仅供测试重置内存状态。 */
export function resetGeneratedImageAttemptsForTest(): void {
  attemptsBySession.clear()
}

export function resolveGeneratedImageReviewMode(input: {
  modelSupportsImages: boolean | undefined
  visionRelayAvailable: boolean
}): GeneratedImageReviewMode {
  // 模型能力未知时也附图：Pi 会按模型声明的能力剥离不支持的图片块。
  if (input.modelSupportsImages !== false) return 'image-attached'
  return input.visionRelayAvailable ? 'vision-relay' : 'unavailable'
}

/** 生成回传给模型的预览图；透明图保留 PNG，其余转 JPEG 以减少上下文占用。 */
export async function buildGeneratedImageReviewPreview(bytes: Buffer): Promise<{ data: string; mimeType: string }> {
  const hasAlpha = (await sharp(bytes, { limitInputPixels: 64_000_000 }).metadata()).hasAlpha === true
  const pipeline = sharp(bytes, { limitInputPixels: 64_000_000 })
    .rotate()
    .resize(REVIEW_PREVIEW_MAX_EDGE, REVIEW_PREVIEW_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
  const output = hasAlpha
    ? await pipeline.png({ compressionLevel: 9 }).toBuffer()
    : await pipeline.jpeg({ quality: 85 }).toBuffer()
  return { data: output.toString('base64'), mimeType: hasAlpha ? 'image/png' : 'image/jpeg' }
}

/** 视觉助手的核对问题；只携带生图要求本身，不夹带对话上下文。 */
export function buildVisionReviewInstruction(prompt: string): string {
  const head = '核对这张生成图是否符合下面的生图要求。逐项说明主体、构图、画面文字（是否错字、乱码）、风格配色、明显瑕疵（多余肢体、畸形、水印），最后给出是否可用的结论。生图要求：'
  const budget = 1_000 - head.length
  return head + (prompt.length > budget ? `${prompt.slice(0, budget - 1)}…` : prompt)
}

/** 根据自检方式告诉模型下一步该怎么做。 */
export function buildGeneratedImageNextStep(mode: GeneratedImageReviewMode, retriesLeft: number): string {
  const retryHint = retriesLeft > 0
    ? `不合格时修正 prompt 并带上 retryOf（本图路径）重生，还可自动重生 ${retriesLeft} 次。`
    : '自动重生次数已用完；仍不合格时向用户说明问题，由用户决定是否继续。'
  if (mode === 'image-attached') return `图片已附在结果中。先对照生图要求检查主体、构图、文字和瑕疵；合格后继续原任务。${retryHint}`
  if (mode === 'vision-relay') return `当前模型不能直接看图，已由视觉助手检查，见 visualReview。合格后继续原任务。${retryHint}`
  return '当前模型不能看图，也没有可用的视觉助手，无法检查画面。不要声称已检查过图片；继续任务时告诉用户这张图未经自检，建议其查看。'
}
