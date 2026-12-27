import { extname, resolve } from 'node:path'
import { Type, type Static } from 'typebox'
import type { createReadToolDefinition, ToolDefinition } from '@earendil-works/pi-coding-agent'

const names = Type.Array(Type.String({ minLength: 1, maxLength: 256 }), { minItems: 1, maxItems: 32 })
const verifySchema = Type.Object({
  contains: Type.Optional(names),
  excludes: Type.Optional(names),
  columns: Type.Optional(names),
  nonEmpty: Type.Optional(names),
  uniqueBy: Type.Optional(names),
  sameKeysAs: Type.Optional(Type.String({
    minLength: 1, maxLength: 1024,
    description: '与本轮已用 uniqueBy 完整核对的文件路径比较。当前也要给 uniqueBy，按顺序匹配各键值，忽略行序。只比较读取时的快照，不额外访问文件。',
  })),
  rows: Type.Optional(Type.Integer({ minimum: 0 })),
}, {
  additionalProperties: false,
  description: '可选。仅按原稿或明确要求传原样子串 contains / excludes，不能据此判断语义。rows 只数数据记录，别用来数段落或字数。CSV、TSV、JSON 对象或对象数组、JSONL 可核对字段、非空和联合唯一键。不要传敏感值。',
})
type Criteria = Static<typeof verifySchema>
type ReadDefinition = ReturnType<typeof createReadToolDefinition>

interface ArtifactCheck {
  status: 'matched' | 'mismatch' | 'incomplete'
  rows?: number
  issues: string[]
}

/** 用于比对实际工具参数，不访问文件系统，也不作为授权依据。 */
export function evidencePath(cwd: string, raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return ''
  const path = resolve(cwd, raw)
  return process.platform === 'win32' ? path.toLowerCase() : path
}

// 仅处理 Pi 已返回的有限文本。CSV 中带分隔符、引号、换行的字段仍是一格。
function parseTable(text: string, delimiter: string): string[][] | undefined {
  const rows: string[][] = []
  let record: string[] = []
  let value = ''
  let quoted = false
  let closed = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch !== '"') value += ch
      else if (text[i + 1] === '"') { value += '"'; i++ }
      else { quoted = false; closed = true }
    } else if (ch === delimiter || ch === '\r' || ch === '\n') {
      record.push(value)
      value = ''
      closed = false
      if (ch !== delimiter) {
        rows.push(record)
        record = []
        if (ch === '\r' && text[i + 1] === '\n') i++
      }
    } else if (closed) return
    else if (ch === '"' && !value) quoted = true
    else if (ch === '"') return
    else value += ch
  }
  if (quoted) return
  if (record.length || value || closed) rows.push([...record, value])
  return rows
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function blank(value: unknown): boolean {
  return value == null || (typeof value === 'string' && !value.trim())
}

const incomplete = (reason: string): ArtifactCheck => ({ status: 'incomplete', issues: [reason] })
const mismatch = (reason: string): ArtifactCheck => ({ status: 'mismatch', issues: [reason] })
const structured = new Set(['.csv', '.tsv', '.json', '.jsonl', '.ndjson'])

interface KeySnapshot {
  width: number
  positions: Map<string, number>
}

/** 两份表各自唯一、行数相同，也可能在导出时换错对象。只返回首个差异的行号。 */
function compareKeys(current: KeySnapshot, reference: KeySnapshot): string | undefined {
  for (const [key, row] of current.positions) {
    if (!reference.positions.has(key)) return '当前第 ' + row + ' 条数据的键不在参照副本中'
  }
  for (const [key, row] of reference.positions) {
    if (!current.positions.has(key)) return '当前副本缺少参照第 ' + row + ' 条数据的键'
  }
  return
}

/** 反馈仅含项目序号、行号和计数，绝不把原文、单元格、路径或解析器错误拼到提示里。 */
export function checkArtifact(
  text: string, extension: string, rules: Criteria,
  current: KeySnapshot = { width: rules.uniqueBy?.length ?? 0, positions: new Map() },
  reference?: KeySnapshot,
): ArtifactCheck {
  const issues: string[] = []
  const source = text.replace(/^\uFEFF/, '')
  const absent = rules.contains?.findIndex(term => !source.includes(term)) ?? -1
  const present = rules.excludes?.findIndex(term => source.includes(term)) ?? -1
  if (absent >= 0) issues.push('缺少 contains 第 ' + (absent + 1) + ' 项')
  if (present >= 0) issues.push('包含 excludes 第 ' + (present + 1) + ' 项')

  const fields = [...new Set([...(rules.columns ?? []), ...(rules.nonEmpty ?? []), ...(rules.uniqueBy ?? [])])]
  const checkRows = fields.length > 0 || rules.rows !== undefined
  let rows: unknown[] | undefined
  let header: string[] | undefined
  if (extension === '.csv' || extension === '.tsv') {
    const table = parseTable(source, extension === '.csv' ? ',' : '\t')
    if (!table) return mismatch('分隔文本的引号不成对或位置错误')
    const labels = table.shift()
    if (!labels?.length || labels.some(blank)) return mismatch('缺少表头或列名为空')
    if (new Set(labels).size !== labels.length) return mismatch('表头列名重复')
    header = labels
    const width = labels.length
    const ragged = table.findIndex(row => row.length !== width)
    if (ragged >= 0) return mismatch('第 ' + (ragged + 1) + ' 条数据的列数与表头不符')
    rows = table.map(row => Object.fromEntries(row.map((item, i) => [labels[i], item])))
  } else if (structured.has(extension)) {
    try {
      if (extension === '.json') {
        const data: unknown = JSON.parse(source)
        rows = Array.isArray(data) ? data : isRecord(data) ? [data] : undefined
      } else {
        rows = source.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line) as unknown)
      }
    } catch {
      return mismatch('JSON 语法错误')
    }
  }
  if (checkRows && !rows) return incomplete('此格式没有可核对的表格或记录数组')
  if (rows && rules.rows !== undefined && rules.rows !== rows.length) issues.push('实际数据行数与 rows 不符')
  if (rows && fields.length) {
    if (header && fields.some(field => !header.includes(field))) issues.push('表头缺少指定字段')
    if (!rows.length && !header && !issues.length) return incomplete('记录为空，无法核对字段')
    for (const [index, row] of rows.entries()) {
      const at = '第 ' + (index + 1) + ' 条数据'
      if (!isRecord(row) || fields.some(field => !Object.hasOwn(row, field))) {
        issues.push(at + '缺少指定字段')
        break
      }
      if (rules.nonEmpty?.some(field => blank(row[field]))) {
        issues.push(at + '有要求非空的字段为空')
        break
      }
      if (rules.uniqueBy?.length) {
        const tuple = rules.uniqueBy.map(field => row[field])
        if (tuple.some(value => blank(value) || typeof value === 'object')) {
          issues.push(at + '的唯一键为空或不是标量')
          break
        }
        const key = JSON.stringify(tuple)
        const first = current.positions.get(key)
        if (first) { issues.push(at + '的唯一键重复，首次出现在第 ' + first + ' 条'); break }
        current.positions.set(key, index + 1)
      }
    }
  }
  if (rules.sameKeysAs && !issues.length) {
    if (!current.width || !reference || reference.width !== current.width) {
      return incomplete('请先对不同的参照副本完整读取并核对 uniqueBy。两边键的字段数与对应顺序须一致。')
    }
    const difference = compareKeys(current, reference)
    if (difference) issues.push(difference)
  }
  if (!structured.has(extension) && !rules.contains?.length && !rules.excludes?.length) return incomplete('未指定可核对的文本条件')
  return { status: issues.length ? 'mismatch' : 'matched', ...(rows && { rows: rows.length }), issues }
}

/** 复用原 Read 的权限、目录和截断边界。当前请求的明确条件随同一副本复验，插话时清空。 */
export class ArtifactVerifier {
  private readonly targets = new Map<string, Criteria>()
  private readonly snapshots = new Map<string, KeySnapshot>()

  constructor(private readonly cwd: string) {}

  reset(): void {
    this.targets.clear()
    this.snapshots.clear()
  }

  track(target: string, changed = false): void {
    const path = evidencePath(this.cwd, target)
    if (changed) this.snapshots.delete(path)
    if (structured.has(extname(path).toLowerCase()) && !this.targets.has(path)) this.targets.set(path, {})
  }

  wrap(read: ReadDefinition) {
    const parameters = Type.Object({ ...read.parameters.properties, verify: Type.Optional(verifySchema) })
    const execute: ToolDefinition<typeof parameters, unknown>['execute'] = async (id, input, signal, update, ctx) => {
      const { verify, ...original } = input
      const result = await read.execute(id, original, signal, update, ctx)
      const file = evidencePath(this.cwd, original.path)
      const prior = this.targets.get(file)
      if (!file || (!verify && !prior)) return result
      const rules = { ...prior, ...verify }
      if (verify) this.targets.set(file, rules)
      // 完整核对前撤下自己的旧快照。同路径自比、部分读取及旧版均不能构成独立证据。
      this.snapshots.delete(file)
      const current: KeySnapshot = { width: rules.uniqueBy?.length ?? 0, positions: new Map() }
      const reference = rules.sameKeysAs ? this.snapshots.get(evidencePath(this.cwd, rules.sameKeysAs)) : undefined
      const first = result.content[0]
      const whole = result.content.length === 1 && first?.type === 'text' && !result.details?.truncation
        && (original.offset === undefined || original.offset === 1) && original.limit === undefined
        && !first.text.includes('\0') && !first.text.includes('\uFFFD')
      const artifactCheck = whole
        ? checkArtifact(first.text, extname(file).toLowerCase(), rules, current, reference)
        : incomplete('未取得完整、可解码的文本。改用覆盖整份成品的核对方法，不能据片段判断。')
      if (artifactCheck.status === 'matched' && current.width) {
        // 与单个 TaskCreate 的交付上限一致，仅保留本轮最近的 16 份。不会写入工具回执。
        if (this.snapshots.size >= 16) this.snapshots.delete(this.snapshots.keys().next().value ?? '')
        this.snapshots.set(file, current)
      }
      return {
        ...result,
        content: [...result.content, { type: 'text', text: 'Mirage 文件核对（仅限所列条件）\n' + JSON.stringify(artifactCheck) }],
        details: { ...result.details, artifactCheck },
      }
    }
    return { ...read, parameters, execute }
  }
}
