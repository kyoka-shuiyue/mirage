import { basename } from 'node:path'
import type { TabSuggestionEvidence } from '@proma/shared'
import type { QualityContext } from './review-quality'
import type { TabCandidate } from './tab-evidence'

/** 不向浮层传绝对路径、长标识或可能包含私密信息的文件名。避免双向字符伪装扩展名。 */
function label(path: string | undefined): string | undefined {
  if (!path) return
  const value = basename(path)
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N}._ ()（）·-]{0,55}\.[a-z\d]{1,10}$/iu.test(value)
    || /(?:\d{7,}|[a-f\d]{16}|[a-z\d_-]{28}|password|passwd|token|credential|private|secret|cookie|session.?id|api.?key|sk-|gh[pousr]_|密码|凭据|身份证|密钥|隐私|验证码|授权码)/i.test(value)) return
  return value
}

type Batch = NonNullable<TabSuggestionEvidence['batch']>

function positiveNumber(n: unknown): number | undefined {
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 1_000_000 ? n : undefined
}

function safeName(value: unknown): string | undefined {
  return typeof value === 'string' && value.length < 80 && value === basename(value) ? label(value) : undefined
}

/** 同名文件不展示目录消歧，也不把其中一个文件的行号套给另一份。 */
function distinctItems(items: Batch['items']): Batch['items'] {
  const seen = new Set<string>()
  const clashes = new Set<string>()
  for (const { file } of items) {
    const key = file.toLowerCase()
    if (seen.has(key)) clashes.add(key)
    seen.add(key)
  }
  return items.filter(entry => !clashes.has(entry.file.toLowerCase()))
}

function cleanBatch(value: unknown): Batch | undefined {
  if (!value || typeof value !== 'object' || !('total' in value) || !('items' in value)) return
  const total = positiveNumber(value.total)
  if (!total || total < 2 || !Array.isArray(value.items) || value.items.length > Math.min(total, 3)) return
  const items: Batch['items'] = []
  for (const row of value.items as unknown[]) {
    if (!row || typeof row !== 'object' || !('file' in row)) continue
    const file = safeName(row.file)
    if (file) items.push({ file, line: 'line' in row ? positiveNumber(row.line) : undefined })
  }
  return { total, items: distinctItems(items) }
}

/** SDK 兼容未知消息。进入 UI 前重建白名单对象，避免连带转发路径、金额或工具附注。 */
export function cleanSuggestionEvidence(value: unknown): TabSuggestionEvidence | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const raw = value as Record<string, unknown>
  const source = (['local', 'summary', 'excerpt', 'frames'] as const).find(item => item === raw.source)
  const kind = (['conversation', 'file', 'read', 'test', 'view', 'duplicate', 'columns', 'net', 'json', 'conflict', 'checklist'] as const)
    .find(item => item === raw.kind)
  if (!source || !kind) return
  if (raw.batch !== undefined && ['json', 'conflict', 'columns', 'net', 'read', 'file'].includes(kind)) {
    const batch = cleanBatch(raw.batch)
    return batch ? { source, kind, batch } : { source, kind }
  }
  const file = safeName(raw.file)
  const records = positiveNumber(raw.count)
  const errors = positiveNumber(raw.mismatches)
  const mismatches = (kind === 'columns' || kind === 'net') && errors && records && errors <= records ? errors : undefined
  return { source, kind, file, line: positiveNumber(raw.line), relatedLine: positiveNumber(raw.relatedLine), count: records, mismatches }
}

function candidateKind(choice: TabCandidate): TabSuggestionEvidence['kind'] {
  switch (choice.key) {
    case 'invalidJson': return 'json'
    case 'conflict': return 'conflict'
    case 'failed': case 'empty': case 'integration': return 'test'
    case 'checklist': return 'checklist'
    case 'mismatch': return choice.targets?.size && [...choice.targets.values()].every(row => row.columns) ? 'columns' : 'read'
    case 'emptyFile': return 'read'
    case 'file': case 'source': case 'image': case 'incomplete': case 'page': case 'canvas': return 'file'
    case 'narrow': case 'interaction': case 'observation': return 'view'
    default: return 'conversation'
  }
}

/** 仅据本地证据定位。咨询模型无法指定展示哪个文件、哪一行或分析了几张图。 */
export function suggestionEvidence(
  choice: TabCandidate | undefined,
  quality: QualityContext | undefined,
  authored: boolean,
): TabSuggestionEvidence {
  const source = !authored ? 'local'
    : quality?.material?.images ? 'frames' : quality?.material?.text ? 'excerpt' : 'summary'
  if (choice) {
    const { targets } = choice
    const kind = candidateKind(choice)
    if (!targets?.size) return { source, kind }
    if (targets.size > 1) {
      const items: Batch['items'] = []
      for (const [path, target] of targets) {
        const file = target.stamp && label(target.displayName ?? path)
        if (file) items.push({ file, line: target.line })
      }
      return { source, kind, batch: { total: targets.size, items: distinctItems(items).slice(0, 3) } }
    }
    const [path, target] = targets.entries().next().value!
    return { source, kind, file: target.stamp ? label(target.displayName ?? path) : undefined, line: target.line }
  }
  if (!quality) return { source, kind: 'conversation' }
  const { name, facts } = quality.sample
  if (quality.sample.tables) {
    const rows = quality.sample.tables
    const kind = facts.incompleteRows ? 'columns' : facts.different ? 'net' : 'read'
    const items: Batch['items'] = []
    for (const row of rows) {
      const file = label(row.displayName ?? row.name)
      const line = kind === 'columns' ? row.columnLine : kind === 'net' ? row.netLine : undefined
      if (file) items.push({ file, line })
    }
    // 先排除所有同名项，再选择有差异的文件，不能把本来正确的同名项过滤后留下歧义。
    const relevant = distinctItems(items).filter(item => kind === 'read' || item.line).slice(0, 3)
    return { source, kind, batch: { total: rows.length, items: relevant } }
  }
  const file = label(quality.sample.displayName ?? name)
  if (facts.firstUnevenRow) return {
    source, kind: 'columns', file, line: facts.firstUnevenRow, count: facts.records, mismatches: facts.incompleteRows,
  }
  if (facts.firstDifference) return {
    source, kind: 'net', file, line: facts.firstDifference, count: facts.calculated, mismatches: facts.different,
  }
  if (facts.repeatedLines) return { source, kind: 'duplicate', file, line: facts.repeatedLines[0], relatedLine: facts.repeatedLines[1] }
  if (facts.views) return { source, kind: 'view', file, count: facts.views }
  return { source, kind: 'read', file, count: facts.records }
}
