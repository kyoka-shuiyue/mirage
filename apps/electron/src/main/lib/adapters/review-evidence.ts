import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { relative } from 'node:path'
import { isTestSource } from '../agent-verification-command'
import { validTabReviewMaterial, type TabReviewMaterial } from '../tab-review-material'
import { evidencePath } from './pi-artifact-check'
import { reviewedText } from './pi-creative-review'
import { asRecord, hasImageContent, type DeliveryCheck, type WorkResult } from './pi-delivery-check'
import { reviewFileIdentity, reviewFileStamp } from './review-file'
import { inspectTable, type ColumnDifference, type NetDifference } from './review-table'
import { combinedTableSample, type TableCopy } from './review-table-batch'
import { reviewFrame, type ReviewFrame } from './review-frame'

export type ReviewSubject = 'page' | 'scene' | 'motion' | 'picture' | 'writing' | 'data' | 'code'

interface Source {
  name: string
  displayName?: string
  version: number
  stamp: string
  /** 写入内容只留本机摘要。只准摘录本轮写入后完整、原样回读的副本。 */
  digest?: string
  sensitive: boolean
  table?: TableCopy
}

interface View {
  source: Source
  tab: string
  address: string
  generation?: number
}

interface Reading {
  source: Source
  subject: ReviewSubject
  content: string
}

interface Capture {
  source: Source
  subject: ReviewSubject
  /** 只保存本轮主模型本来就看过的、至多三个不同画面。 */
  frames: { content: unknown; action: string; observed: number; titleRange?: number }[]
  shareable: boolean
}

export interface ReviewSample {
  subject: ReviewSubject
  /** 仅用于本机判定来自同一作品，不得发给咨询模型。 */
  name: string
  displayName?: string
  version: number
  digest: string
  /** 本机匹配版本和观察次序，不能把同一动图的下一帧当作改稿。 */
  sourceDigest?: string
  /** 各份已核对表格的本机位置和观察序号。汇总时只对外提供 facts。 */
  tables?: {
    name: string
    displayName?: string
    version: number
    observation: number
    records: number
    columnLine?: number
    netLine?: number
  }[]
  firstFrame?: string
  /** 仅在本机比对视窗及截帧前的交互次序，不记录目标文字和网页内容。 */
  viewSequence?: string
  observation?: number
  /** 对外只给出程序实测的数字与固定标签。 */
  facts: {
    width?: number
    height?: number
    contrast?: ReviewFrame['contrast']
    tone?: ReviewFrame['tone']
    views?: number
    afterInteraction?: boolean
    /** 实际截图到达时间相对首帧的毫秒数，只代表观察间隔。 */
    sampleOffsetsMs?: number[]
    titleRange?: number
    characters?: number
    paragraphs?: number
    longest?: number
    repeated?: number
    repeatedLines?: [number, number]
    lines?: number
    tested?: boolean
    incompleteRows?: number
    firstUnevenRow?: number
    columns?: ColumnDifference
    records?: number
    calculated?: number
    different?: number
    firstDifference?: number
  }
  /** 核算基数仅作本机同条件判定，不随 facts 发送。 */
  basis?: string
  /** 固定小数形式的差额仅供本机手动建议。 */
  amount?: NetDifference
  material?: TabReviewMaterial
}

const picture = /\.(?:png|jpe?g)$/i
const document = /\.(?:txt|md|rst|csv|tsv|json|[cm]?[jt]sx?|py|rs|go)$/i
const page = /\.html?$/i
const webAsset = /\.(?:css|scss|less|svg|[cm]?[jt]sx?|vue|svelte|glsl|frag|vert)$/i
const internal = /(?:^|[\\/])(?:\.|node_modules[\\/]|(?:agents|claude|skill|plan|task_plan|progress|todo|tasks?|checklist|findings|memory|package(?:-lock)?|[jt]sconfig|计划|进度|任务)\.)|(?:credential|private.?key|secret|passw|token|auth\.|\.config\.|\.pem|\.key)/i
const privateContent = /(?:密码|验证码|密钥|访问令牌|身份证|联系地址|授权码|api[\s._-]*key|password|bearer\s|access[\s._-]*token|credential|authorization|cookie|sk-[\w-]{6}|gh[pousr]_\w{8}|-----BEGIN|[\w.+-]+@[\w.-]+\.\w+|\d{9,}|type\s*=\s*["']?(?:email|tel|password))/i

// 只分享可核实的独立静态页面。加载旧资源、可输入、含脚本或无法证实来源时，主会话照常验收。
// CSS 转义、实体、嵌入内容与事件处理器都不能作为绕过资源检查的通道。
function selfContainedPage(file: string, content: string): boolean {
  if (/<\s*(?:script|link|base|iframe|frame|embed|object|portal|audio|video|image|img|picture|source|form|input|textarea|button|select|option|foreignObject|feImage|use|webview|applet|animate\w*|set)\b/i.test(content)
    || /(?:\bcontenteditable\b|\b(?:src\w*|href|poster|action|background|http-equiv|on[a-z]+)\s*=|@import|url\s*\(|image-set\s*\(|data:|file:|blob:|\\|\/\*|&#|&(?!(?:nbsp|amp|lt|gt|quot);)[a-z]+;)/i.test(content)) return false
  try {
    return lstatSync(file).size <= 2 * 1024 * 1024 && readFileSync(file, 'utf8') === content
  } catch { return false }
}

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

const primaryTable = (name: string): boolean => /\.(?:csv|tsv)$/i.test(name) && !/\.candidate\.(?:csv|tsv)$/i.test(name)

function stamp(root: string, file: string): string | undefined {
  if (internal.test(relative(root, file)) || isTestSource(file)) return
  return reviewFileStamp(root, file)
}

function textSample(reading: Reading, share: boolean, tested: boolean, task: string): ReviewSample {
  let amount: NetDifference | undefined
  let basis: string | undefined
  const { source, content, subject } = reading
  const facts: ReviewSample['facts'] = { characters: content.trim().length }
  const lines = content.split(/\r?\n/)
  const rows = lines.filter(line => line.trim())
  if (subject === 'writing') {
    const parts = content.trim().split(/(?:\r?\n){2,}/).map(part => part.trim())
    facts.paragraphs = parts.length
    facts.longest = parts.reduce((n, part) => Math.max(n, part.length), 0)
    const first = new Map<string, number>()
    facts.repeated = 0
    for (const [i, row] of lines.entries()) {
      const text = row.trim()
      if (text.length < 18) continue
      const prior = first.get(text)
      if (prior) {
        facts.repeated++
        facts.repeatedLines ??= [prior, i + 1]
      } else first.set(text, i + 1)
    }
  } else {
    facts.lines = rows.length
    if (subject === 'code') facts.tested = tested
    if (subject === 'data' && /\.(?:csv|tsv)$/i.test(source.name)) {
      const table = source.table?.result ?? inspectTable(content, /\.csv$/i.test(source.name) ? ',' : '\t', task)
      if (table) {
        basis = table.basis
        facts.records = table.records
        facts.incompleteRows = table.inconsistent
        facts.columns = table.columns
        facts.firstUnevenRow = table.columns?.line
        if (table.calculated) {
          facts.calculated = table.calculated
          facts.different = table.different
          facts.firstDifference = table.firstDifference
          amount = table.amount
        }
      }
    }
  }
  // 复核材料和普通提示区分开。整篇先筛敏感项，再从已回读的正文选开头、中段和结尾。
  let material: TabReviewMaterial | undefined
  if (share && content.trim().length >= 120 && !source.sensitive && source.digest && hash(content) === source.digest && !privateContent.test(content)) {
    const middle = Math.floor(content.length / 2)
    const text = content.length <= 1850 ? content
      : [content.slice(0, 750), content.slice(middle - 225, middle + 225), content.slice(-580)].join('\n…节选…\n')
    if (validTabReviewMaterial({ text })) material = { text }
  }
  return { subject, name: source.name, displayName: source.displayName, version: source.version, facts, digest: hash(content), material, amount, basis }
}

function browserView(details: Record<string, unknown> | undefined, args: Record<string, unknown>) {
  const state = asRecord(details?.state) ?? details
  const tab = details?.tabId ?? args.tabId ?? state?.agentTabId
  if (typeof tab !== 'string' || !tab || (args.tabId && args.tabId !== tab)) return
  const current = Array.isArray(state?.tabs) ? state.tabs.map(asRecord).find(item => item?.tabId === tab) : undefined
  const raw = current?.url ?? (!state?.activeTabId || state.activeTabId === tab ? state?.url : undefined)
  if (typeof raw !== 'string') return
  try {
    const url = new URL(raw)
    if (!['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) || url.protocol !== 'http:'
      || url.username || url.password || url.search || url.hash) return
    return { tab, address: url.origin + url.pathname }
  } catch { return }
}

function visualSubject(task: string): ReviewSubject {
  if (/动画|视频|运镜|动效|节奏|分镜|转场|\b(?:video|animation|motion)\b/i.test(task)) return 'motion'
  if (/(?:3d|三维|立体|材质|光影|模型展示|webgl|three\.?js)/i.test(task)) return 'scene'
  return 'page'
}

/** 本轮工具产生的可核实成品。写入、重新载入、交互和换会话都会使旧画面失效。 */
export class ReviewEvidence {
  private version = 0
  private actions = ''
  private observation = 0
  private readonly sources = new Map<string, Source>()
  // 留一个越界标志位。任一交付表丢失时，不把缓存里的子集当成整批复算。
  private readonly tableNames = new Set<string>()
  private preview?: View
  private capture?: Capture
  private reading?: Reading
  private privatePage = false
  private tested = false

  constructor(private readonly cwd: string, private readonly task: string) {}

  get ready(): boolean { return !!this.reading || !!this.capture?.frames.length }

  current(sample: ReviewSample): boolean {
    if (sample.tables) {
      return sample.tables.every(row => {
        const record = this.sources.get(row.name)
        return !!record && record.version === row.version && stamp(this.cwd, row.name) === record.stamp
      })
    }
    const source = this.sources.get(sample.name)
    return !!source && source.version === sample.version && stamp(this.cwd, sample.name) === source.stamp
  }

  private noteSource(name: string, content?: string): Source | undefined {
    this.version++
    this.reading = this.capture = this.preview = undefined
    this.tested = false
    this.actions = ''
    this.sources.delete(name)
    if (!name || !(document.test(name) || page.test(name) || picture.test(name))) return
    if (internal.test(relative(this.cwd, name)) || isTestSource(name)) return
    if (primaryTable(name) && this.tableNames.size <= 16) this.tableNames.add(name)
    const identity = reviewFileIdentity(this.cwd, name)
    if (!identity || (content && content.length > 512 * 1024)) return
    const source: Source = {
      name, version: this.version, ...identity, digest: content ? hash(content) : undefined,
      sensitive: !!content && (privateContent.test(content) || (page.test(name) && !selfContainedPage(name, content))),
    }
    if (this.sources.size >= 16) this.sources.delete(this.sources.keys().next().value!)
    this.sources.set(name, source)
    return source
  }

  private addFrame(source: Source, subject: ReviewSubject, result: WorkResult, shareable: boolean): void {
    const { content } = result
    if (!Array.isArray(content) || !hasImageContent(content) || asRecord(result.details)?.imageUnsupportedByModel) return
    const images = content.filter(block => asRecord(block)?.type === 'image')
    if (images.length !== 1 || content.some(block => !['text', 'image'].includes(String(asRecord(block)?.type)))) return
    const data = asRecord(images[0])?.data
    if (typeof data !== 'string' || data.length > 14 * 1024 * 1024) return
    if (!this.capture || this.capture.source !== source) {
      this.capture = { source, subject, frames: [], shareable }
    }
    // 多次观察保留第一帧、最近两帧，不留网页观察文字、地址或工具附注。
    const capture = this.capture
    if (capture.frames.length === 3) capture.frames.splice(1, 1)
    this.observation++
    const range = asRecord(result.details)?.titleRange
    const titleRange = result.toolName === 'BrowserScreenshot' && typeof range === 'number'
      && Number.isInteger(range) && range >= 0 && range <= 255 ? range : undefined
    capture.frames.push({ content: images, action: this.actions, titleRange, observed: performance.now() })
    capture.shareable &&= shareable
    this.reading = undefined
  }

  record(result: WorkResult, args: Record<string, unknown>, delivery: DeliveryCheck, testPassed: boolean): void {
    const { toolName, details, isError } = result
    const data = asRecord(details)
    if (isError || data?.ok === false) return
    if (toolName === 'write' || toolName === 'edit') {
      const file = evidencePath(this.cwd, args.path ?? args.file_path)
      const body = toolName === 'write' && typeof args.content === 'string' ? args.content : undefined
      if (webAsset.test(file) && (!body || privateContent.test(body))) this.privatePage = true
      this.noteSource(file, body)
      return
    }
    if (toolName === 'GenerateImage') {
      const name = evidencePath(this.cwd, data?.path)
      if (!picture.test(name)) return
      const source = this.noteSource(name)
      if (source && data?.review === 'image-attached') this.addFrame(source, 'picture', result, true)
      return
    }
    if (toolName === 'bash' || toolName === 'powershell') {
      this.tested = testPassed
      return
    }
    if (toolName === 'read') {
      const name = evidencePath(this.cwd, args.path ?? args.file_path)
      const source = this.sources.get(name)
      if (!source || data?.truncation || args.limit !== undefined || Number(args.offset) > 1
        || stamp(this.cwd, name) !== source.stamp) return
      if (picture.test(name)) {
        if (!source.digest) this.addFrame(source, 'picture', result, true)
        return
      }
      if (!document.test(name) || (this.capture && webAsset.test(name))) return
      const text = reviewedText(result.content, details)
      if (!text || text.length > 96 * 1024 || (text.trim().length < 120 && !/\.(?:csv|tsv)$/i.test(name)) || text.includes('\uFFFD')
        || (source.digest && source.digest !== hash(text))) return
      const subject = /\.(?:md|txt|rst)$/i.test(name) ? 'writing' : /\.(?:json|csv|tsv)$/i.test(name) ? 'data' : 'code'
      this.observation++
      this.reading = { source, subject, content: text }
      if (/\.(?:csv|tsv)$/i.test(name)) {
        const result = inspectTable(text, /\.csv$/i.test(name) ? ',' : '\t', this.task)
        source.table = result ? {
          name, displayName: source.displayName, digest: hash(text), version: source.version, observation: this.observation, result,
        } : undefined
      }
      this.capture = undefined
      return
    }
    if (!toolName.startsWith('Browser')) return
    if (toolName === 'BrowserPreviewOpen') {
      this.preview = undefined
      this.capture = undefined
      this.actions = ''
      const name = evidencePath(this.cwd, args.path)
      const source = this.sources.get(name)
      const view = browserView(data, args)
      if (source && page.test(name) && view && data?.previewLoaded === true && !delivery.stalePreview) {
        this.preview = { ...view, source }
      }
      return
    }
    if (/^Browser(?:Fill|Press|Type|SelectOption|DomAction|Navigate|NewTab|Close|Upload|Act)/.test(toolName)) {
      this.preview = this.capture = undefined
      return
    }
    const preview = this.preview
    if (!preview) return
    if (/^Browser(?:Click|Drag|Scroll)$/.test(toolName)) {
      if (args.tabId === preview.tab || !args.tabId) {
        const direction = ['left', 'right', 'up', 'down'].find(value => args.canvasDirection === value)
        const delta = typeof args.deltaY === 'number' && Number.isFinite(args.deltaY) ? args.deltaY : undefined
        this.actions = hash(JSON.stringify([this.actions, toolName, direction, delta]))
      }
      return
    }
    if (toolName !== 'BrowserScreenshot') return
    const view = browserView(data, args)
    const { source } = preview
    if (!view || view.tab !== preview.tab || view.address !== preview.address
      || data?.uniformFrame || delivery.stalePreview || delivery.lastViewedPage !== source.name) {
      this.capture = undefined
      return
    }
    const generation = data?.documentGeneration
    if (typeof generation === 'number') {
      if (preview.generation !== undefined && generation !== preview.generation) {
        this.capture = this.preview = undefined
        return
      }
      preview.generation = generation
    }
    this.addFrame(source, visualSubject(this.task), result,
      !!source.digest && !this.privatePage && !source.sensitive && /^http:\/\/127\.0\.0\.1:\d+\/[a-f\d-]{36}\//i.test(view.address))
  }

  async sample(allowShare: boolean, signal: AbortSignal): Promise<ReviewSample | undefined> {
    if (signal.aborted) return
    if (this.reading) {
      const { source } = this.reading
      if (source.stamp !== stamp(this.cwd, source.name)) return
      if (primaryTable(source.name) && this.tableNames.size > 1) {
        const tables: TableCopy[] = []
        for (const name of this.tableNames) {
          const row = this.sources.get(name)
          if (!row?.table || stamp(this.cwd, name) !== row.stamp) return
          tables.push(row.table)
        }
        return combinedTableSample(tables)
      }
      return { ...textSample(this.reading, allowShare, this.tested, this.task), observation: this.observation, sourceDigest: source.digest }
    }
    const capture = this.capture
    if (!capture) return
    const { source, subject } = capture
    if (source.stamp !== stamp(this.cwd, source.name)) return
    const frames: { frame: ReviewFrame; action: string; observed: number; titleRange?: number }[] = []
    for (const item of capture.frames) {
      const frame = await reviewFrame(item.content, allowShare && capture.shareable)
      if (!frame || signal.aborted || capture !== this.capture) return
      if (!frames.some(other => other.frame.digest === frame.digest)) {
        frames.push({ frame, action: item.action, observed: item.observed, titleRange: item.titleRange })
      }
    }
    const first = frames[0]
    if (!first || source.stamp !== stamp(this.cwd, source.name)) return
    const { width, height, contrast, tone } = first.frame
    const afterInteraction = frames.some(item => item.action !== first.action)
    const viewSequence = hash(JSON.stringify(frames.map(item => [item.frame.width, item.frame.height, item.action])))
    const sampleOffsetsMs = subject === 'motion' ? frames.map(item => Math.round(item.observed - first.observed)) : undefined
    const images = frames.flatMap(item => item.frame.image ?? [])
    return {
      subject, name: source.name, displayName: source.displayName, version: source.version,
      sourceDigest: source.digest, firstFrame: first.frame.digest, observation: this.observation, viewSequence,
      digest: hash(frames.map(item => item.frame.digest).join('/')),
      facts: { width, height, contrast, tone, views: frames.length, afterInteraction,
        ...(first.titleRange !== undefined && { titleRange: first.titleRange }), ...(sampleOffsetsMs && { sampleOffsetsMs }) },
      material: images.length === frames.length ? { images } : undefined,
    }
  }
}
