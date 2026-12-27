import { PAGE_ASSETS, PAGE_CHECKED, pageReadbackKey, readbackKey } from '../agent-collaboration-evidence'
import { asRecord, type DeliveryCheck, type Inspection, type WorkGap } from './pi-delivery-check'

interface Review {
  run: boolean
  view: boolean
  unread: number
  keys?: Set<string>
  pageKeys?: Set<string>
  issue?: WorkGap
}

type Data = Record<string, unknown>

// 只作请求内的匹配键。任务文字相同的实现、复核或不同模型，不能互相代替。
function dispatchKey(item: unknown): string | undefined {
  const row = asRecord(item)
  if (!row || typeof row.task !== 'string') return
  return JSON.stringify([row.task.trim(), row.role, row.channelId, row.modelId, row.expectedOutput])
}

/** 只跟踪本请求主动派发的工作，旧会话的列表与缓存重放不重开新工作。 */
export class DelegationCheck {
  readonly pending = new Map<string, number>()
  // 提前返回首项只为了提前验收。其它分区仍是本次运行必须收取的工作。
  private readonly required = new Set<string>()
  private readonly latest = new Map<string, number>()
  private readonly blocked = new Set<string>()
  private readonly failedStarts = new Map<string, number>()
  private readonly reviews = new Map<string, Review>()
  private readonly failures = new Map<string, WorkGap>()

  constructor(private readonly delivery?: DeliveryCheck, private readonly onWrite?: () => void) {}

  get paused(): boolean { return this.blocked.size > 0 }
  get requiredCount(): number { return this.required.size }
  get hasFailures(): boolean { return this.failures.size > 0 || this.failedStarts.size > 0 }
  get needsMerge(): boolean { return this.reviews.size > 1 }

  reset(): void {
    // 普通插话不会终止子任务。只保留尚在运行的必收 ID 与代次，不沿用旧任务正文或验收意见。
    for (const id of this.latest.keys()) {
      if (this.required.has(id)) continue
      this.latest.delete(id)
      this.pending.delete(id)
      this.blocked.delete(id)
    }
    this.failedStarts.clear()
    this.reviews.clear()
    this.failures.clear()
  }

  private trackDispatch(action: string, details: Data, args: Data): void {
    const batch = action === 'delegate_agents'
    const rows = batch && Array.isArray(args.items) ? args.items : [args]
    const failed = new Set(Array.isArray(details.failures) ? details.failures.map(row => asRecord(row)?.index) : [])
    const missing = new Map<string, number>()
    for (const [index, row] of rows.entries()) {
      const key = dispatchKey(row)
      if (!key) continue
      if (failed.has(index)) {
        missing.set(key, (missing.get(key) ?? 0) + 1)
      } else if (batch || details.delegation) {
        const left = (this.failedStarts.get(key) ?? 0) - 1
        if (left > 0) this.failedStarts.set(key, left)
        else this.failedStarts.delete(key)
      }
    }
    // 本批成功只能补以前的缺口，不能冲掉同一批里另一个同名任务的失败。
    for (const [key, count] of missing) this.failedStarts.set(key, Math.max(count, this.failedStarts.get(key) ?? 0))
    if (failed.size && !missing.size) this.failedStarts.set('', failed.size)
  }

  record(action: string, details: Data, args: Data, readbacks?: Data): void {
    const dispatched = action === 'delegate_agent' || action === 'delegate_agents'
    if (dispatched) this.trackDispatch(action, details, args)
    const started = dispatched || action === 'continue_delegation'
    const partial = details.mode === 'any' && details.status === 'completed'
      && typeof details.succeededCount === 'number'
      && details.succeededCount >= (typeof details.minCompleted === 'number' ? details.minCompleted : 1)
    const items = Array.isArray(details.delegations) ? details.delegations
      : Array.isArray(details.results) ? details.results.map(item => asRecord(item)?.delegation)
      : [details.delegation]
    for (const item of items) {
      const child = asRecord(item)
      const id = child?.delegationId
      if (typeof id !== 'string' || !child || (!started && !this.pending.has(id))) continue
      const prior = this.latest.get(id)
      const at = typeof child.startedAt === 'number' ? child.startedAt : prior ?? 0
      if (prior !== undefined && (at < prior || (at === prior && !this.pending.has(id)))) continue
      this.latest.set(id, at)
      if (started) {
        this.reviews.delete(id)
        this.failures.delete(id)
      }
      const stopped = action.startsWith('stop_delegation')
      if (dispatched && details.mode === 'first' && child.status === 'running') this.required.add(id)
      const optional = partial && !this.required.has(id)
      if (child.status === 'running' && !optional && !stopped) {
        this.pending.set(id, at)
        if (Array.isArray(child.pendingBlockedEvents) && child.pendingBlockedEvents.length) this.blocked.add(id)
        else this.blocked.delete(id)
        continue
      }
      this.pending.delete(id)
      this.blocked.delete(id)
      this.required.delete(id)
      if (stopped) continue
      if (child.status === 'completed') {
        const evidence = asRecord(child.workEvidence)
        if (this.delivery && evidence) this.review(id, at, evidence, readbacks?.[id])
      } else if (!optional && (child.status === 'failed' || child.status === 'interrupted')) {
        this.failures.set(id, {
          key: 'failed-' + id + '-' + at,
          message: '有委派失败或中断。核对哪些工作已生效，区分可修复项和外部阻塞，不要重复已完成的操作。',
        })
      }
    }
  }

  private review(id: string, at: number, evidence: Data, keys: unknown): void {
    if (Number(evidence.writes) > 0) this.onWrite?.()
    const source = Number(evidence.sourceWrites) || 0
    const page = Number(evidence.pageWrites) || 0
    const browser = Number(evidence.browserChecksAfterWrite) || 0
    const ran = (Number(evidence.checksAfterWrite) || 0) > browser + (Number(evidence.buildsAfterWrite) || 0)
    const failed = evidence.unresolvedChecks || evidence.failedChecksAfterWrite || evidence.failedWrites
    const hasFiles = Number(evidence.writes) > source + page
    const unread = typeof evidence.unreadFiles === 'number' ? evidence.unreadFiles : Number(hasFiles && !evidence.readbacksAfterWrite)
    const indexes = Array.isArray(keys) ? keys.filter((key): key is string => typeof key === 'string') : []
    const fileKeys = indexes.filter(k => !k.startsWith('page:'))
    const pageKeys = new Set(indexes.filter(k => k.startsWith('page:')))
    const checked = pageKeys.delete(PAGE_CHECKED)
    // 旧回执只报告检查次数。新回执即使看过别的页面，也以未验证的具体入口为准。
    const view = page > 0 && (pageKeys.size > 0 || (!checked && !browser))
    const unchecked = (source && !ran) || view || unread
    if (source || page) this.delivery?.noteCodeChange(source ? 'child-' + id : undefined)
    const key = 'inspect-' + id + '-' + at
    // 子会话只有统计数字，父会话偶然成功的一次测试不能证明报错的原用例通过。
    if (failed) this.failures.set(id, {
      key, message: '子任务出现过写入或检查错误。核对修正后的实际结果，不能凭 completed 判断交付成功。',
    })
    const review: Review = { run: source > 0, view, unread }
    if (fileKeys.length) review.keys = new Set(fileKeys)
    if (pageKeys.size) review.pageKeys = pageKeys
    if (!failed && (unchecked || evidence.focusedOnly)) {
      review.issue = {
        key,
        message: evidence.focusedOnly
          ? '子任务改过多个模块，只看到局部测试。优先核对实际入口与最终输出之间的交接。'
          : '子任务写入后没有明确的运行检查或成品回读。先核对交付入口，已有等效证据可直接复用。',
      }
    }
    if (review.run || review.view || review.unread) this.reviews.set(id, review)
  }

  inspect(inspection: Inspection, page?: { file: string; local: string }): void {
    for (const [id, item] of this.reviews) {
      if (typeof inspection === 'object') {
        if (!item.unread) continue
        // 新回执按具体路径匹配。老记录缺索引时，只承认父会话明确登记的交付副本。
        if (item.keys) {
          if (!item.keys.delete(readbackKey(inspection.file)) && !item.keys.delete(readbackKey(inspection.local))) continue
        } else if (!inspection.registered) continue
        item.unread--
      } else if (inspection === 'view') {
        // 缺失索引时无法证明归属。仅明确标记的样式或 SVG 改动可共用一次有效页面观察。
        if (!item.view || !page?.file || !item.pageKeys) continue
        const absolute = item.pageKeys.delete(pageReadbackKey(page.file))
        const local = page.local && item.pageKeys.delete(pageReadbackKey(page.local))
        if (!absolute && !local && !item.pageKeys.delete(PAGE_ASSETS)) continue
        item.view = item.pageKeys.size > 0
      } else {
        if (!item.run) continue
        item.run = false
      }
      if (!item.run && !item.view && !item.unread) this.reviews.delete(id)
      // 一次贯通测试可覆盖多项源码。回读与页面观察只对应一份成果。
      if (inspection !== 'run') break
    }
  }

  gaps(): WorkGap[] {
    const gaps = [...this.failures.values()]
    for (const item of this.reviews.values()) if (item.issue) gaps.push(item.issue)
    if (this.failedStarts.size) gaps.push({
      key: 'dispatch',
      message: '批量派发有未启动项。按 failures 核对遗漏，只补仍需执行的部分。单独调用 wait_for_delegations 时，allSucceeded 仅涵盖等待的 ID。',
    })
    return gaps
  }
}
