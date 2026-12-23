import type { GenerateImageInput, ImageGenerationModel } from '@proma/shared'

const MAX_IMAGE_BYTES = 30 * 1024 * 1024
const MAX_RESPONSE_BYTES = 45 * 1024 * 1024

export function normalizeImageGenerationBaseUrl(value: string): string {
  const url = new URL(value.trim())
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('请输入不含账号、查询参数或片段的 HTTP(S) API URL')
  url.pathname = url.pathname.replace(/\/(?:images\/(?:generations|edits)|models)\/?$/, '').replace(/\/+$/, '') || '/v1'
  return url.toString().replace(/\/$/, '')
}

async function boundedBody(response: Response, limit: number): Promise<Buffer> {
  if (Number(response.headers.get('content-length')) > limit) throw new Error('接口返回内容超过大小限制')
  const reader = response.body?.getReader()
  if (!reader) throw new Error('接口没有返回内容')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const item = await reader.read()
      if (item.done) break
      size += item.value.length
      if (size > limit) throw new Error('接口返回内容超过大小限制')
      chunks.push(item.value)
    }
  } finally { await reader.cancel().catch(() => undefined) }
  return Buffer.concat(chunks)
}

function redact(value: string, apiKey: string): string {
  return (apiKey ? value.split(apiKey).join('[已隐藏]') : value).replace(/Bearer\s+\S+/gi, 'Bearer [已隐藏]').slice(0, 250)
}

async function readJson(response: Response, apiKey: string, imageRoute?: string): Promise<Record<string, unknown>> {
  const body = await boundedBody(response, MAX_RESPONSE_BYTES)
  let json: unknown
  try { json = JSON.parse(body.toString('utf8')) } catch { throw new Error(`生图接口返回了非 JSON 内容（HTTP ${response.status}），请检查 API URL`) }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('生图接口返回格式无效')
  const result = json as Record<string, unknown>
  if (!response.ok || result.error) {
    const error = result.error
    const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : typeof error === 'string' ? error : `HTTP ${response.status}`
    if (imageRoute && /^Images API is not supported for this platform[.!]?$/i.test(message.trim())) {
      throw new Error(`供应商拒绝了 POST …${imageRoute}（HTTP ${response.status}）：${redact(message, apiKey)}。${imageRoute === '/images/edits' ? '当前参考图编辑请求未被接受，请核对供应商支持的编辑接口与请求格式。' : '请在生图设置获取模型列表，核对默认模型 ID 与供应商的文生图接口。'}`)
    }
    throw new Error(`生图接口请求失败：${redact(message, apiKey)}`)
  }
  return result
}

export async function fetchImageGenerationModels(baseUrl: string, apiKey: string, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<ImageGenerationModel[]> {
  if (!apiKey.trim()) throw new Error('请先输入 API Key')
  const response = await fetcher(`${normalizeImageGenerationBaseUrl(baseUrl)}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(30000), ...(signal ? [signal] : [])]) })
  const result = await readJson(response, apiKey)
  if (!Array.isArray(result.data)) throw new Error('模型列表格式不兼容；请检查 URL，或手动填写生图模型 ID')
  const ids = new Set(result.data.flatMap((item: unknown) => item && typeof item === 'object' && 'id' in item && typeof item.id === 'string' && item.id.trim() ? [item.id.trim()] : []))
  return [...ids].map(id => ({ id, imageHint: /image|dall|flux|imagen|seedream|recraft|sdxl|stable.diffusion|hunyuan|kolors/i.test(id) }))
    .sort((a,b) => Number(b.imageHint) - Number(a.imageHint) || a.id.localeCompare(b.id))
}

export interface ImageGenerationApiResult { bytes: Buffer; revisedPrompt?: string }

/** 瞬时故障的重试策略：中转站偶发的限流与网关错误重试即可恢复；鉴权、额度、参数错误不重试。 */
export const imageRequestRetryPolicy = { maxAttempts: 3, baseDelayMs: 1500, maxDelayMs: 8000 }
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504])

function retryDelayMs(attempt: number, retryAfter: string | null): number {
  const seconds = retryAfter === null ? Number.NaN : Number(retryAfter)
  const requested = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : imageRequestRetryPolicy.baseDelayMs * 2 ** (attempt - 1)
  return Math.min(imageRequestRetryPolicy.maxDelayMs, requested)
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    const onAbort = (): void => { clearTimeout(timer); reject(signal.reason) }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function isTransientNetworkError(error: unknown): boolean {
  if (!(error instanceof Error) || error.name === 'AbortError' || error.name === 'TimeoutError') return false
  return /fetch failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|socket|network/i.test(`${error.message} ${String(error.cause ?? '')}`)
}

/** 带重试地发送请求；返回最后一次响应（可能仍是失败状态，由调用方解析错误信息）。 */
async function fetchWithRetry(send: () => Promise<Response>, signal: AbortSignal): Promise<Response> {
  for (let attempt = 1; ; attempt += 1) {
    const last = attempt >= imageRequestRetryPolicy.maxAttempts
    let response: Response
    try { response = await send() }
    catch (error) {
      if (last || !isTransientNetworkError(error)) throw error
      await sleep(retryDelayMs(attempt, null), signal)
      continue
    }
    if (last || !RETRYABLE_STATUS.has(response.status)) return response
    const retryAfter = response.headers.get('retry-after')
    await response.arrayBuffer().catch(() => undefined)
    await sleep(retryDelayMs(attempt, retryAfter), signal)
  }
}

/** 4K 级大图生成更慢：长边超过 2560 时放宽超时。 */
function requestTimeoutMs(size: string | undefined): number {
  const match = size?.match(/(\d{3,5})\s*x\s*(\d{3,5})/i)
  return match && Math.max(Number(match[1]), Number(match[2])) > 2560 ? 480_000 : 240_000
}

/** 参考图：由主进程校验路径与格式后读入，模型只能给出已授权的本地路径。 */
export interface ImageReference { bytes: Buffer; mimeType: string; filename: string }

function optionalImageFields(input: GenerateImageInput): Record<string, string> {
  return {
    ...(input.size?.trim() && { size: input.size.trim() }),
    ...(input.quality?.trim() && { quality: input.quality.trim() }),
    ...(input.transparentBackground && { background: 'transparent', output_format: 'png' }),
  }
}

/** 有参考图时走 /images/edits（multipart），单张用 image、多张用 image[]。 */
function buildEditsBody(model: string, input: GenerateImageInput, references: ImageReference[]): FormData {
  const form = new FormData()
  form.append('model', model)
  form.append('prompt', input.prompt.trim())
  form.append('n', '1')
  for (const [key, value] of Object.entries(optionalImageFields(input))) form.append(key, value)
  const field = references.length > 1 ? 'image[]' : 'image'
  for (const reference of references) {
    form.append(field, new Blob([new Uint8Array(reference.bytes)], { type: reference.mimeType }), reference.filename)
  }
  return form
}

/** JSON 内嵌原始图片字节，保持参考图顺序及所有生成参数。 */
function buildImageJsonBody(model: string, input: GenerateImageInput, references: ImageReference[]): string {
  return JSON.stringify({
    model, prompt: input.prompt.trim(), n: 1, ...optionalImageFields(input),
    ...(references.length > 0 && {
      images: references.map(reference => ({ image_url: `data:${reference.mimeType};base64,${reference.bytes.toString('base64')}` })),
    }),
  })
}

/** API Key 只用于用户配置的 API origin；下载返回图片时绝不附带凭据。 */
export async function requestGeneratedImage(baseUrl: string, apiKey: string, model: string, input: GenerateImageInput, fetcher: typeof fetch = fetch, signal?: AbortSignal, references: ImageReference[] = []): Promise<ImageGenerationApiResult> {
  if (!input.prompt?.trim() || input.prompt.length > 32000) throw new Error('生图描述不能为空，且不能超过 32000 个字符')
  if (!model.trim() || !apiKey.trim()) throw new Error('请先配置默认生图模型和 API Key')
  const requestSignal = AbortSignal.any([AbortSignal.timeout(requestTimeoutMs(input.size)), ...(signal ? [signal] : [])])
  const imageRoute = references.length > 0 ? '/images/edits' : '/images/generations'
  const endpoint = `${normalizeImageGenerationBaseUrl(baseUrl)}${imageRoute}`
  // 该网关已实测 JSON 编辑能读取参考图，multipart 返回平台不支持错误。
  const preferJsonEdits = references.length > 0 && new URL(endpoint).hostname === 'api.zayuapi.com'
  // multipart 由 fetch 自动带 boundary，不能手写 Content-Type
  const response = await fetchWithRetry(() => fetcher(endpoint, references.length > 0 && !preferJsonEdits
    ? { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, redirect: 'error', signal: requestSignal, body: buildEditsBody(model, input, references) }
    : {
      method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, redirect: 'error', signal: requestSignal,
      body: buildImageJsonBody(model, input, references),
    }), requestSignal)
  let result: Record<string, unknown>
  try {
    result = await readJson(response, apiKey, imageRoute)
  } catch (error) {
    // 部分网关拒绝 multipart，但支持同一编辑接口的 JSON 图片引用。
    // 仅在明确拒绝该格式时补发，保留全部参考图；鉴权、额度和其他错误沿用原处理。
    if (preferJsonEdits || !references.length || response.status !== 404 || !(error instanceof Error)
      || !error.message.includes('Images API is not supported for this platform')) throw error
    const compatible = await fetchWithRetry(() => fetcher(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      redirect: 'error', signal: requestSignal,
      body: buildImageJsonBody(model, input, references),
    }), requestSignal)
    result = await readJson(compatible, apiKey, imageRoute)
  }
  const image: unknown = Array.isArray(result.data) ? result.data[0] : undefined
  if (!image || typeof image !== 'object') throw new Error('接口没有返回图片；请确认默认模型支持 Images API')
  const item = image as Record<string, unknown>
  let bytes: Buffer
  if (typeof item.b64_json === 'string' && item.b64_json) {
    if (item.b64_json.length > MAX_IMAGE_BYTES * 4 / 3 + 4 || !/^[A-Za-z0-9+/=\r\n]+$/.test(item.b64_json)) throw new Error('生图接口返回的图片数据无效或过大')
    bytes = Buffer.from(item.b64_json, 'base64')
  } else if (typeof item.url === 'string') {
    const url = new URL(item.url)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('生图接口返回了不支持的图片 URL')
    const downloaded = await fetcher(url, { signal: requestSignal, redirect: 'error' })
    if (!downloaded.ok) throw new Error(`生成成功，但图片下载失败（HTTP ${downloaded.status}）`)
    bytes = await boundedBody(downloaded, MAX_IMAGE_BYTES)
  } else throw new Error('接口没有返回 base64 图片或可下载的图片 URL')
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new Error('生图接口返回空图片或图片超过 30 MB')
  return { bytes, ...(typeof item.revised_prompt === 'string' && { revisedPrompt: item.revised_prompt }) }
}
