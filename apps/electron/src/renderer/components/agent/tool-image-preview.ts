/**
 * 工具调用中的图片识别：生成图片、查看图片（Read 图片文件 / 视觉助手）。
 *
 * 会话持久化会剥离工具结果里的 base64 图片，所以界面一律按文件路径加载缩略图。
 */

const IMAGE_PATH_RE = /\.(png|jpe?g|gif|webp|bmp)$/i

export type ToolImageKind = 'generated' | 'viewed'
export type GeneratedImageReview = 'image-attached' | 'vision-relay' | 'unavailable'

export interface ToolImagePreview {
  path: string
  kind: ToolImageKind
}

/** GenerateImage 工具回传给模型的 JSON 文本中，界面需要的字段。 */
export interface ParsedGeneratedImageResult {
  path: string
  width?: number
  height?: number
  model?: string
  revisedPrompt?: string
  attempt?: number
  retriesLeft?: number
  review?: GeneratedImageReview
  visualReview?: unknown
  requestedSize?: string
  sizeAdjustment?: string
  referenceImages?: string[]
}

export function isImagePath(path: string): boolean {
  return IMAGE_PATH_RE.test(path.trim())
}

function stringField(input: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return undefined
}

function numberField(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** 本次工具调用要查看的图片路径（不依赖结果，运行中即可确定）。 */
export function getViewedImagePath(toolName: string, input: Record<string, unknown>): string | undefined {
  const path = toolName === 'Read'
    ? stringField(input, 'file_path', 'filePath', 'path')
    : toolName === 'VisionRelay' ? stringField(input, 'imagePath') : undefined
  return path && isImagePath(path) ? path : undefined
}

/** 是否属于图片类工具调用；用于图标与短语。 */
export function isImageToolCall(toolName: string, input: Record<string, unknown>): boolean {
  return toolName === 'GenerateImage' || getViewedImagePath(toolName, input) !== undefined
}

export function parseGeneratedImageResult(result: string | undefined): ParsedGeneratedImageResult | null {
  if (!result?.trim()) return null
  let parsed: unknown
  try { parsed = JSON.parse(result) } catch { return null }
  if (!parsed || typeof parsed !== 'object') return null
  const value = parsed as Record<string, unknown>
  if (typeof value.path !== 'string' || !isImagePath(value.path)) return null
  const review = value.review === 'image-attached' || value.review === 'vision-relay' || value.review === 'unavailable'
    ? value.review
    : undefined
  return {
    path: value.path,
    width: numberField(value.width),
    height: numberField(value.height),
    model: typeof value.model === 'string' ? value.model : undefined,
    revisedPrompt: typeof value.revisedPrompt === 'string' ? value.revisedPrompt : undefined,
    attempt: numberField(value.attempt),
    retriesLeft: numberField(value.retriesLeft),
    review,
    visualReview: value.visualReview,
    requestedSize: typeof value.requestedSize === 'string' ? value.requestedSize : undefined,
    sizeAdjustment: typeof value.sizeAdjustment === 'string' ? value.sizeAdjustment : undefined,
    referenceImages: Array.isArray(value.referenceImages) ? value.referenceImages.filter((item): item is string => typeof item === 'string') : undefined,
  }
}

/** 已完成的工具调用中可展示的图片；失败或无图片时返回 null。 */
export function getToolImagePreview(
  toolName: string,
  input: Record<string, unknown>,
  result: string | undefined,
  isError: boolean,
): ToolImagePreview | null {
  if (isError || result === undefined) return null
  if (toolName === 'GenerateImage') {
    const parsed = parseGeneratedImageResult(result)
    return parsed ? { path: parsed.path, kind: 'generated' } : null
  }
  const viewed = getViewedImagePath(toolName, input)
  return viewed ? { path: viewed, kind: 'viewed' } : null
}

/** 生成图片的主行摘要：尺寸、重生序号与是否未自检。 */
export function getGeneratedImageSummary(result: string | undefined): string | null {
  const parsed = parseGeneratedImageResult(result)
  if (!parsed) return null
  const parts: string[] = []
  if (parsed.width && parsed.height) parts.push(`${parsed.width}×${parsed.height}`)
  if (parsed.attempt && parsed.attempt > 1) parts.push(`第 ${parsed.attempt} 张`)
  if (parsed.review === 'unavailable') parts.push('未自检')
  return parts.length > 0 ? parts.join(' · ') : '已生成'
}

export const GENERATED_IMAGE_REVIEW_LABELS: Record<GeneratedImageReview, string> = {
  'image-attached': '已交给模型看图自检',
  'vision-relay': '已由视觉助手检查',
  unavailable: '当前模型无法看图，未自检',
}
