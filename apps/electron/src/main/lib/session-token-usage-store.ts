/**
 * 会话级 token 用量累计（本地改版）
 *
 * 会话面板与设置页按 JSONL 里每次模型调用的实报用量去重汇总。
 * 早期会话只有运行汇总时，读取 agent-session-usage.json。
 */

import { join, win32 } from 'node:path'
import type { AgentSessionMeta, SDKResultMessage, SessionTokenUsageByModel, SessionTokenUsageCounts, SessionTokenUsageView, TokenUsageOverview } from '@proma/shared'
import { inferContextWindow } from '@proma/shared'
import { getAgentSessionMessagesPath, getConfigDir } from './config-paths'
import { readJsonFileSafe, writeJsonFileAtomic } from './safe-file'
import { createUsageFamilyResolver, deduplicateHistory, readUsageFile, type UsageRecord } from './token-usage-report'

const FILE_VERSION = 1

/** token 分类 */
type TokenUsageKind = 'input' | 'output' | 'cacheRead' | 'cacheWrite'

interface SessionTokenUsageRecord {
  total: SessionTokenUsageCounts
  byModel: Record<string, SessionTokenUsageByModel>
  runs: number
  contextWindow?: number
  updatedAt: number
}

interface SessionTokenUsageFile {
  version: number
  sessions: Record<string, SessionTokenUsageRecord>
}

const USAGE_KINDS: TokenUsageKind[] = ['input', 'output', 'cacheRead', 'cacheWrite']

function emptyUsage(): SessionTokenUsageCounts {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
}

function getStorePath(): string {
  return join(getConfigDir(), 'agent-session-usage.json')
}

function readFile(): SessionTokenUsageFile {
  const stored = readJsonFileSafe<SessionTokenUsageFile>(getStorePath())
  if (!stored?.sessions || stored.version !== FILE_VERSION || typeof stored.sessions !== 'object') {
    return { version: FILE_VERSION, sessions: {} }
  }
  return stored
}

function writeFile(data: SessionTokenUsageFile): void {
  writeJsonFileAtomic(getStorePath(), { ...data, version: FILE_VERSION }, true)
}

function addInto(target: SessionTokenUsageCounts, source: SessionTokenUsageCounts): void {
  for (const kind of USAGE_KINDS) target[kind] = (target[kind] ?? 0) + (source[kind] ?? 0)
}

function sumOf(bucket: SessionTokenUsageCounts): number {
  return USAGE_KINDS.reduce((sum, kind) => sum + (bucket[kind] ?? 0), 0)
}

function usageOf(result: SDKResultMessage): SessionTokenUsageCounts {
  const usage = result.usage
  return {
    input: usage?.input_tokens ?? 0,
    output: usage?.output_tokens ?? 0,
    cacheRead: usage?.cache_read_input_tokens ?? 0,
    cacheWrite: usage?.cache_creation_input_tokens ?? 0,
  }
}

/** 本次运行实际使用的模型：优先调用方传入的渠道模型 ID，再看 result 上已注入的，最后退回 modelUsage 的第一个键 */
function resolveRunModelId(result: SDKResultMessage, channelModelId?: string): string {
  if (channelModelId) return channelModelId
  if (result._channelModelId) return result._channelModelId
  const firstModelKey = Object.keys(result.modelUsage ?? {})[0]
  return firstModelKey ?? '未知模型'
}

/**
 * 记一次运行的用量。
 * @param channelModelId 本轮实际选用的渠道模型 ID；编排器在 result 尚未注入 _channelModelId 时就会调用本函数，必须显式传入
 */
export function recordSessionRunUsage(sessionId: string, result: SDKResultMessage, channelModelId?: string): void {
  // Pi 手动压缩用于收束流的内部 result 不代表真实模型 usage，计进去会虚增
  if (result.isSyntheticCompactionResult) return
  if (!result.usage) return

  const data = readFile()
  const record: SessionTokenUsageRecord = data.sessions[sessionId] ?? {
    total: emptyUsage(),
    byModel: {},
    runs: 0,
    updatedAt: Date.now(),
  }

  const usage = usageOf(result)
  addInto(record.total, usage)
  record.runs += 1

  // 渠道的原始模型 ID 可以与 Object 自带的属性同名，统计只使用真实保存的记录。
  record.byModel = Object.assign(Object.create(null), record.byModel)
  const modelId = resolveRunModelId(result, channelModelId)
  const bucket: SessionTokenUsageByModel = record.byModel[modelId] ?? {
    modelId,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    runs: 0,
  }
  addInto(bucket, usage)
  bucket.runs += 1

  // contextWindow 仍从 modelUsage 取，这是它唯一被上游声明的字段
  if (!bucket.contextWindow) {
    bucket.contextWindow = result.modelUsage?.[modelId]?.contextWindow ?? inferContextWindow(modelId)
  }
  record.byModel[modelId] = bucket

  // 复核消耗计入会话和对应模型，不能改变主对话的窗口、运行轮数或四项输入口径。
  const reviewIds = new Set<string>()
  for (const review of result._tabReviewUsage ?? []) {
    if (!review?.id || !review.modelId || reviewIds.has(review.id)) continue
    reviewIds.add(review.id)
    const byModel = record.byModel[review.modelId] ?? {
      modelId: review.modelId, ...emptyUsage(), runs: 0,
    }
    addInto(record.total, review)
    addInto(byModel, review)
    byModel.runs++
    record.byModel[review.modelId] = byModel
  }

  if (!record.contextWindow) {
    record.contextWindow = Object.values(record.byModel)
      .map((item) => item.contextWindow)
      .find((value): value is number => typeof value === 'number' && value > 0)
  }
  record.updatedAt = Date.now()

  data.sessions[sessionId] = record
  writeFile(data)
}

type UsageSessionMeta = Pick<AgentSessionMeta,
  'id' | 'title' | 'createdAt' | 'parentSessionId' | 'rootSessionId' |
  'explorationParentSessionId' | 'forkSourceDir' | 'piEntryBindings' | 'sdkSessionId'>

/** 只在会话索引中找分叉来源。项目 cwd 可能共用，不能直接从 forkSourceDir 读取文件。 */
function historySourceIds(
  sources: readonly { id: string; records: UsageRecord[] }[],
  metadata: Record<string, UsageSessionMeta>,
): string[] {
  const family = new Set(sources.map(source => source.id))
  const references = new Set<string>()
  const bindings = new Map<string, string>()
  for (const { id, records } of sources) {
    if (!records.length) continue
    const session = metadata[id]!
    if (session.explorationParentSessionId) references.add(session.explorationParentSessionId)
    if (typeof session.forkSourceDir === 'string') references.add(win32.basename(session.forkSourceDir))
    for (const { requestId, sourceSession, estimatedTime } of records) {
      if (!requestId || estimatedTime) continue
      // Pi 回执保存的是 SDK 会话编号。普通会话自己的调用无需再匹配全索引的 entry。
      if (sourceSession === id) continue
      if (sourceSession) references.add(sourceSession)
      if (sourceSession && sourceSession === session.sdkSessionId) continue
      const entry = session.piEntryBindings?.[requestId]
      if (entry) bindings.set(requestId, entry)
    }
  }
  if (!references.size && !bindings.size) return []
  return Object.keys(metadata).filter(id => {
    if (family.has(id) || win32.basename(id) !== id) return false
    const session = metadata[id]!
    if (references.has(id) || (session.sdkSessionId && references.has(session.sdkSessionId))) return true
    if (bindings.size && session.piEntryBindings) {
      for (const uuid in session.piEntryBindings) {
        if (bindings.has(uuid) && bindings.get(uuid) === session.piEntryBindings[uuid]) return true
      }
    }
    return false
  })
}

/** 读取同一委派树，按调用身份归属用量；根会话汇总整树，打开子会话时读取它自己的用量。 */
export async function getSessionTokenUsage(sessionId: string, sessions: readonly UsageSessionMeta[]): Promise<SessionTokenUsageView> {
  const metadata = Object.fromEntries(sessions.map(session => [session.id, session]))
  const rootFor = createUsageFamilyResolver(metadata)
  const rootId = rootFor(sessionId)
  const familyIds = Object.keys(metadata).filter(id => rootFor(id) === rootId && win32.basename(id) === id)
  const sources = await Promise.all(familyIds.map(async id => ({
    id,
    records: await readUsageFile(getAgentSessionMessagesPath(id), 'agent'),
  })))
  // 分叉来源仅参与调用归属判定，不进入委派树、旧汇总或子 Agent 明细。
  const history = await Promise.all(historySourceIds(sources, metadata).map(id => readUsageFile(getAgentSessionMessagesPath(id), 'agent')))
  const records = deduplicateHistory([...sources.map(source => source.records), ...history].flat(), metadata)
  const legacy = readFile().sessions
  const storedRecord = (id: string): SessionTokenUsageRecord | undefined => Object.hasOwn(legacy, id) ? legacy[id] : undefined
  const totals = new Map<string, SessionTokenUsageRecord>()
  const usingLegacy = new Set<string>()
  for (const source of sources) {
    if (source.records.length === 0) continue
    const stored = storedRecord(source.id)
    // 只有复核回执时，旧会话仍需依靠运行汇总提供主模型用量。
    if (stored && source.records.every(receipt => receipt.tabReviewSource)) {
      usingLegacy.add(source.id)
      totals.set(source.id, { ...stored, byModel: Object.assign(Object.create(null), stored.byModel) })
      continue
    }
    totals.set(source.id, { total: emptyUsage(), byModel: Object.create(null), runs: stored?.runs ?? 0,
      contextWindow: stored?.contextWindow, updatedAt: 0 })
  }
  for (const receipt of records) {
    const record = totals.get(receipt.session)
    if (!record) continue
    if (usingLegacy.has(receipt.session) && receipt.tabReviewSource === 'result') continue
    addInto(record.total, receipt)
    const bucket = record.byModel[receipt.model] ??= {
      modelId: receipt.model, ...emptyUsage(), runs: 0, contextWindow: inferContextWindow(receipt.model),
    }
    addInto(bucket, receipt)
    bucket.runs += 1
    record.updatedAt = Math.max(record.updatedAt, receipt.t)
  }

  const own = totals.get(sessionId) ?? storedRecord(sessionId)
  const models = new Map<string, SessionTokenUsageByModel>()
  const children: SessionTokenUsageView['children'] = []
  const total = emptyUsage()
  let runs = 0
  let updatedAt = 0
  const includedIds = sessionId === rootId ? new Set([sessionId, ...familyIds]) : [sessionId]
  for (const id of includedIds) {
    const record = totals.get(id) ?? storedRecord(id)
    if (!record) continue
    addInto(total, record.total)
    runs += record.runs
    updatedAt = Math.max(updatedAt, record.updatedAt)
    for (const bucket of Object.values(record.byModel)) {
      const model = models.get(bucket.modelId) ?? { modelId: bucket.modelId, ...emptyUsage(), runs: 0, contextWindow: bucket.contextWindow }
      addInto(model, bucket)
      model.runs += bucket.runs
      models.set(bucket.modelId, model)
    }
    if (id === sessionId) continue
    const childTotal = sumOf(record.total)
    if (childTotal > 0) children.push({ sessionId: id, title: metadata[id]?.title || '未命名子 Agent', total: childTotal })
  }
  const ownSourceCount = sources.find(source => source.id === sessionId)?.records.length ?? 0
  const ownReceiptCount = records.reduce((count, record) => count + Number(record.session === sessionId), 0)
  return {
    total,
    ownTotal: own?.total ?? emptyUsage(),
    ownHasSharedHistory: ownSourceCount > ownReceiptCount,
    children: children.sort((a, b) => b.total - a.total || a.title.localeCompare(b.title) || a.sessionId.localeCompare(b.sessionId)),
    byModel: [...models.values()]
      .map((bucket) => ({ ...bucket, used: sumOf(bucket) }))
      .sort((a, b) => b.used - a.used || a.modelId.localeCompare(b.modelId)),
    runs,
    contextWindow: own?.contextWindow,
    updatedAt: updatedAt || undefined,
    hasData: !!own || children.length > 0,
  }
}

const OVERVIEW_SESSION_LIMIT = 30

/**
 * 把所有会话的累计用量合并成设置页的全局视图。
 * 纯函数：会话标题由调用方提供，已删除的会话（取不到标题）仍计入总量。
 */
export function buildTokenUsageOverview(
  data: SessionTokenUsageFile,
  titleOf: (sessionId: string) => string | undefined,
  limit = OVERVIEW_SESSION_LIMIT,
): TokenUsageOverview {
  const total = emptyUsage()
  const models = new Map<string, SessionTokenUsageByModel>()
  const sessions: TokenUsageOverview['sessions'] = []
  let runs = 0

  for (const [sessionId, record] of Object.entries(data.sessions)) {
    addInto(total, record.total)
    runs += record.runs
    let topModelId: string | undefined
    let topUsed = -1
    for (const bucket of Object.values(record.byModel)) {
      const merged = models.get(bucket.modelId) ?? { modelId: bucket.modelId, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, runs: 0, contextWindow: bucket.contextWindow }
      addInto(merged, bucket)
      merged.runs += bucket.runs
      models.set(bucket.modelId, merged)
      const used = sumOf(bucket)
      if (used > topUsed) { topUsed = used; topModelId = bucket.modelId }
    }
    sessions.push({
      sessionId,
      title: titleOf(sessionId) ?? '已删除的会话',
      total: sumOf(record.total),
      runs: record.runs,
      updatedAt: record.updatedAt,
      ...(topModelId ? { topModelId } : {}),
    })
  }

  return {
    total,
    byModel: [...models.values()].map((bucket) => ({ ...bucket, used: sumOf(bucket) })).sort((a, b) => (b.used ?? 0) - (a.used ?? 0)),
    sessions: sessions.sort((a, b) => b.total - a.total).slice(0, limit),
    sessionCount: sessions.length,
    runs,
  }
}

/** 读取全部会话的用量并汇总 */
export function getTokenUsageOverview(titleOf: (sessionId: string) => string | undefined): TokenUsageOverview {
  return buildTokenUsageOverview(readFile(), titleOf)
}
