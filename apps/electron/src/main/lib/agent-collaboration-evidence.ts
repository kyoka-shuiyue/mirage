import { createHash, randomUUID } from 'node:crypto'
import { normalize, resolve } from 'node:path'
import type { SDKAssistantMessage, SDKUserMessage } from '@proma/shared'
import { deliveryKind, isFocusedTest, isTestSource, VerificationHistory, verificationCommand, type VerificationCommand } from './agent-verification-command'
import { hasImageContent } from './adapters/pi-delivery-check'
import { PageEvidence } from './adapters/pi-page-evidence'

/** 只描述本轮看到的工具行为。检查次数包含报错，不能据此判定交付是否合格。 */
export interface DelegationWorkEvidence {
  writes: number
  failedWrites: number
  sourceWrites: number
  pageWrites: number
  commandsAfterWrite: number
  readsAfterWrite: number
  readbacksAfterWrite: number
  checksAfterWrite: number
  buildsAfterWrite: number
  browserChecksAfterWrite: number
  /** 末次写入后未复验成功的命令数和浏览器报错数。与 unresolvedChecks 有重叠，不能相加。 */
  failedChecksAfterWrite: number
  /** 按各自最后一次写入算，未完整回读的非源码、非页面文件数。0 表示这些文件已全部回读。 */
  unreadFiles?: number
  /** 本轮失败或空跑且未见同命令成功复验的检查数，包含写入之前的失败。 */
  unresolvedChecks?: number
  /** 仅见局部用例通过时，尚未见宽范围测试的不同实现文件数，至少两个。 */
  focusedOnly?: number
}

type Action = 'write' | 'read' | 'command' | 'browser' | 'act' | 'navigation'
interface PendingCall {
  action: Action
  writesAtCall: number
  file?: string
  partial?: boolean
  check?: VerificationCommand
  checkStarted?: number
  browser?: { toolName: string; args: Record<string, unknown> }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

// 仅限当次调用在主进程与本地 Pi 之间匹配。不会进入公开的 workEvidence、content 或 details。
const privateKeys = new WeakMap<object, string[]>()

function normalizedPath(file: string): string {
  const path = normalize(file)
  return process.platform === 'win32' ? path.toLowerCase() : path
}

export function readbackKey(file: string): string {
  return createHash('sha256').update(normalizedPath(file)).digest('hex')
}

// 页面与文件回读分开匹配。只改样式或 SVG 时没有可推断的 HTML 入口。
export const PAGE_ASSETS = 'page:assets'
export const PAGE_CHECKED = 'page:checked'
export function pageReadbackKey(file: string): string {
  return 'page:' + readbackKey(file)
}

export function delegationReadbacks(payload: unknown): Record<string, string[]> | undefined {
  const data = asRecord(payload)
  const items = Array.isArray(data?.delegations) ? data.delegations : [data?.delegation]
  const pairs: [string, string[]][] = []
  for (const item of items) {
    const row = asRecord(item)
    const evidence = asRecord(row?.workEvidence)
    const keys = evidence && privateKeys.get(evidence)
    if (typeof row?.delegationId === 'string' && keys?.length) pairs.push([row.delegationId, keys])
  }
  return pairs.length ? Object.fromEntries(pairs) : undefined
}

/** 没有子会话 cwd 时不猜测相对和绝对路径的映射。只在本轮内存中比对，不访问磁盘。 */
function fileKey(input: unknown): string | undefined {
  const args = asRecord(input)
  const path = args?.path ?? args?.file_path
  if (typeof path !== 'string' || !path.trim()) return
  return normalizedPath(path)
}

// SDK 消息没有子会话 cwd。只给相对路径一个独立的内存根，不能把它当作父进程的工作目录。
const pageBase = resolve('/', randomUUID())

/** Pi 经 pi-message-adapter 转换后的内置工具名。 */
function actionFor(name: unknown): Action | undefined {
  switch (name) {
    case 'Write': case 'Edit': case 'MultiEdit': return 'write'
    case 'Read': return 'read'
    case 'Bash': case 'PowerShell': return 'command'
    case 'BrowserObserve': case 'BrowserScreenshot': case 'BrowserExtract': case 'BrowserWaitFor': return 'browser'
    case 'BrowserAct': return 'act'
  }
}

function emptyAfterWrite() {
  return {
    commandsAfterWrite: 0, readsAfterWrite: 0, readbacksAfterWrite: 0, checksAfterWrite: 0,
    buildsAfterWrite: 0, browserChecksAfterWrite: 0, failedChecksAfterWrite: 0,
  }
}

/** 调用方按委派 UUID 划定范围。只接收该轮主线的完整 SDK 消息，按调用 ID 配对一次。 */
export class DelegationEvidenceCollector {
  private readonly calls = new Map<string, PendingCall | undefined>()
  private readonly written = new Map<string, number>()
  private unread?: Set<string>
  private readonly pages = new PageEvidence(pageBase)
  private readonly pageFiles = new Map<string, string>()
  private readonly modules = new Set<string>()
  private focused = false
  // 命令和调用 ID 只留在收集器里。复验必须在对应的失败结果之后发起。
  private readonly checks = new VerificationHistory()
  private revisionAtWrite = 0
  private readonly counts: DelegationWorkEvidence = {
    writes: 0, failedWrites: 0, sourceWrites: 0, pageWrites: 0, ...emptyAfterWrite(),
  }

  recordCalls(message: SDKAssistantMessage): void {
    const blocks = message.message?.content
    if (!Array.isArray(blocks)) return
    for (const block of blocks) {
      if (block?.type !== 'tool_use' || typeof block.id !== 'string' || !block.id.trim()) continue
      // 已消费的 ID 不能重新配对，尚未返回却重复出现的 ID 无法证明归属。
      if (this.calls.has(block.id)) {
        this.calls.set(block.id, undefined)
        continue
      }
      const args = asRecord(block.input)
      const browser = typeof block.name === 'string' && block.name.startsWith('Browser')
        ? { toolName: block.name, args: {
            path: args?.path, tabId: args?.tabId, kind: args?.kind, action: args?.action,
            canvasDirection: args?.canvasDirection, canvasWheel: args?.canvasWheel,
          } } : undefined
      const action = actionFor(block.name) ?? (browser ? 'navigation' : undefined)
      const file = action === 'write' || action === 'read' ? fileKey(block.input) : undefined
      const partial = action === 'read' && (args?.limit !== undefined || (args?.offset !== undefined && args.offset !== 1))
      const check = action === 'command' ? verificationCommand(args?.command) : undefined
      this.calls.set(block.id, action && {
        action, writesAtCall: this.counts.writes, file, partial, check, browser, checkStarted: check && this.checks.revision,
      })
    }
  }

  private recordWrite(file?: string): void {
    const counts = this.counts
    counts.writes++
    Object.assign(counts, emptyAfterWrite())
    this.revisionAtWrite = this.checks.revision
    if (!file) return
    this.written.set(file, counts.writes)
    const kind = deliveryKind(file)
    if (kind === 'file') {
      this.unread ??= new Set<string>()
      this.unread.add(file)
    }
    if (kind === 'page') {
      counts.pageWrites++
      const resolved = normalizedPath(resolve(pageBase, file))
      this.pages.write(resolved)
      if (/\.html?$/i.test(file)) this.pageFiles.set(resolved, file)
    }
    if (kind === 'source') {
      counts.sourceWrites++
      this.focused = false
      if (!isTestSource(file)) this.modules.add(file)
    }
  }

  recordResults(message: SDKUserMessage): void {
    const blocks = message.message?.content
    if (!Array.isArray(blocks)) return
    // Pi 的 details 属于单次调用。旧 SDK 合并多项时只采用各块自己的错误标记。
    const details = blocks.length === 1 ? asRecord(message.tool_use_result) : undefined
    for (const block of blocks) {
      if (block?.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue
      const call = this.calls.get(block.tool_use_id)
      if (!call) continue
      this.calls.set(block.tool_use_id, undefined)
      if (block.is_error !== undefined && typeof block.is_error !== 'boolean') continue
      const { action, writesAtCall, file, check } = call
      const counts = this.counts
      if (action === 'write') {
        if (block.is_error) counts.failedWrites++
        else this.recordWrite(file)
        continue
      }
      // 同批调用可能并行，收到写入结果之后才发起的检查才有明确的先后关系。
      const afterWrite = writesAtCall > 0 && writesAtCall === counts.writes
      if (action === 'read') {
        if (block.is_error) continue
        if (afterWrite) counts.readsAfterWrite++
        const status = asRecord(details?.artifactCheck)?.status
        if (!file || call.partial || details?.truncation || details?.imageUnsupportedByModel
          || status === 'mismatch' || status === 'incomplete') continue
        const lastWrite = this.written.get(file)
        if (lastWrite === undefined || writesAtCall < lastWrite) continue
        this.unread?.delete(file)
        if (afterWrite) counts.readbacksAfterWrite++
        continue
      }
      if (action === 'command') {
        if (afterWrite) counts.commandsAfterWrite++
        if (!check) continue
        if (afterWrite) {
          counts.checksAfterWrite++
          if (check.kind === 'build') counts.buildsAfterWrite++
        }
        const failed = !!block.is_error || (typeof details?.exitCode === 'number' && details.exitCode !== 0)
        const sameRevision = writesAtCall === counts.writes
        if (!this.checks.record(check, failed, block.content, sameRevision ? call.checkStarted : -1)) continue
        if (!sameRevision) continue
        if (check.kind === 'test') {
          this.focused = isFocusedTest(check.key)
          if (!this.focused) this.modules.clear()
        }
        continue
      }
      if (call.browser && writesAtCall === counts.writes && details && !details.imageUnsupportedByModel) {
        const { toolName, args } = call.browser
        if (toolName !== 'BrowserScreenshot' || hasImageContent(block.content)) {
          this.pages.record({ toolName, details, isError: block.is_error, visibleImage: toolName === 'BrowserScreenshot' }, args)
        }
      }
      if (!afterWrite || action === 'navigation') continue
      const wait = asRecord(details?.wait)?.matched
      if (action === 'act' && typeof wait !== 'boolean') continue
      counts.browserChecksAfterWrite++
      counts.checksAfterWrite++
      if (block.is_error || details?.ok === false || asRecord(details?.result)?.ok === false
        || details?.matched === false || wait === false) counts.failedChecksAfterWrite++
    }
  }

  summary(): DelegationWorkEvidence | undefined {
    if (!this.counts.writes && !this.counts.failedWrites && !this.checks.failures.size) return
    const failedAfterWrite = this.counts.writes
      ? [...this.checks.failures.values()].filter(item => item.at > this.revisionAtWrite).length : 0
    const evidence: DelegationWorkEvidence = {
      ...this.counts,
      failedChecksAfterWrite: this.counts.failedChecksAfterWrite + failedAfterWrite,
      ...(this.unread && { unreadFiles: this.unread.size }),
      ...(this.checks.failures.size > 0 && { unresolvedChecks: this.checks.failures.size }),
      ...(this.focused && this.modules.size > 1 && { focusedOnly: this.modules.size }),
    }
    const keys = this.unread ? [...this.unread].slice(0, 64).map(readbackKey) : []
    if (this.counts.pageWrites) {
      if (!this.pages.hasPending()) keys.push(PAGE_CHECKED)
      else if (!this.pageFiles.size) keys.push(PAGE_ASSETS)
      else {
        // 末次查看后只改了样式，仍以本轮 HTML 入口为准。只传原始路径的摘要。
        const pending = this.pages.pendingFiles()
        for (const path of pending.length ? pending : this.pageFiles.keys()) keys.push(pageReadbackKey(this.pageFiles.get(path)!))
      }
    }
    if (keys.length) privateKeys.set(evidence, keys)
    return evidence
  }
}
