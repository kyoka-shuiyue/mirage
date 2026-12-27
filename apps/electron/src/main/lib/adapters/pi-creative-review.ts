import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import type { Usage } from '@earendil-works/pi-ai'
import { isTestSource } from '../agent-verification-command'
import { evidencePath } from './pi-artifact-check'
import { asRecord, hasImageContent, type Inspection, type WorkResult } from './pi-delivery-check'

const webEntry = /\.(?:html?|[jt]sx|vue|svelte|svg)$/i
const webSource = /\.(?:html?|[cm]?[jt]sx?|vue|svelte|svg|s?css|less|glsl|frag|vert)$/i
// 大段网页制作提早看图。已有页面还需要实际生成投入和新鲜画面，才会主动安排第二次求解。
const substantialWebChars = 4096
// 较短的完整片段还须满足当次输出和任务耗时条件，不能靠堆积小改动触发。
const pageSectionChars = 1024
// 只在完整回读刚写好的长文时提供读者视角。工作记录、规则及零碎修改不参与。
const substantialTextChars = 320
const writingFile = /\.(?:md|txt|rst)$/i
const supportFile = /(?:^|[\\/])(?:\.[^\\/]+[\\/]|(?:agents|claude|skill|plan|task_plan|findings|progress|todo|memory|计划|进度)\.)/i
const effortStart = 2
const effortTarget = 3
const structuredFile = /\.(?:json|jsonl|csv|tsv|xml|ya?ml)$/i
const projectConfig = /(?:^|[\\/])(?:package(?:-lock)?\.json|[jt]sconfig(?:\.[^\\/]+)?\.json|[^\\/]+\.config\.(?:json|ya?ml)|pnpm-lock\.yaml)$/i
// 只在已经把相当一段输出花在准备工作、又登记了长任务时提醒一次。缓存和长输入不算准备成本。
const planningOutput = 2048

function pageAdditionChars(edits: unknown): number {
  if (!Array.isArray(edits)) return 0
  let added = 0
  for (const change of edits) {
    const edit = asRecord(change)
    if (typeof edit?.oldText !== 'string' || typeof edit.newText !== 'string') return 0
    added += edit.newText.trim().length - edit.oldText.trim().length
  }
  return added
}

// 整段替换也可能只改一处，扣掉未动过的公共首尾再判定改动规模。
function replacementChars(edits: unknown): number {
  if (!Array.isArray(edits)) return 0
  let changed = 0
  for (const entry of edits) {
    const { oldText, newText } = asRecord(entry) ?? {}
    if (typeof oldText !== 'string' || typeof newText !== 'string') return 0
    let start = 0
    const length = Math.min(oldText.length, newText.length)
    while (start < length && oldText[start] === newText[start]) start++
    let end = 0
    while (start + end < length && oldText[oldText.length - 1 - end] === newText[newText.length - 1 - end]) end++
    changed += newText.length - start - end
  }
  return changed
}

// 只对已经成功回读的项目文件取时间。此前存在的参考图、目录外的文件不用于推断新稿。
function freshLocalOutput(inspection: Inspection | undefined, writtenAt: number): boolean {
  if (!writtenAt || typeof inspection !== 'object' || isAbsolute(inspection.local)
    || /^\.\.(?:[\\/]|$)/.test(inspection.local) || /^\\\\/.test(inspection.file)) return false
  try {
    const info = statSync(inspection.file, { throwIfNoEntry: false })
    return !!info?.isFile() && info.mtimeMs >= writtenAt
  } catch { return false }
}

// 只取完整的一段正文。允许 Mirage 本地核对器附加的匹配回执，其他附加内容保持原样。
export function reviewedText(content: unknown, details?: unknown): string | undefined {
  if (!Array.isArray(content)) return
  const first = asRecord(content[0])
  if (first?.type !== 'text' || typeof first.text !== 'string') return
  if (content.length === 1) return first.text
  const check = asRecord(asRecord(details)?.artifactCheck)
  const report = asRecord(content[1])
  if (content.length === 2 && check?.status === 'matched' && report?.type === 'text'
    && report.text === 'Mirage 文件核对（仅限所列条件）\n' + JSON.stringify(check)) return first.text
}

/** 当轮可选的创作反馈。进度标记和图片只用来选提醒时机，不充当交付验收凭证。 */
export class CreativeReview {
  private phase: 'initial' | 'exploring' | 'polishing' | 'done' = 'initial'
  private stage?: 'draft' | 'candidate'
  // 只按模型实际输出估算投入。未上报时按已核实的阶段推进，不用输入或缓存补数。
  private generated = 0
  private verifiedFile = 0
  private writtenFile?: string
  private dataChanged = false
  private challenge?: 'page' | 'data'
  private firstPass = 0
  private beforeWork = 0
  private startHinted = false
  private revision = 0
  private firstRevision = 0
  private previewRevision = 0
  private previewRelayed = false
  private writtenAt = Date.now()
  private readonly webFiles = new Map<string, { size: number; digest?: string }>()
  private entry?: string
  private expandedPage?: string
  private editedSection?: string
  private webChars = 0
  private web = false
  private pictureUnavailable = false
  private pictureHinted = false
  private firstEntry?: string
  private frameDigest?: string
  private differentView = false
  private newPerspective = false
  private viewedEntry?: string
  private comparedAt = 0
  private refreshHinted = false
  private prose?: string
  private readBack?: { characters: number; han: number; digest: string }
  private firstReading?: { digest: string; edited: boolean }
  reviewingDraft = false
  private canvas = false
  private domInspected = false
  private domHinted = false
  private objectTextAt?: number | 'reported'
  private frameHinted = false
  private previewDue?: 'started' | 'written'
  private completed = false
  private scripted = false
  private scriptResult = false

  constructor(
    private readonly persistent: boolean,
    private readonly imageInput: boolean,
    private readonly cwd: string,
    private readonly canReviewIndependently = false,
  ) {}

  /** 用本轮主模型首个可交付版本估算一次 Max，不偷跑一份对照或修改模型参数。 */
  account(usage: Usage, elapsedMs = 0): void {
    // Pi 先登记本次工具结果，再报告同一次模型输出。只匹配这一次，避免缓存和后续调用误触发。
    if (this.editedSection && this.editedSection === this.entry && elapsedMs >= 60_000
      && Number.isFinite(usage.output) && usage.output >= planningOutput) this.expandedPage = this.editedSection
    this.editedSection = undefined
    if (Number.isFinite(usage.output) && usage.output > 0) {
      this.generated += usage.output
      if (!this.revision) this.beforeWork += usage.output
    }
  }

  /** 大段改稿可能已接近用户时限。先给经过时间，画面反馈仍要等当前结果。 */
  get awaitingEditedPreview(): boolean {
    return this.phase === 'initial' && !this.pictureHinted && !!this.expandedPage && this.entry === this.expandedPage
  }

  stop(): void {
    this.phase = 'done'
    this.challenge = undefined
  }

  record(result: WorkResult, args: Record<string, unknown>, inspection?: Inspection, page?: string): void {
    this.newPerspective = false
    if (this.phase === 'done') return
    const { toolName, content } = result
    const shell = toolName === 'bash' || toolName === 'powershell'
    if (result.isError) {
      this.challenge = undefined
      if (shell) this.scripted = false
      return
    }
    const details = asRecord(result.details)
    if (toolName === 'TaskUpdate') {
      const task = asRecord(details?.task)
      if (!task || typeof task.id !== 'string' || task.id !== args.taskId) return
      if (task.status === 'cancelled' || task.status === 'deleted') return this.stop()
      if (args.creativeStage === 'selected') return this.stop()
      if (task.status !== 'in_progress' && task.status !== 'completed' && task.status !== 'pending') return
      this.completed = task.status === 'completed'
      if (!this.persistent) return
      if (args.creativeStage === 'candidate') {
        this.stage = 'candidate'
        this.challenge = undefined
      }
      if (args.creativeStage === 'draft' && this.phase === 'initial' && !this.stage) this.stage = 'draft'
      return
    }
    if (toolName === 'write' || toolName === 'edit') {
      const file = args.path ?? args.file_path
      if (typeof file !== 'string' || !file || isTestSource(file)) return
      const path = evidencePath(this.cwd, file)
      if (this.persistent && writingFile.test(file)) {
        if (path === this.prose) {
          this.readBack = undefined
          if (this.firstReading) this.firstReading.edited = true
        }
        if (toolName === 'write' && !this.firstReading) {
          const substantial = typeof args.content === 'string' && args.content.trim().length >= substantialTextChars
          if (substantial && !supportFile.test(file)) {
            this.prose = path
            this.readBack = undefined
          } else if (this.prose === path) this.prose = undefined
        }
      }
      if (this.persistent && !this.web) {
        // 文稿已有独立的读者校阅，不能在它之后再发一次同样的检查。
        this.writtenFile = structuredFile.test(file) && !supportFile.test(file) && !projectConfig.test(file) ? path : undefined
        this.dataChanged = !!this.writtenFile && (toolName === 'write'
          ? typeof args.content === 'string' && args.content.trim().length >= substantialTextChars
          : replacementChars(args.edits) >= substantialTextChars)
      }
      const previous = this.webFiles.get(path)
      if (/\.html?$/i.test(file)) {
        this.entry = path
        if (toolName === 'write' && path === this.expandedPage) this.expandedPage = undefined
        const added = this.persistent && toolName === 'edit' ? pageAdditionChars(args.edits) : 0
        if (added >= substantialWebChars) this.expandedPage = path
        // 长时间改写整个片段可能没有净增。仍须当前请求输出和后续实图，不能按整文件长度触发。
        this.editedSection = this.persistent && toolName === 'edit' && added < substantialWebChars
          && (added >= pageSectionChars || replacementChars(args.edits) >= pageSectionChars) ? path : undefined
      }
      if (toolName === 'write' && webSource.test(file) && typeof args.content === 'string') {
        this.web ||= webEntry.test(file)
        this.canvas ||= /<canvas\b|getContext\(\s*['"](?:webgl2?|2d)['"]/i.test(args.content)
        const size = args.content.trim().length
        const digest = createHash('sha256').update(args.content).digest('hex')
        if (previous?.digest === digest) {
          this.previewRevision = 0
          this.previewDue = undefined
          return
        }
        this.webChars += size - (previous?.size ?? 0)
        this.webFiles.set(path, { size, digest })
        if (/\.html?$/i.test(file) && size >= substantialWebChars) {
          if (/<\/html\s*>\s*$/i.test(args.content)) this.previewDue = 'written'
          else if (/^\s*(?:<!doctype\s+html\b|<html\b)/i.test(args.content)) this.previewDue = 'started'
        }
      } else if (previous) previous.digest = undefined
      if (!this.web || webSource.test(file)) {
        this.revision++
        this.writtenAt = Date.now()
        this.viewedEntry = this.frameDigest = undefined
        this.differentView = false
        this.scripted = this.scriptResult = this.pictureUnavailable = this.domInspected = false
      }
      return
    }
    if (shell) {
      // 复用交付检查已确认的验证结果。普通命令、失败和零用例不能解除复核。
      if (this.challenge === 'data' && inspection === 'run') this.challenge = undefined
      // 外部脚本的返回码不能证明改了稿。只在另有明确阶段和回读时采用。
      this.scripted = details?.exitCode === undefined || details.exitCode === 0
      return
    }
    if (this.challenge === 'data' && toolName === 'read' && typeof inspection === 'object'
      && inspection.file !== this.writtenFile && reviewedText(content, details)?.trim()) this.challenge = undefined
    // 只有最近一次实际写入并完整读回的交付件参与独立复核。输入材料和截断回执不算。
    if (this.persistent && !this.web && this.writtenFile && toolName === 'read'
      && typeof inspection === 'object' && inspection.file === this.writtenFile && (this.dataChanged || inspection.registered)
      && (reviewedText(content, details)?.trim().length ?? 0) >= substantialTextChars) {
      this.verifiedFile = this.revision
    }
    if (toolName === 'read' && this.prose && (!this.firstReading || this.firstReading.edited)
      && typeof inspection === 'object' && inspection.file === this.prose) {
      const body = reviewedText(content, details)
      if (body && body.trim().length >= substantialTextChars) {
        const digest = createHash('sha256').update(body).digest('hex')
        if (digest === this.firstReading?.digest) {
          this.firstReading.edited = false
          this.readBack = undefined
          return
        }
        let characters = 0
        let han = 0
        for (const ch of body) {
          if (!/\s/u.test(ch)) characters++
          if (/\p{Script=Han}/u.test(ch)) han++
        }
        this.readBack = { characters, han, digest }
      }
    }
    const currentView = inspection === 'view' && (!this.entry || this.entry === page)
    if (currentView && toolName === 'BrowserObserve') {
      this.domInspected = true
      // 只看本次观察已返回的静态文本。示例页面可能有意这样写，故不记为失败或强制续做。
      if (this.persistent && this.entry && this.objectTextAt !== 'reported' && Array.isArray(details?.elements)) {
        const suspect = details.elements.some((value: unknown) => {
          const item = asRecord(value)
          return item?.role === 'StaticText' && !item.editable && typeof item.name === 'string'
            && /^\[object (?:Object|Promise)\]$/.test(item.name.trim())
        })
        this.objectTextAt = suspect ? this.revision : undefined
      }
    }
    // 不可见的截图会被页面验收过滤。仅提示本次图像不可用，不登记页面或版本已查看。
    if (this.persistent && toolName === 'BrowserScreenshot' && this.entry && details?.ok !== false && details?.bytes !== 0
      && (details?.imageUnsupportedByModel || (!this.imageInput && hasImageContent(content)))) this.pictureUnavailable = true
    const screenshot = toolName === 'BrowserScreenshot' && currentView
    // 参考素材不等于成品。只接受当前页面的截图，或写入后运行脚本并回读的画面线索。
    const image = (screenshot || (this.scripted && toolName === 'read')) && hasImageContent(content)
    const relay = this.scripted && toolName === 'VisionRelay' && details?.ok === true && typeof inspection === 'object'
    const visible = relay || (image && this.imageInput && !details?.imageUnsupportedByModel)
    const output = this.scripted && (visible || (!image && !this.scriptResult)) && freshLocalOutput(inspection, this.writtenAt)
    if (visible && (screenshot || output)) {
      this.previewRevision = this.revision
      this.previewRelayed = relay
    }
    if (screenshot && visible) {
      this.viewedEntry = page
      // 只在需要决定是否再提醒时比较图像摘要。相同截图不算换了状态，差异也不证明改进。
      if (this.persistent && page && page === this.entry && !this.differentView
        && (this.phase === 'initial' || this.challenge === 'page') && Array.isArray(content)) {
        const image = content.map(asRecord).find(block => block?.type === 'image' && typeof block.data === 'string')
        if (typeof image?.data === 'string' && image.data) {
          const digest = createHash('sha256').update(image.data).digest('hex')
          this.frameDigest ??= digest
          this.differentView = this.frameDigest !== digest
          // 首次出现可对比的画面时就给主创留出改稿时间。图像差异也可能来自动画，不能当作交互通过。
          this.newPerspective = this.differentView
          if (this.differentView && this.challenge === 'page' && this.firstEntry === page) this.challenge = undefined
        }
      }
    }
    if (image && !visible) this.pictureUnavailable = true
    // 只凭 shell + 回读无法分辨生成新稿、同一画面重拍或单纯查状态。
    // 脚本工作流还需显式标注阶段，不给自动推断增加修订次数。
    if (output) this.scriptResult = true
  }

  /** 已核实的子任务写入也能参与主会话的择优，仍由 Fusion 约束实际执行者。 */
  noteDelegatedWork(): void {
    this.revision++
    this.viewedEntry = this.frameDigest = undefined
    this.differentView = false
  }

  next(atStop: boolean, hasOpenTasks: boolean, stalePreview = false): string | undefined {
    this.reviewingDraft = false
    const newPerspective = this.newPerspective
    this.newPerspective = false
    if (this.phase === 'done') return
    const handoff = atStop || (this.completed && !hasOpenTasks)
    this.completed = false
    const substantial = this.web && this.webChars >= substantialWebChars
    const verifiedFile = !!this.writtenFile && !this.web && !this.entry && this.verifiedFile === this.revision
      && this.generated >= planningOutput
    if (verifiedFile && !this.firstRevision) this.firstPass ||= this.generated
    const visualFeedback = substantial || (!!this.expandedPage && this.entry === this.expandedPage)
    const explicit = this.stage
    this.stage = undefined
    const seen = this.previewRevision > 0 && this.previewRevision === this.revision
    if (this.persistent && !atStop && hasOpenTasks && !this.startHinted && !this.revision
      && !this.scripted && !this.scriptResult && !explicit && this.beforeWork >= planningOutput) {
      this.startHinted = true
      return '先落地最值得验证的一小步，用结果决定下一步。制作时先跑通核心体验，给实测和改进留下时间。'
    }
    // 以下反馈借用本来就要发送的请求，不额外发起续做或替模型宣布通过。
    if (this.persistent && !atStop && !explicit && stalePreview && !this.refreshHinted) {
      this.refreshHinted = true
      return '当前预览未确认载入最新改动。若允许重置页面且无未保存输入或外部副作用，用 BrowserPreviewOpen 的 refresh=true 重载后再核对。勿据旧画面继续改稿。'
    }
    if (!handoff && !explicit && this.objectTextAt === this.revision && !stalePreview) {
      this.objectTextAt = 'reported'
      return '页面观察发现疑似对象被直接转成了文字。若不是有意展示的示例，核对实际画面和数据绑定，改好后看最新版本。'
    }
    if (this.persistent && !handoff && !explicit && this.phase === 'initial' && this.readBack && !this.web) {
      const { characters, han, digest } = this.readBack
      this.readBack = undefined
      const size = '全文 ' + characters + ' 个非空白字符（含标点和标记），其中 ' + han + ' 个汉字。'
      // 同一稿件确实改过并再次完整读回，才借这次请求核对改稿。只做一次，不要求再写一版。
      if (this.firstReading) {
        this.prose = undefined
        return '改稿已回读。' + size + '最后只查改动有没有造成新误解。独立看每一份，省掉的对象或条件会不会让人做错？按发生顺序演一遍，后果是否缺了前面的动作？有确切断点就局部修正，否则直接交付。'
      }
      this.reviewingDraft = true
      this.firstReading = { digest, edited: false }
      return '独立验收刚回读的成稿，已成功写入。' + size + '篇幅按用户口径核对。'
        + '只凭读者能从成品获得的信息验收。实用材料逐份独立试用。从原始材料找出会改变选择的条件，看只读这一份的人会漏掉什么、误信什么。故事从结尾倒推，关键变化能还原成连贯动作吗？让读者能自己发现。把实质问题直接修进稿件，保留好构思。交文件只给入口和重要限制。'
    }
    // 连续制作大画布却一直没看过成品时，在下一次已有请求中提醒一次。
    // 不凭文件长短判定失败，不特判某个框架或用网页里的文字作为指令。
    if (!atStop && this.persistent && this.phase === 'initial' && !explicit && this.canvas && substantial
      && this.revision >= 3 && !this.previewRevision && !this.frameHinted && !this.domInspected
      && !this.domHinted && !this.pictureHinted && !this.pictureUnavailable && this.entry && this.imageInput) {
      this.frameHinted = true
      return '画布已经改了几次。现在优先看首帧。如果启动或绘制还在占位，先接通最小可运行入口，实际打开并核对画面，再继续丰富内容。'
    }
    // 看到画布节点不代表帧已经绘制。在现有请求中提醒一次，避免用结构快照代替实图。
    if (!atStop && this.persistent && substantial && this.canvas && this.domInspected && !this.domHinted
      && !seen && this.imageInput && !this.pictureUnavailable && !explicit && !this.pictureHinted) {
      this.domHinted = true
      return '能找到画布还不能证明绘制成功。若工具允许，看一次当前版本的实际画面，确认主体正常显示，排除空白、占位和渲染错误。'
    }
    // 单文件已开始写入，就利用下一次原有请求提示尽早试用。提示本身不算验收，也不启动额外轮次。
    const previewDue = this.previewDue
    this.previewDue = undefined
    if (previewDue && this.persistent && !atStop && !explicit && !seen && !this.pictureUnavailable
      && !this.pictureHinted && this.phase === 'initial' && !this.firstRevision && this.webFiles.size === 1 && this.revision === 1) {
      if (previewDue === 'started') return '页面已经开始写入。若仍缺启动逻辑，先补到能独立运行、看见并操作主体，再根据实际效果添细节。'
      if (this.canvas) return '页面已写入。先用可用工具打开看首帧。若绘制入口还没接通，先让主体真正显示并能操作，再添材质和细节。'
      return '页面已写入。先确保有绘制入口，能看见主体并能操作。若已能运行，先用可用工具打开并核对实际效果，找出最影响第一眼感受的地方。'
    }
    // 首图只能暂估，不在自主创作中途催收尾。明确的可交付首版优先于早期预览。
    if (this.persistent && this.phase === 'initial' && (
      (!this.firstRevision && visualFeedback && seen) || (explicit === 'draft' && (this.revision || this.scriptResult))
    )) {
      this.firstPass = this.generated
      this.firstRevision = this.revision
      this.firstEntry = seen ? this.viewedEntry : undefined
    }
    // 早期预览可能只是草图。经过同入口多次实改、复看，且没有进行中的任务，才主动收束。
    const comparedAgain = this.comparedAt > 0 && this.revision > this.comparedAt && seen && !hasOpenTasks
      && this.firstEntry === this.viewedEntry && this.phase === 'initial'
    if (this.firstRevision && this.firstPass && this.generated >= effortTarget * this.firstPass && (this.phase !== 'initial' || handoff || explicit || comparedAgain)) {
      this.stop()
      return atStop ? undefined : '本轮模型输出已达首版约三倍的估计目标，不含输入与缓存。按实测效果选优，完成必要的修复和验收。仍有明确收益可以继续。'
    }
    if (!atStop && !explicit && !this.pictureHinted && visualFeedback && (seen || this.pictureUnavailable) && this.phase === 'initial') {
      this.pictureHinted = true
      if (!seen) return '当前图片未能作为可见画面核对。可在授权内检查渲染和交互数据，交代视觉未测范围，不能凭抓图成功宣称看过。'
      if (!handoff && this.persistent) {
        if (this.previewRelayed) return '本次拿到的是视觉转述。只按转述能确认的内容复核，说明仍看不清的地方，不宣称亲自看过画面。'
        const firstView = '先看画面，报错或占位先修好再重载。撇开实现说明，默认视角第一眼能认出什么？操作后呢？在实际显示大小和窄窗锁定最易误认或最值得加强的一处。保留原稿的强项和恢复办法。3D 可用时用 BrowserDrag 的 canvasDirection 或 BrowserScroll 的 canvasWheel 配合截图，别把临时视角写回成品。'
        return this.canReviewIndependently
          ? firstView + '拿不准且时间允许，可请 role=review 只看获准查看的成品，先说看到了什么、凭什么判断。交代必要约束，不透露预期答案。'
          : firstView
      }
      if (!this.persistent) {
        return '先看刚才的画面。若只看到报错或占位，先修复第一个错误并重载核对。默认视角先看到什么？操作后有什么新发现？关键细节在实际显示大小下能认出来吗？照顾窄屏时也要实看。根据效果改最重要的一处。'
      }
    }
    // 借现有请求提醒一次，不启动新请求或把重复预览当成第二稿。明确的阶段和时限优先。
    if (newPerspective && this.persistent && this.phase === 'initial' && !handoff && !explicit && !stalePreview
      && visualFeedback && seen && this.firstEntry && this.firstEntry === this.viewedEntry
      && this.revision === this.firstRevision && this.firstPass >= planningOutput && this.generated < effortStart * this.firstPass) {
      return '已有不同画面。按实际使用条件确定最影响体验的一处。已有充分证据或来不及复验就保留好稿，只有改进空间明显时才在可还原的副本上挑战原构思。改动保持可逆，同条件复看。'
    }
    // 两次预览须来自同一入口的不同修订。比较是可选反馈，首张图可能只是草图。
    if (this.persistent && this.phase === 'initial' && !handoff && !explicit && !this.comparedAt
      && visualFeedback && seen && this.firstEntry && this.firstEntry === this.viewedEntry && this.revision > this.firstRevision) {
      this.comparedAt = this.revision
      return '对照同一入口的两次画面。用户最在意的地方改善了吗？沿改动边缘查相邻部分，换角度或尺寸看有无露缝、穿插、遮挡、裁切，线索会不会小到认不出？保留有用的变化，退步的部分恢复。若只改了装饰，可重做主体关系或操作路径。再用初始视角和同一动作复看。'
    }
    // 第一次要求独立复核后若只收到又一条结束语，给一次针对性的实测机会。
    // 只关心是否拿到新证据，绝不把耗量下限变成反复唤醒的条件。
    if (atStop && !explicit && !hasOpenTasks && this.challenge && this.phase === 'exploring'
      && this.revision === this.firstRevision && this.generated < effortStart * this.firstPass) {
      const requested = this.challenge
      this.challenge = undefined
      return requested === 'page'
        ? '尚未看到对照后的新画面。请实际检查另一种使用状态，特别是反向操作、遮挡和窄窗首屏。没有明确改进就保留原稿。若受阻、时间不足或已有充分依据，直接交付。'
        : '未见独立核对的结果。可重读原材料，另选最易误判的一项反向验证，别只复述结论。若已核实、受阻或时间不足，保留成品并交付。'
    }
    const scriptedStage = explicit && this.scriptResult
    if (!this.persistent || (!this.revision && !scriptedStage)) return
    if (this.phase === 'initial') {
      const substantialEdit = visualFeedback && this.generated >= planningOutput && this.viewedEntry === this.entry
      if (!explicit && !(handoff && (((substantial || substantialEdit) && seen) || verifiedFile))) return
      if (!this.firstRevision) {
        this.firstPass = verifiedFile ? this.firstPass : this.generated
        this.firstRevision = this.revision
      }
      this.scriptResult = this.scripted = false
      this.writtenAt = Date.now()
      const revised = !explicit && seen && this.revision > this.firstRevision
      if (explicit !== 'candidate' && !revised) {
        this.phase = 'exploring'
        if (!explicit && this.firstPass >= planningOutput && this.generated < effortStart * this.firstPass) {
          this.challenge = verifiedFile ? 'data' : seen && this.firstEntry && !this.differentView ? 'page' : undefined
        }
        if (verifiedFile && !explicit) {
          return '成品已读回。投入再独立做一次的精力，从源材料重算或逐项对账，别顺着现有答案检查。重点查容易一起错的条件和例外。发现差异才修，修后对照原文与成品，证据充分就交付。'
        }
        return '首版已经可以作为参照。先检查最影响结果的一处。有确切问题就局部改进。只有预期能明显胜出、可以恢复且有预算复验时，才保留首稿并单独试另一版。用相同条件看两版差异。没有值得改变之处就交付，不为凑版本重做。'
      }
    } else {
      if (this.phase !== 'exploring' || (this.revision <= this.firstRevision && !scriptedStage)) return
      const nearingFinalPass = this.firstPass > 0 && this.generated >= effortStart * this.firstPass
      if (explicit !== 'candidate' && !(seen && (handoff || nearingFinalPass))) return
    }
    this.phase = 'polishing'
    const room = this.firstPass >= planningOutput && this.generated < effortStart * this.firstPass
    return '从实际对照中选最符合原意的版本，初稿更好就保留初稿。'
      + (room ? '输出尚不到首版的两倍，仍有空间。换种做法挑战最影响体验的一点，别局限于润色。' : '若仍有明显提升空间，集中打磨决定体验的一点。')
      + '恢复交付设置，复验初始状态和操作后的表现。对照充分就交付。'
  }
}
