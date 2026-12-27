import { createHash } from 'node:crypto'

/** 字段里的换行也占实际文件行。行号对应编辑器，记录序号用于数据核对。 */
export interface TableRow {
  cells: string[]
  line: number
}

export function parseTable(source: string, delimiter: string, ignoreBlank = false): TableRow[] | undefined {
  const text = source.replace(/^\uFEFF/, '')
  const rows: TableRow[] = []
  let cells: string[] = []
  let value = ''
  let quoted = false
  let closed = false
  let line = 1
  let startLine = 1
  const push = (): void => {
    // 仅跳过整行空白。引号中的空值以及行尾空列都保留。
    if (!ignoreBlank || cells.length || closed || value.trim()) rows.push({ cells: [...cells, value], line: startLine })
    cells = []
    value = ''
    closed = false
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    const newline = ch === '\r' || ch === '\n'
    if (newline && !(ch === '\n' && text[i - 1] === '\r')) line++
    if (quoted) {
      if (ch !== '"') value += ch
      else if (text[i + 1] === '"') { value += '"'; i++ }
      else { quoted = false; closed = true }
    } else if (ch === delimiter) {
      cells.push(value)
      value = ''
      closed = false
    } else if (newline) {
      push()
      startLine = line
      if (ch === '\r' && text[i + 1] === '\n') i++
    } else if (closed) return
    else if (ch === '"' && !value) quoted = true
    else if (ch === '"') return
    else value += ch
  }
  if (quoted) return
  if (cells.length || value || closed) push()
  return rows
}

export interface ColumnDifference {
  line: number
  expected: number
  observed: number
}

export function columnDifference(row: TableRow, expected: number): ColumnDifference {
  return { line: row.line, expected, observed: row.cells.length }
}

export function describeColumns(issue: ColumnDifference): string {
  return '第 ' + issue.line + ' 行的列数与表头不同。表头有 ' + issue.expected + ' 列，这行有 ' + issue.observed + ' 列。'
}

export interface NetDifference {
  direction: '多' | '少'
  yuan: string
}

export interface TableReview {
  records: number
  inconsistent: number
  columns?: ColumnDifference
  calculated: number
  different: number
  firstDifference?: number
  /** 仅用于本机确认复算对象未变。不得加入咨询摘要、自动执行提示或历史回执。 */
  basis?: string
  /** 只用于本机灰字。不得加入咨询摘要、自动执行提示或历史回执。 */
  amount?: NetDifference
}

/** 只接受用户本轮明说的等式，不从表头、示例或作品中的文字推导业务规则。 */
export function requestsNetCheck(task: string): boolean {
  const text = task.replace(/[ \t\u3000]/g, '')
  if (text.length > 8000) return false
  const parts = text.split(/[，,。；;！!\r\n]/)
  // 明确的后续动作可以再次提到「净额」。其他包含净额的分句可能是另一套口径，仍不自动推断。
  const followUp = /^(?:请)?(?:只|仅)?(?:逐[笔行条项])?(?:修正|更正|修复|核对|复核|复算|检查)净额(?:错误|差错|差异|偏差|是否正确|是否一致)?(?:后(?:再|再次|重新)?(?:复核|复算|核对|检查|验收))?$/
  if (parts.filter(part => part.includes('净额') && !followUp.test(part)).length !== 1
    || /(?:比如|示例|举例|举个例|仅供参考|不适用|忽略|不要套用|假设|作废|例如|示意|反例|[<\x60>])/.test(text)
    || /(?:不用|禁止|不要|无需|不必|别|不再|不能)(?:进行|遵循|使用|采用|按照|执行)?(?:逐[行笔条项])?(?:复算|核算|计算|检查|校验|核对|套用|该公式|此公式|以下公式)|(?:旧|错误|废弃|原有)公式|另扣|再扣|另减|改用/.test(text)) return false
  return parts.some(part => {
    // 允许“核对这份报表的…”这类对象，但不让任意前缀或后置条件变成自动更改数据的依据。
    const formula = part.replace(/^(?:请)?(?:帮我)?(?:逐[行笔条项])?(?:(?:检查|核对|验证|确认|确保|复核|复算|校验|核算)(?:(?:这|那|本)?(?:个|份|张)?(?:日结表|报表|表格|账单|数据表|对账单|日报|月报|表)(?:中|里)?的?)?(?:逐[行笔条项])?|要求|计算规则|公式|按以下公式|口径)(?:为|是)?[：:]?/, '')
    return /^(?:请)?(?:逐[行笔条项])?(?:净额(?:是否)?(?:等于|[=＝])实收(?:减去?|[-－−])退款|按实收(?:减去?|[-－−])退款计算净额)$/.test(formula)
  })
}

interface MoneyField {
  column: number
  decimals: number
}

function amountColumn(labels: string[], label: string): MoneyField | undefined {
  const names = labels.map(value => value.trim().replace(/[（(](万元|元|分)[）)]$/, '$1'))
  const matches = names.flatMap((name, i) => {
    const match = /^(实收|退款|净额)(?:金额)?(万元|元|分)?$/.exec(name)
    if (match?.[1] !== label) return []
    return [{ column: i, decimals: match[2] === '万元' ? 6 : match[2] === '元' ? 2 : match[2] === '分' ? 0 : -1 }]
  })
  if (matches.length !== 1 || matches[0]!.decimals < 0) return
  return matches[0]
}

function asCents(row: TableRow, field: MoneyField): bigint | undefined {
  const value = row.cells[field.column]?.trim()
  if (!value || value.length > 30) return
  const parts = /^([+-]?)(\d{1,20})(?:\.(\d{1,6}))?$/.exec(value)
  if (!parts) return
  const decimal = parts[3] ?? ''
  if (decimal.length > field.decimals) return
  const cents = BigInt(parts[2]! + decimal.padEnd(field.decimals, '0'))
  return parts[1] === '-' ? -cents : cents
}

export function inspectTable(text: string, delimiter: string, task: string): TableReview | undefined {
  const rows = parseTable(text, delimiter, true)
  const names = rows?.shift()?.cells
  if (!rows?.length || !names?.length || names.some(name => !name.trim()) || new Set(names).size !== names.length) return
  const result: TableReview = { records: rows.length, inconsistent: 0, calculated: 0, different: 0 }
  for (const row of rows) {
    if (row.cells.length === names.length) continue
    result.columns ??= columnDifference(row, names.length)
    result.inconsistent++
  }
  if (result.inconsistent || !requestsNetCheck(task)) return result
  const paid = amountColumn(names, '实收')
  const refunded = amountColumn(names, '退款')
  const net = amountColumn(names, '净额')
  if (!paid || !refunded || !net || net.decimals !== paid.decimals || net.decimals !== refunded.decimals) return result
  // 核对净额时，重排行可以接受。删行、替换订单、改变实收退款或其他字段，都不算同一批原始记录。
  const basis = rows.map(row => JSON.stringify(row.cells.filter((_, index) => index !== net.column))).sort()
  result.basis = createHash('sha256').update(JSON.stringify(names)).update('\n').update(basis.join('\n')).digest('hex')
  for (const row of rows) {
    const income = asCents(row, paid)
    const refund = asCents(row, refunded)
    const actual = asCents(row, net)
    if (income === undefined || refund === undefined || actual === undefined) continue
    result.calculated++
    const delta = actual - (income - refund)
    if (delta === 0n) continue
    result.different++
    if (result.firstDifference !== undefined) continue
    result.firstDifference = row.line
    const absolute = delta < 0n ? -delta : delta
    result.amount = { direction: delta > 0n ? '多' : '少', yuan: String(absolute / 100n) + '.' + String(absolute % 100n).padStart(2, '0') }
  }
  return result
}
