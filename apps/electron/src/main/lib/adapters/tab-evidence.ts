import { basename, isAbsolute, relative } from 'node:path'
import { deliveryKind, isTestSource, verificationCommand } from '../agent-verification-command'
import { evidencePath } from './pi-artifact-check'
import { reviewFileIdentity, reviewFileStamp, type ReviewFileIdentity } from './review-file'
import { describeColumns, type ColumnDifference } from './review-table'
import { asRecord, DeliveryCheck, type WorkGap, type WorkResult } from './pi-delivery-check'
import { automaticCondition, checkDraft, checklistDraft, conversationDraft, type TabCheck } from './tab-local-suggestions'

export type { TabCheck } from './tab-local-suggestions'
interface ReviewTarget {
  stamp?: string
  displayName?: string
  columns?: ColumnDifference
  line?: number
}

export interface TabCandidate {
  key: TabCheck
  suggestion: string
  /** 只有已掌握本轮一手证据、且尚未由既有验收处理的缺口可以自动跟进。 */
  automatic: boolean
  /** 本地去重用，不能序列化给咨询模型。 */
  gapKeys: string[]
  instruction: string
  /** 仅供本地检查版本和展示行号，同一文件在多份回执里只登记一次。 */
  targets?: Map<string, ReviewTarget>
}

/** 文件内容只决定检查类别。自动指令仅取自可信的交付检查和固定模板，绝不拼入手动草稿。 */
function checkInstruction(key: TabCheck, task: string, gap?: WorkGap): string {
  if (key === 'invalidJson') return '回读刚生成的 JSON，定位第一个解析错误，修正后用同一份文件重新解析。'
  if (key === 'conflict') return '核对刚改的文件里残留的合并标记，按原需求确认两侧改动并复验。'
  if (!gap) return ''
  const condition = automaticCondition(key, task)
  return condition ? gap.message + '\n' + condition : gap.message
}

/** 同类问题合并时不沿用第一份的具体行号、列数或语法原因。 */
function describeBatch(key: TabCheck, count: number, columnsOnly: boolean): string | undefined {
  const n = count + ' 份'
  switch (key) {
    case 'invalidJson': return n + ' JSON 都没能解析。逐份找出第一个出错的位置，保留原字段和值，修正后分别解析并核对结果。'
    case 'conflict': return n + '文件里还有冲突标记。对照两边的改动，逐份核对需要保留的内容，再复验合并结果。'
    case 'emptyFile': return n + '文件回读为空。逐份对照原要求，确认哪些应该有内容，再检查各自的写入和最终副本。'
    case 'mismatch': return columnsOnly
      ? n + '表格都出现了列数不符。按各自的表头和原始记录检查错位，保留原始数据，修正后分别复验整表。'
      : n + '文件未通过核对。逐份对照原要求确认差异，分别按原条件复验，不把一份的结果套到其他文件。'
  }
}

interface FileFacts {
  stamp?: string
  displayName?: string
  columns?: ColumnDifference
  line?: number
  issue?: 'invalidJson' | 'conflict' | 'emptyFile'
  trailingComma?: boolean
  interactive?: boolean
  readBack: boolean
}

/** 只采用文件校验器的数值字段。错误原文和单元格内容都不能拼进下一次自动请求。 */
function columnIssue(value: unknown): ColumnDifference | undefined {
  const issue = asRecord(value)
  const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n < 1_000_000
  if (!issue || !count(issue.line) || !count(issue.expected) || !count(issue.observed) || issue.expected === issue.observed) return
  return { line: issue.line, expected: issue.expected, observed: issue.observed }
}

function contentText(content: unknown, verified: boolean): string | undefined {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return
  // ArtifactVerifier 在原文后单独附加核对结果，不能把附注拼进被检查的 JSON。
  if (content.length !== 1 && !(verified && content.length === 2 && asRecord(content[1])?.type === 'text')) return
  const part = asRecord(content[0])
  return part?.type === 'text' && typeof part.text === 'string' ? part.text : undefined
}

const progressFile = /^(?:task[_-]?plan|tasks?|progress|plan|todo|checklist|进度|计划|待办)(?:[._-].+)?\.(?:md|txt)$/i
const progressRequest = /(?:进度|待办|清单|任务表|计划文件|计划表|交付项|未完成|progress|checklist|todo|task[_ -]?plan)/i

/** 只看清单实际列项，示例代码不参与计数。清单存在不等于用户要求执行其中的内容。 */
function openCheckCount(text: string): number {
  let fence = ''
  let count = 0
  for (const line of text.split('\n')) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (delimiter && !fence) fence = delimiter
    else if (delimiter?.startsWith(fence) && line.trim() === delimiter) fence = ''
    else if (!fence && /^\s*[-*+]\s+\[ \]\s+\S/.test(line)) count++
  }
  return count
}

function lineAt(text: string, index: number): number {
  return text.slice(0, index).split(/\r\n?|\n/).length
}

function inspectCopy(file: string, text: string | undefined, readBack: boolean): FileFacts {
  if (text === undefined || text.length > 96 * 1024 || text.includes('\0')) return { readBack }
  if (!text.trim()) return { issue: 'emptyFile', readBack }
  if (/\.json$/i.test(file)) {
    const json = text.replace(/^\uFEFF/, '')
    try { JSON.parse(json) } catch {
      // 只有在内存里去掉末尾一个逗号就能完整解析时，才给出这个具体原因。
      if (readBack && /,\s*[}\]]\s*$/.test(json)) {
        try {
          JSON.parse(json.replace(/,\s*([}\]])\s*$/, '$1'))
          return { issue: 'invalidJson', trailingComma: true, readBack, line: lineAt(json, json.lastIndexOf(',')) }
        } catch { /* 还有其他语法错误，保留一般性的检查。 */ }
      }
      return { issue: 'invalidJson', readBack }
    }
  }
  if (!isTestSource(file)) {
    const conflict = /^(?:<{7} [^\n]+)\r?$[\s\S]*^={7}\r?$[\s\S]*^>{7} [^\n]+/m.exec(text)
    if (conflict) return { issue: 'conflict', line: lineAt(text, conflict.index), readBack }
  }
  return { readBack, interactive: /\.html?$/i.test(file) && /<(?:button|canvas|select|input|details)\b/i.test(text) }
}

function checkForGap(gap: WorkGap): TabCheck {
  if (gap.key.startsWith('["page"')) {
    if (gap.message.includes('画布')) return 'canvas'
    return /操作后|当前状态/.test(gap.message) ? 'observation' : 'page'
  }
  const key = gap.key.split(':', 1)[0]
  switch (key) {
    case 'mismatch': case 'incomplete': case 'empty': case 'failed': case 'file':
    case 'image': case 'integration': case 'source': return key
    default: return 'file'
  }
}

function localCopy(cwd: string, file: string, image = false): boolean {
  if (!file || !isAbsolute(file)) return false
  const path = relative(cwd, file)
  return !!path && !isAbsolute(path) && !/(?:^|[/\\])(?:\.|node_modules(?:[/\\]|$))/.test(path)
    && !/(?:secret|passwd|password|credential|private.?key|auth\.json|\.pem|\.key)/i.test(path)
    && (image ? /\.(?:png|jpe?g|webp|gif|avif)$/i.test(file)
      : deliveryKind(file) !== 'file' || /\.(?:json|txt|md|csv|tsv|yaml|yml)$/i.test(file))
}

/** 简短的本地事实摘要。只分析已有工具回执，绝不主动扫目录、读附件、跨项目找资料。 */
export class TabEvidence {
  private readonly files = new Map<string, FileFacts>()
  readonly delivery: DeliveryCheck
  private readonly reuse: boolean
  private readonly unresolved = new Set<string>()
  private readonly promised = new Set<string>()
  private readonly readPromised = new Map<string, string>()
  private readonly images = new Map<string, ReviewFileIdentity | undefined>()
  private readonly checklists = new Map<string, number>()
  private localPage = false
  private localCode = false
  private unknownScope = false
  private narrow = false
  private inspected = false
  private interacted = false
  private ranTests = false
  private tools = 0
  private modified = 0
  private sawFiles = 0
  private materialReads = 0
  private lastAction = 0
  private waiting = false

  constructor(private readonly cwd: string, imageInput: boolean, existing?: DeliveryCheck) {
    this.delivery = existing ?? new DeliveryCheck(cwd, imageInput)
    this.reuse = !!existing
  }

  get blocked(): boolean { return this.waiting || this.unresolved.size > 0 }
  get revision(): number { return this.lastAction }
  get outside(): boolean { return this.unknownScope }

  /** 同一批文件的待核验数。未完整回读、回读有误及合并冲突仍算待核验。 */
  remainingFiles(paths: ReadonlySet<string>): number {
    const pending = new Set<string>()
    for (const gap of this.delivery.gaps()) {
      const file = /^(?:file|incomplete|mismatch):(.+)$/s.exec(gap.key)?.[1]
      if (file && paths.has(file)) pending.add(file)
    }
    for (const file of paths) {
      const known = this.files.get(file)
      const checked = known ? known.stamp : this.readPromised.get(file)
      if (known?.issue || (checked && reviewFileStamp(this.cwd, file) !== checked)) pending.add(file)
    }
    return pending.size
  }

  current(options: readonly TabCandidate[]): boolean {
    for (const option of options) {
      if (!option.targets) continue
      for (const [file, target] of option.targets) {
        if (reviewFileStamp(this.cwd, file) !== target.stamp) return false
      }
    }
    return true
  }

  record(result: WorkResult, args: Record<string, unknown>): void {
    const { toolName, isError } = result
    const details = asRecord(result.details)
    if (['EnterPlanMode', 'ExitPlanMode', 'AskUserQuestion', 'proma_goal_update'].includes(toolName)) this.waiting = true
    if (!this.reuse) this.delivery.record(result, args)
    this.tools++
    if (isError) return
    if (toolName === 'TaskCreate' || toolName === 'TaskUpdate') {
      const task = asRecord(details?.task)
      if (toolName === 'TaskCreate' && Array.isArray(args.deliverables) && typeof task?.id === 'string') {
        for (const value of args.deliverables) {
          const file = evidencePath(this.cwd, value)
          if (localCopy(this.cwd, file)) this.promised.add(file)
        }
      }
      if (typeof task?.id === 'string' && typeof task.status === 'string') {
        if (task.status === 'blocked' || task.status === 'error') this.unresolved.add(task.id)
        else this.unresolved.delete(task.id)
      }
    }
    if (toolName === 'GenerateImage') {
      const file = evidencePath(this.cwd, details?.path)
      if (localCopy(this.cwd, file, true)) {
        this.images.set(file, reviewFileIdentity(this.cwd, file))
        this.lastAction++
      }
    }
    if (toolName === 'write' || toolName === 'edit' || toolName === 'read') {
      const file = evidencePath(this.cwd, args.path ?? args.file_path)
      if (!file) {
        if (toolName !== 'read') this.unknownScope = true
        return
      }
      if (toolName === 'read') {
        if (details?.truncation || details?.imageUnsupportedByModel || args.limit !== undefined || Number(args.offset) > 1) return
        this.sawFiles++
        const artifact = asRecord(details?.artifactCheck)
        if (artifact?.status !== 'incomplete' && artifact?.status !== 'mismatch') {
          const registered = this.promised.delete(file)
          if (registered) this.lastAction++
          if (registered || this.readPromised.has(file)) {
            const stamp = reviewFileStamp(this.cwd, file)
            if (stamp) this.readPromised.set(file, stamp)
          }
        }
        const prior = this.files.get(file)
        const progress = progressFile.test(basename(file)) && localCopy(this.cwd, file)
        if (!prior && !progress && !artifact && localCopy(this.cwd, file)) this.materialReads++
        if ((!prior && !progress) || artifact?.status === 'incomplete') return
        const text = contentText(result.content, !!artifact)
        if (text === undefined || text.length > 96 * 1024 || text.includes('\uFFFD')) return
        if (progress) {
          const open = openCheckCount(text)
          if (open) this.checklists.set(file, open)
          else this.checklists.delete(file)
        }
        if (!prior) return
        const current = inspectCopy(file, text, true)
        if (!prior.readBack || prior.issue !== current.issue) this.lastAction++
        // 回读可补全证据，不得将上次写入后被外部替换的文件重新认作自己的版本。
        current.stamp = prior.stamp
        current.displayName = prior.displayName
        if (artifact?.status === 'mismatch' && /\.(?:csv|tsv)$/i.test(file)) current.columns = columnIssue(artifact.columnDifference)
        this.files.set(file, current)
        return
      }
      this.modified++
      this.checklists.delete(file)
      this.lastAction++
      this.ranTests = false
      if (deliveryKind(file) === 'page' || /\.[cm]?[jt]sx?$/i.test(file)) {
        this.inspected = this.interacted = this.narrow = false
      }
      const kind = deliveryKind(file)
      if (!localCopy(this.cwd, file)) {
        if (kind !== 'file') this.unknownScope = true
        return
      }
      if (kind === 'page') this.localPage = true
      if (kind === 'source' || kind === 'page') this.localCode = true
      this.files.delete(file)
      if (this.files.size === 64) this.files.delete(this.files.keys().next().value!)
      const copy = inspectCopy(file, toolName === 'write' && typeof args.content === 'string' ? args.content : undefined, false)
      const identity = reviewFileIdentity(this.cwd, file)
      copy.stamp = identity?.stamp
      copy.displayName = identity?.displayName
      this.files.set(file, copy)
    }
    if ((toolName === 'bash' || toolName === 'powershell') && verificationCommand(args.command)?.kind === 'test'
      && !this.delivery.hasFailures && (!details?.exitCode || details.exitCode === 0)) {
      if (!this.ranTests) this.lastAction++
      this.ranTests = true
    }
    if (toolName === 'BrowserPreviewOpen' && !localCopy(this.cwd, evidencePath(this.cwd, args.path))) this.unknownScope = true
    if (!toolName.startsWith('Browser') || details?.ok === false || asRecord(details?.result)?.ok === false) return
    if (/^Browser(?:Click|Press|Act|Drag|Fill|SelectOption)$/.test(toolName)) this.interacted = true
    if (this.delivery.lastViewedPage && /^Browser(?:Observe|Screenshot|WaitFor|Extract|DomAction)$/.test(toolName)) {
      if (!this.inspected) this.lastAction++
      this.inspected = true
      const width = asRecord(details?.viewport)?.width ?? details?.viewportWidth
      if (typeof width === 'number' && width > 0 && width <= 760) this.narrow = true
    }
  }

  summary() {
    return {
      toolCalls: this.tools, writes: this.modified, completeReads: this.sawFiles,
      checkedCopies: [...this.files.values()].filter(f => f.readBack).length,
      observedTestRun: this.ranTests, observedLocalPage: this.inspected,
      observedNarrowViewport: this.narrow, attemptedInteraction: this.interacted,
    }
  }

  candidates(task: string, reply: string, reviewed: (key: string) => boolean): TabCandidate[] {
    if (this.blocked) return []
    const choices = new Map<TabCheck, TabCandidate>()
    const add = (key: TabCheck, automatic = false, gap?: WorkGap, suggestion?: string, file?: string): void => {
      const prior = choices.get(key)
      const copy = file ? this.files.get(file) : undefined
      const columns = key === 'mismatch' ? copy?.columns : undefined
      // TaskCreate 也能登记原有文件。它们可能没有 write 回执，在生成建议时记录版本，
      // 防止咨询期间换稿，同时不能用新读数掩盖本轮写入后发生的外部修改。
      const identity = copy ?? (file && this.promised.has(file)
        ? reviewFileIdentity(this.cwd, file)
        : file ? this.images.get(file) : undefined)
      const target = { stamp: identity?.stamp, displayName: identity?.displayName, columns, line: columns?.line ?? copy?.line }
      if (prior) {
        // 合并成同一条建议的交付物必须全部符合自动核对条件。
        prior.automatic &&= automatic
        if (!prior.automatic) prior.instruction = ''
        if (gap) prior.gapKeys.push(gap.key)
        if (file) {
          const targets = prior.targets ??= new Map<string, ReviewTarget>()
          targets.set(file, target)
          if (targets.size > 1) {
            const draft = describeBatch(key, targets.size, [...targets.values()].every(entry => !!entry.columns))
            if (draft) {
              prior.suggestion = draft
              if (prior.automatic) prior.instruction = '分别核对这批文件，只有原任务允许改动时才修正。' + draft
            }
          }
        }
        return
      }
      const detail = columns ? describeColumns(columns) : ''
      choices.set(key, {
        key, suggestion: suggestion ?? (columns
          ? detail + '对照原始记录找到漏填或错位的字段。先确认原因，再复验整表，不改原始数据。'
          : checkDraft(key, task, gap?.message)),
        automatic, gapKeys: gap ? [gap.key] : [],
        instruction: automatic ? detail + checkInstruction(key, task, gap) : '',
        ...(file && { targets: new Map([[file, target]]) }),
      })
    }
    // 先处理已从副本核实的具体问题，再看尚待收集的证据。原始写入请求不能证明文件内容。
    for (const [file, { issue, readBack, trailingComma }] of this.files) {
      if (!issue || !readBack || reviewed('mismatch:' + file)) continue
      add(issue, issue === 'invalidJson' || issue === 'conflict', undefined, trailingComma
        ? '刚回读的 JSON 在最后一个闭合括号前多了逗号。只修正这个位置，再解析同一份文件，核对字段和值有没有变化。'
        : undefined, file)
    }
    for (const gap of this.delivery.gaps()) {
      if (reviewed(gap.key)) continue
      const copy = gap.key.startsWith('mismatch:') ? this.files.get(gap.key.slice('mismatch:'.length)) : undefined
      const key = copy?.readBack && copy.issue === 'invalidJson' ? copy.issue : checkForGap(gap)
      // 页面缺口是版本序号，失败项用命令去重，均不含可直接检查的文件路径。
      // 只有本轮亲自见过对应的项目内改动，才允许自动检查。无来源的提示保留为草稿。
      const path = /^(?:source|file|mismatch|incomplete):(.+)$/s.exec(gap.key)?.[1]
      const automatic = path ? localCopy(this.cwd, path)
        : key === 'image' ? this.images.has(gap.key.slice('image:'.length))
        : gap.key.startsWith('["page"') ? this.localPage && !this.unknownScope
        : ['failed', 'empty', 'integration'].includes(key) && this.localCode && !this.unknownScope
      add(key, automatic, gap, undefined, path ?? (key === 'image' ? gap.key.slice('image:'.length) : undefined))
    }
    // 只有用户明确要看进度或本轮写过的清单才提供手动建议。清单不产生自动操作或新增授权。
    let open = 0
    for (const [file, count] of this.checklists) {
      if (this.files.has(file) || progressRequest.test(task)) open += count
    }
    if (open && !/(?:未勾选|未打勾|已逐项核对|没有遗漏|待确认|仍有 \d+ 项)/.test(reply)) {
      add('checklist', false, undefined, checklistDraft(open))
    }
    if (this.inspected && !this.delivery.hasPendingPages) {
      if (!this.narrow && /窄屏|小屏|移动端|手机端|响应式|窄窗|responsive|mobile/i.test(task)
        && !/(?:已|实测).{0,15}(?:窄窗|窄屏|移动端|小屏|手机端)/.test(reply)) add('narrow')
      if (!this.interacted && [...this.files.values()].some(f => f.interactive)) add('interaction')
    }
    // 纯问答或只读过项目内参考资料的讨论可以有后续。已完成的写入、检查和清单核对不回落到泛化建议。
    if (!choices.size && this.tools === this.materialReads) {
      const followUp = conversationDraft(task, reply)
      if (followUp) add(followUp.key, false, undefined, followUp.suggestion)
    }
    return [...choices.values()].slice(0, 5)
  }
}
