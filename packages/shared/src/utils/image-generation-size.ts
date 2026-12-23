/**
 * 生图模型的尺寸能力识别与尺寸校正。
 *
 * OpenAI 兼容的 /images/generations 没有「查询支持尺寸」的接口，只能按模型族识别；
 * 未知模型由主进程记录接口实际接受/拒绝过的尺寸来补充。
 * 依据：OpenAI Images API 文档（gpt-image-2 任意宽x高；dall-e 固定档位），2026-10 核验。
 */

export interface ImageSizeRules {
  /** 宽高都必须是该值的倍数 */
  multipleOf: number
  /** 最长边上限 */
  maxEdge: number
  /** 长边 / 短边 上限 */
  maxRatio: number
  minPixels: number
  maxPixels: number
}

export interface ImageSizeProfile {
  /** 识别出的模型族，用于展示 */
  family: string
  /** flexible：任意宽x高（受规则约束）；fixed：只能用固定档位；unknown：未识别 */
  mode: 'flexible' | 'fixed' | 'unknown'
  /** fixed 时为全部可选档位；flexible 时为常用推荐档位 */
  sizes: string[]
  rules?: ImageSizeRules
  supportsAuto: boolean
  /** 最大可用尺寸 */
  maxSize?: string
  note?: string
}

export interface NormalizedImageSize {
  size: string
  /** 尺寸被校正时说明原因 */
  adjustment?: string
}

const GPT_IMAGE_FLEXIBLE: ImageSizeProfile = {
  family: 'GPT Image 2 系列',
  mode: 'flexible',
  sizes: ['1024x1024', '1536x1024', '1024x1536', '2048x2048', '2048x1152', '1152x2048', '2560x1440', '3840x2160', '2160x3840'],
  rules: { multipleOf: 16, maxEdge: 3840, maxRatio: 3, minPixels: 655_360, maxPixels: 8_294_400 },
  supportsAuto: true,
  maxSize: '3840x2160',
  note: '高于 2560x1440 属于实验性高分辨率，细节或文字偶有瑕疵',
}

const PROFILES: Array<{ pattern: RegExp; profile: ImageSizeProfile }> = [
  // gpt-image-2 及之后的版本（含中转商的 2.5 / vip 等变体）支持任意尺寸
  { pattern: /gpt-image-(?:[2-9]|\d{2,})/i, profile: GPT_IMAGE_FLEXIBLE },
  {
    pattern: /gpt-image-1/i,
    profile: { family: 'GPT Image 1 系列', mode: 'fixed', sizes: ['1024x1024', '1536x1024', '1024x1536'], supportsAuto: true, maxSize: '1536x1024' },
  },
  {
    pattern: /dall-?e-?3/i,
    profile: { family: 'DALL·E 3', mode: 'fixed', sizes: ['1024x1024', '1792x1024', '1024x1792'], supportsAuto: false, maxSize: '1792x1024' },
  },
  {
    pattern: /dall-?e-?2/i,
    profile: { family: 'DALL·E 2', mode: 'fixed', sizes: ['256x256', '512x512', '1024x1024'], supportsAuto: false, maxSize: '1024x1024' },
  },
]

const UNKNOWN_PROFILE: ImageSizeProfile = { family: '未识别的模型', mode: 'unknown', sizes: [], supportsAuto: false }

export function resolveImageSizeProfile(modelId: string): ImageSizeProfile {
  const id = modelId.trim()
  return PROFILES.find((entry) => entry.pattern.test(id))?.profile ?? UNKNOWN_PROFILE
}

export function parseImageSize(value: string): { width: number; height: number } | null {
  const match = value.trim().match(/^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i)
  if (!match) return null
  const width = Number(match[1])
  const height = Number(match[2])
  return width > 0 && height > 0 ? { width, height } : null
}

function formatSize(width: number, height: number): string {
  return `${width}x${height}`
}

function fitFlexibleSize(width: number, height: number, rules: ImageSizeRules): { width: number; height: number } {
  let w = width
  let h = height
  // 比例超限：拉长短边
  if (Math.max(w, h) / Math.min(w, h) > rules.maxRatio) {
    if (w > h) h = w / rules.maxRatio
    else w = h / rules.maxRatio
  }
  const shrink = Math.min(1, rules.maxEdge / Math.max(w, h), Math.sqrt(rules.maxPixels / (w * h)))
  const grow = Math.max(1, Math.sqrt(rules.minPixels / (w * h)))
  const scale = shrink < 1 ? shrink : grow
  w *= scale
  h *= scale
  const step = rules.multipleOf
  // 缩小时向下取整避免越界，放大时向上取整避免低于下限
  const round = scale < 1 ? Math.floor : scale > 1 ? Math.ceil : Math.round
  w = Math.max(step, round(w / step) * step)
  h = Math.max(step, round(h / step) * step)
  return { width: w, height: h }
}

function nearestBySizeAndRatio(width: number, height: number, sizes: string[]): string {
  const target = Math.log(width / height)
  const area = width * height
  let best = sizes[0]!
  let bestScore = Number.POSITIVE_INFINITY
  for (const size of sizes) {
    const parsed = parseImageSize(size)
    if (!parsed) continue
    // 先比画幅，再比面积
    const score = Math.abs(Math.log(parsed.width / parsed.height) - target) * 10 + Math.abs(Math.log((parsed.width * parsed.height) / area))
    if (score < bestScore) {
      bestScore = score
      best = size
    }
  }
  return best
}

/**
 * 按模型能力校正请求尺寸。未知模型原样透传；无法解析的尺寸返回 error。
 */
export function normalizeImageSize(value: string, profile: ImageSizeProfile): NormalizedImageSize | { error: string } {
  const raw = value.trim()
  if (/^auto$/i.test(raw)) {
    if (profile.supportsAuto || profile.mode === 'unknown') return { size: 'auto' }
    return { size: profile.sizes[0]!, adjustment: `${profile.family} 不支持 auto，已改用 ${profile.sizes[0]}` }
  }
  const parsed = parseImageSize(raw)
  if (!parsed) return { error: `尺寸格式无效：${raw}，请使用 宽x高，例如 2048x1152` }
  const requested = formatSize(parsed.width, parsed.height)
  if (profile.mode === 'unknown') return { size: requested }
  if (profile.mode === 'fixed') {
    if (profile.sizes.includes(requested)) return { size: requested }
    const nearest = nearestBySizeAndRatio(parsed.width, parsed.height, profile.sizes)
    return { size: nearest, adjustment: `${profile.family} 只支持 ${profile.sizes.join(' / ')}，${requested} 已改为最接近的 ${nearest}` }
  }
  const fitted = fitFlexibleSize(parsed.width, parsed.height, profile.rules!)
  const size = formatSize(fitted.width, fitted.height)
  return size === requested ? { size } : { size, adjustment: `${requested} 超出模型规则，已校正为 ${size}` }
}

/** 给 Agent 与设置页展示的尺寸能力说明。 */
export function describeImageSizeProfile(profile: ImageSizeProfile): string {
  if (profile.mode === 'flexible' && profile.rules) {
    const rules = profile.rules
    return `${profile.family}：支持任意 宽x高，两边为 ${rules.multipleOf} 的倍数，长宽比不超过 ${rules.maxRatio}:1，最长边不超过 ${rules.maxEdge}，最大 ${profile.maxSize}（4K）。常用：${profile.sizes.join('、')}${profile.supportsAuto ? '，也可填 auto' : ''}。${profile.note ? `${profile.note}。` : ''}`
  }
  if (profile.mode === 'fixed') {
    return `${profile.family}：只支持 ${profile.sizes.join('、')}${profile.supportsAuto ? '、auto' : ''}。`
  }
  return '未识别该模型的尺寸能力：可尝试填写 宽x高；接口拒绝后会记住结果并在下次提示。'
}

/** 解析 16:9 / 16x9 / 1.78 形式的比例；非法返回 null。 */
export function parseAspectRatio(value: string): { width: number; height: number } | null {
  const raw = value.trim()
  const pair = raw.match(/^(\d+(?:\.\d+)?)\s*[:：x×/]\s*(\d+(?:\.\d+)?)$/i)
  if (pair) {
    const width = Number(pair[1])
    const height = Number(pair[2])
    return width > 0 && height > 0 ? { width, height } : null
  }
  const decimal = Number(raw)
  return Number.isFinite(decimal) && decimal > 0 ? { width: decimal, height: 1 } : null
}

/**
 * 按比例给出该模型能用的最高画质尺寸：
 * - 任意尺寸模型：在像素、最长边、比例与 16 倍数约束内取最大；
 * - 固定档位模型：取画幅最接近的档位，画幅相同时取面积最大；
 * - 未识别模型：无法推算，返回 undefined。
 */
export function maxImageSizeForAspectRatio(ratio: string, profile: ImageSizeProfile): NormalizedImageSize | { error: string } | undefined {
  const parsed = parseAspectRatio(ratio)
  if (!parsed) return { error: `比例格式无效：${ratio}，请使用 16:9 这样的写法` }
  if (profile.mode === 'unknown') return undefined
  if (profile.mode === 'fixed') {
    const target = Math.log(parsed.width / parsed.height)
    let best = profile.sizes[0]!
    let bestScore = Number.POSITIVE_INFINITY
    for (const size of profile.sizes) {
      const s = parseImageSize(size)
      if (!s) continue
      // 画幅差优先，其次面积越大越好
      const score = Math.abs(Math.log(s.width / s.height) - target) * 1e12 - s.width * s.height
      if (score < bestScore) { bestScore = score; best = size }
    }
    return { size: best }
  }
  const rules = profile.rules!
  // 从远超上限的同比例尺寸开始，交给约束收缩到最大合法尺寸
  const scale = (rules.maxEdge * 4) / Math.max(parsed.width, parsed.height)
  const fitted = fitFlexibleSize(parsed.width * scale, parsed.height * scale, rules)
  const size = formatSize(fitted.width, fitted.height)
  const actualRatio = fitted.width / fitted.height
  const requestedRatio = parsed.width / parsed.height
  return Math.abs(actualRatio - requestedRatio) / requestedRatio > 0.02
    ? { size, adjustment: `比例 ${ratio} 超出模型范围，已按最接近的 ${size} 生成` }
    : { size }
}

/** 官方标注的稳定档上限：高于它属于实验性高分辨率，更容易被中转站拒绝或出瑕疵。 */
const STABLE_MAX_PIXELS = 3_686_400
const STABLE_MAX_EDGE = 2560

/**
 * 请求被拒后挑一个降档尺寸，只用于自动重试一次。
 * 优先用报错里列出的可用尺寸（取画幅最接近的）；没有时，超过稳定档的任意尺寸模型同比例降到稳定档；
 * 已经是稳定档或无从推断时返回 undefined，不盲目换尺寸。
 */
export function pickFallbackSize(
  requested: string,
  errorMessage: string,
  profile: ImageSizeProfile,
  rejected: readonly string[] = [],
): string | undefined {
  const parsed = parseImageSize(requested)
  if (!parsed) return undefined
  const exclude = new Set([formatSize(parsed.width, parsed.height), ...rejected])
  const listed = [...new Set([...errorMessage.matchAll(/\b(\d{3,5})\s*[x×]\s*(\d{3,5})\b/gi)].map((m) => `${m[1]}x${m[2]}`))]
    .filter((size) => !exclude.has(size))
  if (listed.length > 0) return nearestBySizeAndRatio(parsed.width, parsed.height, listed)
  if (profile.mode === 'fixed') {
    const options = profile.sizes.filter((size) => !exclude.has(size))
    return options.length > 0 ? nearestBySizeAndRatio(parsed.width, parsed.height, options) : undefined
  }
  if (profile.mode === 'flexible' && profile.rules && parsed.width * parsed.height > STABLE_MAX_PIXELS) {
    const fitted = fitFlexibleSize(parsed.width, parsed.height, { ...profile.rules, maxEdge: STABLE_MAX_EDGE, maxPixels: STABLE_MAX_PIXELS })
    const size = formatSize(fitted.width, fitted.height)
    return exclude.has(size) ? undefined : size
  }
  return undefined
}
