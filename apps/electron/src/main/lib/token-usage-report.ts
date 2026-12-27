/** 设置页的只读用量扫描。无回执的历史消息不估算，文件时间只用于旧记录的日期回退。 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type {
  TokenModelPrice, TokenUsageBaseline, TokenUsageBreakdown, TokenUsageDailyPoint, TokenUsageFamily,
  TokenUsageModelRow, TokenUsageRange, TokenUsageRanking, TokenUsageReport, TokenUsageSessionRow,
} from '@proma/shared'
import { MODEL_PRICING_VERSION } from './model-pricing'
import { effectiveModelPrice, readTokenModelPrices } from './token-model-prices'
import { isTabReviewUsageMessage } from './tab-review-usage'

type Buckets = Pick<TokenUsageBreakdown, 'input' | 'output' | 'cacheRead' | 'cacheWrite'>
export interface UsageRecord extends Buckets {
  t: number
  model: string
  provider?: string
  session: string
  kind: 'agent' | 'chat'
  requestId?: string
  estimatedTime?: boolean
  sourceSession?: string
  /** 旧 result 的复核用量已写入运行汇总，新独立回执只存于 JSONL。 */
  tabReviewSource?: 'result' | 'standalone'
}

export interface SessionInfo {
  title: string
  parentSessionId?: string
  rootSessionId?: string
  createdAt?: number
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function toMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value < 1e12 ? value * 1000 : value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

function sumOf(b: Buckets): number {
  return b.input + b.output + b.cacheRead + b.cacheWrite
}

function empty(): TokenUsageBreakdown {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
}

function add(target: TokenUsageBreakdown, b: Buckets): void {
  target.input += b.input
  target.output += b.output
  target.cacheRead += b.cacheRead
  target.cacheWrite += b.cacheWrite
  target.total += sumOf(b)
}

/** 同一个消息的流式快照取回执最完整的一条。Chat 的工具续接每个请求有自己的时间和四项用量。 */
export function parseSessionUsage(text: string, session: string, kind: UsageRecord['kind'], fallbackTime: number): UsageRecord[] {
  const ids = new Map<string, UsageRecord>()
  const anonymous: UsageRecord[] = []
  function keep(r: UsageRecord): void {
    if (!sumOf(r)) return
    if (!r.requestId) { anonymous.push(r); return }
    const prev = ids.get(r.requestId)
    const best = prev && sumOf(prev) >= sumOf(r) ? prev : r
    // 同一回执若同时存在于两种格式，旧汇总已经包含它，不受两行先后顺序影响。
    if (prev?.tabReviewSource === 'result' || r.tabReviewSource === 'result') best.tabReviewSource = 'result'
    ids.set(r.requestId, best)
  }
  for (const line of text.split('\n')) {
    if (!line.includes('"usage"') && !line.includes('"tokenUsage"') && !line.includes('"_tabReviewUsage"')) continue
    let row: Record<string, unknown>
    try { row = JSON.parse(line) as Record<string, unknown> } catch { continue }
    if (!row || typeof row !== 'object') continue
    if (kind === 'chat' && row.role === 'assistant' && Array.isArray(row.tokenUsage)) {
      for (const [index, part] of row.tokenUsage.entries()) {
        if (!part || typeof part !== 'object') continue
        const t = toMs(part.at) || toMs(row.createdAt)
        keep({ t: t || fallbackTime, estimatedTime: !t, model: typeof row.model === 'string' ? row.model : '未知模型',
          session, kind, requestId: typeof row.id === 'string' ? row.id + '/' + index : undefined,
          input: num(part.input), output: num(part.output), cacheRead: num(part.cacheRead), cacheWrite: num(part.cacheWrite) })
      }
      continue
    }
    const standaloneTabReview = isTabReviewUsageMessage(row)
    if (kind === 'agent' && (row.type === 'result' || standaloneTabReview) && Array.isArray(row._tabReviewUsage)) {
      for (const part of row._tabReviewUsage) {
        if (!part || typeof part.id !== 'string' || !part.id || typeof part.modelId !== 'string' || !part.modelId) continue
        const t = toMs(part.timestamp) || toMs(row._createdAt)
        keep({ t: t || fallbackTime, estimatedTime: !t, session, kind, model: part.modelId, requestId: 'tab-review:' + part.id,
          tabReviewSource: standaloneTabReview ? 'standalone' : 'result',
          sourceSession: typeof row.session_id === 'string' ? row.session_id : undefined,
          input: num(part.input), output: num(part.output), cacheRead: num(part.cacheRead), cacheWrite: num(part.cacheWrite) })
      }
    }
    if (row.type !== 'assistant') continue
    const message = row.message as { usage?: Record<string, unknown>; model?: unknown; id?: unknown } | undefined
    const u = message?.usage
    if (!u) continue
    const t = toMs(row._createdAt) || toMs(row.timestamp)
    keep({
      t: t || fallbackTime, estimatedTime: !t, session, kind,
      requestId: (typeof row.uuid === 'string' && row.uuid) || (typeof message.id === 'string' && message.id) || undefined,
      sourceSession: typeof row.session_id === 'string' ? row.session_id : undefined,
      model: (typeof row._channelModelId === 'string' && row._channelModelId) || (typeof message.model === 'string' && message.model) || '未知模型',
      provider: typeof row._channelProvider === 'string' ? row._channelProvider : undefined,
      input: num(u.input_tokens), output: num(u.output_tokens), cacheRead: num(u.cache_read_input_tokens), cacheWrite: num(u.cache_creation_input_tokens),
    })
  }
  return [...ids.values(), ...anonymous]
}

/** 分支会话可能逐字复制了历史。仅在调用标识、真实时间、型号都相同时去重。 */
export function deduplicateHistory(records: UsageRecord[], sessions: Record<string, SessionInfo>): UsageRecord[] {
  const unique = new Map<string, UsageRecord>()
  const withoutIdentity: UsageRecord[] = []
  for (const r of records) {
    if (!r.requestId || r.estimatedTime) { withoutIdentity.push(r); continue }
    const key = JSON.stringify([r.kind, r.requestId, r.t, r.model])
    const other = unique.get(key)
    if (!other) { unique.set(key, r); continue }
    const original = (v: UsageRecord): number => v.sourceSession === v.session ? 0 : sessions[v.session]?.createdAt ?? Infinity
    const owner = original(r) < original(other) || (original(r) === original(other) && r.session < other.session) ? r : other
    const usage = sumOf(r) > sumOf(other) ? r : other
    unique.set(key, { ...usage, session: owner.session, sourceSession: owner.sourceSession })
  }
  return [...unique.values(), ...withoutIdentity]
}

function localDate(ms: number): string {
  const d = new Date(ms)
  const pad = (v: number): string => String(v).padStart(2, '0')
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}

function localDay(ms: number, offset = 0): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() + offset)
  return d.getTime()
}

export function rangeStart(range: TokenUsageRange, now: number): number {
  return range === 'all' ? 0 : localDay(now, range === 'today' ? 0 : range === '7d' ? -6 : -29)
}

type PriceLookup = (model: string) => TokenModelPrice | undefined
function costOf(b: Buckets, p: TokenModelPrice): number {
  return (b.input * p.input + b.output * p.output + b.cacheRead * p.cacheRead + b.cacheWrite * p.cacheWrite) / 1e6
}

interface ModelSum extends TokenUsageBreakdown {
  provider?: string
  sessions: Set<string>
  records: number
}

function addModel(models: Map<string, ModelSum>, r: UsageRecord): void {
  let m = models.get(r.model)
  if (!m) {
    m = { ...empty(), sessions: new Set(), records: 0, provider: r.provider }
    models.set(r.model, m)
  }
  add(m, r)
  m.sessions.add(r.session)
  m.records++
}

function modelRows(models: Map<string, ModelSum>, total: number, price: PriceLookup): TokenUsageModelRow[] {
  return [...models].map(([modelId, { sessions, ...sum }]) => {
    const unitPrice = price(modelId)
    return { ...sum, modelId, sessions: sessions.size, share: total > 0 ? sum.total / total : 0,
      ...(unitPrice ? { unitPrice, cost: costOf(sum, unitPrice) } : {}) }
  }).sort((a, b) => b.total - a.total || a.modelId.localeCompare(b.modelId))
}

interface SessionSum extends TokenUsageBreakdown {
  models: Map<string, ModelSum>
  lastAt: number
  records: number
  kind: UsageRecord['kind']
}
function sessionSum(kind: UsageRecord['kind']): SessionSum {
  return { ...empty(), models: new Map(), records: 0, lastAt: 0, kind }
}
function addSession(s: SessionSum, r: UsageRecord): void {
  add(s, r)
  addModel(s.models, r)
  s.lastAt = Math.max(s.lastAt, r.t)
  s.records++
}

function sessionRow(id: string, s: SessionSum, meta: Record<string, SessionInfo>, price: PriceLookup): TokenUsageSessionRow {
  const { models: sums, ...fields } = s
  const models = modelRows(sums, s.total, price)
  return { ...fields, sessionId: id, title: meta[id]?.title || '未命名会话', parentSessionId: meta[id]?.parentSessionId,
    ...(models.every(m => m.cost !== undefined) ? { cost: models.reduce((v, m) => v + (m.cost ?? 0), 0) } : {}), models }
}

export function createUsageFamilyResolver(meta: Record<string, SessionInfo>, records: UsageRecord[] = []): (id: string) => string {
  const known = new Set([...Object.keys(meta), ...records.map(r => r.session)])
  const resolved = new Map<string, string>()
  return (id) => {
    let node = id
    const path = new Set<string>()
    while (!resolved.has(node)) {
      if (path.has(node)) {
        const chain = [...path]
        node = chain.slice(chain.indexOf(node)).sort()[0]!
        break
      }
      path.add(node)
      const lineage = meta[node]
      const parent = lineage?.parentSessionId && known.has(lineage.parentSessionId)
        ? lineage.parentSessionId : lineage?.rootSessionId
      if (!parent || !known.has(parent)) break
      node = parent
    }
    const root = resolved.get(node) ?? node
    for (const item of path) resolved.set(item, root)
    return root
  }
}

function ranking(records: UsageRecord[], meta: Record<string, SessionInfo>, rootFor: (id: string) => string, price: PriceLookup): TokenUsageRanking {
  const scope = sessionSum('agent')
  const families = new Map<string, { all: SessionSum; own: number; children: Map<string, SessionSum> }>()
  for (const r of records) {
    addSession(scope, r)
    const root = rootFor(r.session)
    let family = families.get(root)
    if (!family) {
      family = { all: sessionSum(r.kind), own: 0, children: new Map() }
      families.set(root, family)
    }
    addSession(family.all, r)
    if (root === r.session) {
      family.own += sumOf(r)
      family.all.kind = r.kind
    } else {
      let child = family.children.get(r.session)
      if (!child) { child = sessionSum(r.kind); family.children.set(r.session, child) }
      addSession(child, r)
    }
  }
  const byModel = modelRows(scope.models, scope.total, price)
  const sessions: TokenUsageFamily[] = [...families].map(([id, f]) => ({
    ...sessionRow(id, f.all, meta, price), ownTotal: f.own,
    children: [...f.children].map(([child, s]) => sessionRow(child, s, meta, price)).sort((a, b) => b.total - a.total),
  })).sort((a, b) => b.total - a.total || b.lastAt - a.lastAt)
  const { models: _models, lastAt: _last, kind: _kind, ...counts } = scope
  return { totals: { ...counts, sessions: sessions.length, cost: byModel.reduce((s, m) => s + (m.cost ?? 0), 0),
    unpricedModels: byModel.filter(m => m.cost === undefined).length }, byModel, sessions }
}

interface DaySum extends TokenUsageDailyPoint {
  times: number[]
  hasPriced: boolean
  modelTotals: Map<string, number>
}

function median(values: number[]): number | undefined {
  if (!values.length) return undefined
  values.sort((a, b) => a - b)
  return (values[Math.floor((values.length - 1) / 2)]! + values[Math.floor(values.length / 2)]!) / 2
}

function activityMinutes(times: number[]): number | undefined {
  times.sort((a, b) => a - b)
  let ms = 0
  for (let i = 1; i < times.length; i++) {
    const gap = times[i]! - times[i - 1]!
    if (gap <= 30 * 60_000) ms += gap
  }
  return ms > 0 ? ms / 60_000 : undefined
}

function baseline(days: DaySum[]): TokenUsageBaseline {
  const aggregate = empty()
  const minutes: number[] = []
  for (const day of days) {
    add(aggregate, day)
    const duration = activityMinutes(day.times)
    if (duration !== undefined) minutes.push(duration)
  }
  const den = aggregate.input + aggregate.cacheRead + aggregate.cacheWrite
  return { activeDays: days.length, durationDays: minutes.length, minutes: median(minutes), dailyTokens: median(days.map(d => d.total)),
    dailyCost: median(days.filter(d => d.hasPriced).map(d => d.cost)), hitRate: den ? aggregate.cacheRead / den : undefined }
}

export function buildTokenUsageReport(records: UsageRecord[], sessions: Record<string, SessionInfo>, range: TokenUsageRange,
  now: number, overrides: ReadonlyMap<string, TokenModelPrice> = new Map(), selectedDate?: string): TokenUsageReport {
  const start = rangeStart(range, now)
  const startKey = localDate(start)
  const today = localDay(now)
  const baselineStart = localDay(now, -91)
  const prices = new Map<string, TokenModelPrice | undefined>()
  const price: PriceLookup = id => {
    if (!prices.has(id)) prices.set(id, effectiveModelPrice(id, overrides))
    return prices.get(id)
  }
  const days = new Map<string, DaySum>()
  const period: UsageRecord[] = []
  const selection: UsageRecord[] = []
  let first = Infinity, last = -Infinity
  const hourly = range === 'today' ? Array<number>(24).fill(0) : undefined
  // 保留已有 IPC 的旧趋势字段；设置页比较使用上面的独立平时基线。
  const previousStart = range === 'all' ? 0 : localDay(start, range === 'today' ? -1 : range === '7d' ? -7 : -30)
  const previousEnd = previousStart + (now - start)
  const previous = { total: 0, cost: 0 }
  for (const r of records) {
    if (r.t <= 0 || r.t > now) continue
    first = Math.min(first, r.t)
    last = Math.max(last, r.t)
    const key = localDate(r.t)
    const rate = price(r.model)
    const cost = rate ? costOf(r, rate) : 0
    let day = days.get(key)
    if (!day) {
      day = { ...empty(), date: key, times: [], cost: 0, hasPriced: false, modelTotals: new Map() }
      days.set(key, day)
    }
    add(day, r)
    day.modelTotals.set(r.model, (day.modelTotals.get(r.model) ?? 0) + sumOf(r))
    day.cost += cost
    day.hasPriced ||= !!rate
    if (r.t >= baselineStart && r.t < today && !r.estimatedTime) day.times.push(r.t)
    if (r.t >= start) {
      period.push(r)
      if (hourly) hourly[new Date(r.t).getHours()]! += sumOf(r)
    }
    if (key === selectedDate) selection.push(r)
    if (range !== 'all' && r.t >= previousStart && r.t <= previousEnd && r.t < start) {
      previous.total += sumOf(r); previous.cost += cost
    }
  }
  const allDays = [...days.values()].sort((a, b) => a.date.localeCompare(b.date))
  const periodDays = allDays.filter(d => range === 'all' || d.date >= startKey)
  const rootFor = createUsageFamilyResolver(sessions, records)
  const oldCount = range === 'all' ? 90 : range === '30d' ? 30 : 7
  const daily = Array.from({ length: oldCount }, (_, i) => {
    const date = localDate(localDay(now, 1 - oldCount + i))
    const point = days.get(date)
    if (!point) return { ...empty(), date, cost: 0 }
    const { times: _times, hasPriced: _priced, modelTotals: _models, ...publicPoint } = point
    return publicPoint
  })
  const firstDay = localDate(baselineStart), todayKey = localDate(today)
  return { range, generatedAt: now, ...ranking(period, sessions, rootFor, price),
    activeDays: periodDays.length, pricedActiveDays: periodDays.filter(d => d.hasPriced).length,
    baseline: baseline(allDays.filter(d => d.date >= firstDay && d.date < todayKey)),
    calendar: allDays.map(({ date, total, input, output, cacheRead, cacheWrite, modelTotals }) => ({
      date, total, input, output, cacheRead, cacheWrite,
      models: Array.from(modelTotals, ([model, total]) => ({ model, total }))
        .sort((a, b) => b.total - a.total || a.model.localeCompare(b.model)),
    })),
    ...(selectedDate ? { selectedDay: { date: selectedDate, ...ranking(selection, sessions, rootFor, price) } } : {}),
    ...(Number.isFinite(first) ? { firstRecordAt: first, lastRecordAt: last } : {}),
    pricingVersion: MODEL_PRICING_VERSION, daily, hourly, ...(previous.total ? { previous } : {}) }
}

// ===== 扫描与缓存 =====

interface FileCacheEntry {
  size: number
  mtimeMs: number
  records: UsageRecord[]
}

const fileCache = new Map<string, FileCacheEntry>()

async function listJsonl(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries.filter((entry) => entry.isFile() && entry.name.endsWith('.jsonl')).map((entry) => join(dir, entry.name))
  } catch {
    return []
  }
}

async function readIndexTitles(path: string, key: 'sessions' | 'conversations'): Promise<Record<string, SessionInfo>> {
  const out: Record<string, SessionInfo> = Object.create(null)
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
    const raw = parsed[key] ?? parsed
    const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? Object.values(raw) : []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const entry = item as Record<string, unknown>
      if (typeof entry.id !== 'string') continue
      out[entry.id] = {
        title: typeof entry.title === 'string' ? entry.title : '',
        createdAt: toMs(entry.createdAt) || undefined,
        ...(typeof entry.parentSessionId === 'string' ? { parentSessionId: entry.parentSessionId } : {}),
        ...(typeof entry.rootSessionId === 'string' ? { rootSessionId: entry.rootSessionId } : {}),
      }
    }
  } catch { /* 索引不存在或损坏时只缺标题 */ }
  return out
}

/** 只读取指定会话的 JSONL，并复用设置页扫描的文件缓存。 */
export async function readUsageFile(file: string, kind: UsageRecord['kind']): Promise<UsageRecord[]> {
  try {
    const info = await stat(file)
    const cached = fileCache.get(file)
    if (cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs) return cached.records
    const records = parseSessionUsage(await readFile(file, 'utf8'), basename(file, '.jsonl'), kind, info.mtimeMs)
    fileCache.set(file, { size: info.size, mtimeMs: info.mtimeMs, records })
    return records
  } catch {
    fileCache.delete(file)
    return []
  }
}

/** 扫描配置目录下的全部会话记录（按文件缓存）。 */
export async function scanUsageRecords(configDir: string): Promise<{ records: UsageRecord[]; sessions: Record<string, SessionInfo> }> {
  const sources: Array<{ dir: string; kind: 'agent' | 'chat' }> = [
    { dir: join(configDir, 'agent-sessions'), kind: 'agent' },
    { dir: join(configDir, 'conversations'), kind: 'chat' },
  ]
  const records: UsageRecord[] = []
  const seen = new Set<string>()
  for (const source of sources) {
    for (const file of await listJsonl(source.dir)) {
      seen.add(file)
      for (const record of await readUsageFile(file, source.kind)) records.push(record)
    }
  }
  for (const file of fileCache.keys()) if (!seen.has(file)) fileCache.delete(file)
  const sessions = {
    ...(await readIndexTitles(join(configDir, 'conversations.json'), 'conversations')),
    ...(await readIndexTitles(join(configDir, 'agent-sessions.json'), 'sessions')),
  }
  return { records: deduplicateHistory(records, sessions), sessions }
}


export async function getTokenUsageReport(configDir: string, range: TokenUsageRange, day?: string): Promise<TokenUsageReport> {
  const { records, sessions } = await scanUsageRecords(configDir)
  return buildTokenUsageReport(records, sessions, range, Date.now(), readTokenModelPrices(configDir), day)
}
