import { relative } from 'node:path'
import { deliveryKind, isFocusedTest, isTestSource, verificationCommand, VerificationHistory } from '../agent-verification-command'
import { ArtifactVerifier, evidencePath } from './pi-artifact-check'
import { PageEvidence } from './pi-page-evidence'

export interface WorkResult {
  toolName: string
  details?: unknown
  content?: unknown
  isError?: boolean
  mirageReadbacks?: unknown
}

export type Inspection = 'run' | 'view' | { file: string; local: string; registered: boolean }

export interface WorkGap {
  /** 只做本次运行内的去重键，可能包含原路径或命令，绝不能用作提示。 */
  key: string
  message: string
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export function hasImageContent(content: unknown): boolean {
  return Array.isArray(content) && content.some(block => {
    const item = asRecord(block)
    return item?.type === 'image' && typeof item.data === 'string' && item.data.length > 0
  })
}

const browserChecks = new Set(['BrowserObserve', 'BrowserScreenshot', 'BrowserExtract', 'BrowserWaitFor', 'BrowserAct'])

/** 只记录工具所能证明的行为。单元测试不代替页面实测，一项成功也不能抹掉另一项失败。 */
export class DeliveryCheck {
  readonly verifier: ArtifactVerifier
  private readonly pages: PageEvidence
  private readonly pending = new Map<string, 'file' | 'image' | 'mismatch' | 'incomplete'>()
  private readonly inspectedOutputs = new Set<string>()
  private readonly sources = new Set<string>()
  private readonly modules = new Set<string>()
  private readonly checks = new VerificationHistory()
  private readonly promised = new Map<string, Set<string>>()
  private hasCode = false
  private built = false
  private focused = false

  constructor(private readonly cwd: string, private readonly imageInput = true) {
    this.verifier = new ArtifactVerifier(cwd)
    this.pages = new PageEvidence(cwd)
  }

  get hasFailures(): boolean {
    return this.checks.failures.size > 0 || this.pages.hasFailures
      || [...this.pending.values()].some(item => item === 'mismatch' || item === 'incomplete')
  }

  get lastViewedPage(): string | undefined { return this.pages.lastViewed }
  get hasPendingPages(): boolean { return this.pages.hasPending() }
  get stalePreview(): boolean { return this.pages.stalePreview }

  reset(): void {
    this.pending.clear()
    this.inspectedOutputs.clear()
    this.sources.clear()
    this.modules.clear()
    this.checks.reset()
    this.promised.clear()
    this.pages.reset()
    this.verifier.reset()
    this.hasCode = this.built = this.focused = false
  }

  noteCodeChange(sourceId?: string): void {
    this.hasCode = true
    this.focused = this.built = false
    if (sourceId) this.modules.add(sourceId)
  }

  /** 返回父会话在收取子任务之后是否真的看过结果或运行了检查。只用作提示线索。 */
  record(result: WorkResult, args: Record<string, unknown>): Inspection | undefined {
    const { toolName, isError } = result
    const details = asRecord(result.details)
    if ((toolName === 'TaskCreate' || toolName === 'TaskUpdate') && !isError) {
      const task = asRecord(details?.task)
      if (typeof task?.id !== 'string') return
      if (task.status === 'deleted' || task.status === 'cancelled') this.promised.delete(task.id)
      else if (toolName === 'TaskCreate' && Array.isArray(args.deliverables)) {
        const files = new Set<string>()
        for (const path of args.deliverables) {
          const target = evidencePath(this.cwd, path)
          if (target && deliveryKind(target) === 'file') {
            files.add(target)
            this.verifier.track(target)
          }
        }
        if (files.size) this.promised.set(task.id, files)
      }
      return
    }
    if (toolName.startsWith('Browser')) {
      if (toolName === 'BrowserScreenshot' && (!this.imageInput || details?.imageUnsupportedByModel
        || (result.content !== undefined && !hasImageContent(result.content)))) return
      const observed = this.pages.record({
        ...result, visibleImage: toolName === 'BrowserScreenshot' && hasImageContent(result.content),
      }, args)
      return observed && browserChecks.has(toolName) ? 'view' : undefined
    }
    if (toolName === 'bash' || toolName === 'powershell') {
      const command = verificationCommand(args.command)
      if (!command) return
      const failed = !!isError || (typeof details?.exitCode === 'number' && details.exitCode !== 0)
      if (!this.checks.record(command, failed, result.content)) return
      if (command.kind === 'build') {
        this.built = true
        return
      }
      const focused = isFocusedTest(command.key)
      this.focused = focused && this.modules.size > 1
      if (this.focused) return
      if (!focused) this.modules.clear()
      this.sources.clear()
      return 'run'
    }
    if (isError) return
    const raw = toolName === 'GenerateImage' ? details?.path : args.path ?? args.file_path ?? args.imagePath ?? args.planFile
    const file = evidencePath(this.cwd, raw)
    if (toolName === 'write' || toolName === 'edit') {
      const kind = deliveryKind(file)
      if (/\.(?:[cm]?[jt]sx?|vue|svelte|glsl|frag|vert)$/i.test(file) && !isTestSource(file)) this.pages.changeScript()
      if (kind !== 'file') {
        this.noteCodeChange(kind === 'source' && !isTestSource(file) ? file : undefined)
        if (kind === 'page') this.pages.write(file)
        else this.sources.add(file)
      } else {
        this.pending.set(file, 'file')
        this.verifier.track(file, true)
      }
    } else if (toolName === 'GenerateImage') {
      if (details?.review !== 'image-attached' && details?.review !== 'vision-relay') this.pending.set(file, 'image')
      else this.pending.delete(file)
    } else if (file && toolName === 'VisionRelay' && details?.ok === true) {
      if (this.pending.get(file) === 'image') this.pending.delete(file)
      return { file, local: relative(this.cwd, file), registered: false }
    } else if (file && toolName === 'read') {
      if (this.pending.get(file) === 'image') {
        if (details?.imageUnsupportedByModel || !hasImageContent(result.content)) return
      }
      const targets = [...this.promised.values()]
      const related = targets.some(paths => paths.has(file))
      const output = related || this.pending.has(file) || this.inspectedOutputs.has(file)
      const status = asRecord(details?.artifactCheck)?.status
      if (status === 'mismatch' || status === 'incomplete') {
        // 对源材料主动做检查时，发现异常本身可能就是用户要的结果。不得把它当作需要改写的交付件。
        if (output) this.pending.set(file, status)
        return
      }
      if (this.pending.get(file) === 'mismatch' && status !== 'matched') return
      if (details?.imageUnsupportedByModel || details?.truncation || (typeof args.offset === 'number' && args.offset > 1) || args.limit !== undefined) {
        return
      }
      for (const paths of targets) paths.delete(file)
      if (output) this.inspectedOutputs.add(file)
      this.pending.delete(file)
      return deliveryKind(file) === 'file' ? { file, local: relative(this.cwd, file), registered: related } : undefined
    } else if (toolName === 'ExitPlanMode' && details?.approved === true && file && this.pending.get(file) === 'file') {
      this.pending.delete(file)
    }
    return
  }

  gaps(): WorkGap[] {
    const gaps: WorkGap[] = []
    for (const files of this.promised.values()) {
      for (const file of files) {
        if (!this.pending.has(file)) gaps.push({
          key: 'file:' + file,
          message: '任务登记过的交付副本还有未核对项。按 TaskCreate 的 deliverables 逐项对照，先查实际成果再补漏，不要重做已有文件。',
        })
      }
    }
    if (this.hasCode) {
      for (const [key, { issue }] of this.checks.failures) gaps.push({
        key: issue + ':' + key,
        message: issue === 'empty'
          ? '有命令正常退出却没有跑到测试。核对筛选条件，确认用例真的执行过。已有等效证据就复用。'
          : '有检查报错，未见同项复验。核对失败用例与最新结果，其他测试或构建成功不能抵消它。已有等效证据就复用。',
      })
    }
    const fileHints = {
      mismatch: '交付副本与核对条件不符。按工具指出的首个差异查原因，修正后对同一副本复验，不要放宽原要求。',
      incomplete: '文件核对只得到局部或不支持的内容。改用能覆盖交付副本的方法，不能核实就标明范围。',
      image: '图片缺少可见的核验结果。已有图片优先查看，不能查看就说明，别重复生图。',
      file: '最近写入的成品没有对应的回读。按原始要求核对交付副本中的关键内容。',
    }
    for (const [file, kind] of this.pending) gaps.push({ key: kind + ':' + file, message: fileHints[kind] })
    if (this.focused) {
      gaps.push({
        key: 'integration',
        message: '多个模块有改动，目前只看到局部测试。用同一份真实输入从入口走到最终输出，核对交接处有无丢失、错配或重复。已有贯通用例就复用，不必重跑全部测试。',
      })
    } else if (this.sources.size && !this.checks.failures.size) {
      const message = this.built
        ? '已有构建或静态检查。如果还不能说明实际行为，优先从用户入口复现原问题，不重复构建。'
        : '改过代码，尚未看到运行检查。优先复现原问题或做一项能区分修复前后的测试。'
      for (const file of this.sources) gaps.push({ key: 'source:' + file, message })
    }
    const page = this.pages.gap()
    if (page) gaps.push(page)
    return gaps
  }
}
