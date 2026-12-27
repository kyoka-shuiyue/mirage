import { createHash } from 'node:crypto'
import type { ReviewSample } from './review-evidence'
import type { TableReview } from './review-table'

/** 只存本轮完整回读的核对数字，不能留整表或把文件身份加入模型提示。 */
export interface TableCopy {
  name: string
  displayName?: string
  digest: string
  version: number
  observation: number
  result: TableReview
}

function fingerprint(keys: string[][]): string {
  return createHash('sha256').update(JSON.stringify(keys)).digest('hex')
}

/** 同一批的顺序由文件身份决定。重读顺序、最后一份是否正确都不能改变前面的差异。 */
export function combinedTableSample(copies: TableCopy[]): ReviewSample {
  const sorted = [...copies].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  const records = sorted.reduce((sum, row) => sum + row.result.records, 0)
  const incompleteRows = sorted.reduce((sum, row) => sum + row.result.inconsistent, 0)
  const facts: ReviewSample['facts'] = { records, incompleteRows }
  const digest = fingerprint(sorted.map(row => [row.name, row.digest]))
  let basis: string | undefined
  if (!incompleteRows && sorted.some(row => row.result.calculated)) {
    facts.calculated = sorted.reduce((sum, row) => sum + row.result.calculated, 0)
    facts.different = sorted.reduce((sum, row) => sum + row.result.different, 0)
    if (sorted.every(row => row.result.basis)) basis = fingerprint(sorted.map(row => [row.name, row.result.basis!]))
  }
  return {
    subject: 'data', name: sorted[0]!.name, version: Math.max(...sorted.map(row => row.version)),
    observation: Math.max(...sorted.map(row => row.observation)),
    tables: sorted.map(({ name, displayName, version, observation, result }) => ({
      name, displayName, version, observation, records: result.records,
      columnLine: result.columns?.line, netLine: result.firstDifference,
    })),
    facts, digest, basis,
  }
}
