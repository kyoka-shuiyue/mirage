import type { TabReviewComparison, TabReviewEntry, TabReviewReport } from '@proma/shared'
import type { ReviewSample } from './review-evidence'

/** 只保留固定口径的实测数值，不能序列化 ReviewSample 本身。 */
export function reviewComparison(base: ReviewSample, next?: ReviewSample): TabReviewComparison | undefined {
  const a = base.facts
  const b = next?.facts
  if (base.subject === 'data') {
    const batch = base.tables ? { tableCount: base.tables.length } : undefined
    const changedBatch = !!next && (!!base.tables !== !!next.tables
      || base.tables?.length !== next.tables?.length
      || !!base.tables?.some((row, i) => row.name !== next.tables?.[i]?.name || row.records !== next.tables?.[i]?.records))
    if (a.calculated && a.different !== undefined) {
      const scopeChanged = !!next && (changedBatch || !base.basis || next.basis !== base.basis || a.records !== b?.records
        || a.calculated !== a.records || b?.calculated !== b?.records)
      return {
        ...batch, metric: 'net', before: a.different, after: b?.different, records: a.records, nextRecords: b?.records,
        checked: a.calculated, nextChecked: b?.calculated, ...(scopeChanged && { differentScope: true }),
      }
    }
    if (a.incompleteRows !== undefined) {
      return {
        ...batch, metric: 'columns', before: a.incompleteRows, after: b?.incompleteRows, records: a.records, nextRecords: b?.records,
        ...(next && (changedBatch || a.records !== b?.records || b?.incompleteRows === undefined) && { differentScope: true }),
      }
    }
  }
  if (base.subject === 'writing') {
    if (a.repeated || b?.repeated) return { metric: 'repetition', before: a.repeated ?? 0, after: b?.repeated }
    if (a.characters !== undefined) return { metric: 'characters', before: a.characters, after: b?.characters }
  }
  if (base.subject === 'code' && a.lines !== undefined) return { metric: 'lines', before: a.lines, after: b?.lines }
  if (a.titleRange !== undefined && (!next || b?.titleRange !== undefined)) {
    return { metric: 'titleRange', before: a.titleRange, after: b?.titleRange }
  }
  if (a.views) return { metric: 'views', before: a.views, after: b?.views }
}

/** 停止原因只描述本轮可见状态。“没有新缺口”不代表所有验收通过。 */
export interface ReviewEndState {
  interrupted?: boolean
  waiting?: boolean
  changed?: boolean
  entry?: TabReviewEntry
  comparison?: TabReviewComparison
  pending?: boolean
  capacity?: boolean
  reachedLimit?: boolean
  unchanged?: boolean
  notComparable?: boolean
  awaitingCheck?: boolean
}

export function reviewStop(state: ReviewEndState): TabReviewReport['stop'] {
  if (state.interrupted) return 'interrupted'
  if (state.waiting) return 'waiting'
  if (state.changed) return 'changed'
  if (state.comparison?.differentScope) return 'scope'
  if (state.comparison?.atEntry) return 'issues'
  if (state.reachedLimit && (state.pending || state.awaitingCheck)) return 'limit'
  if (state.entry === 'unverified') return 'unverified'
  if (state.entry && !state.pending) return 'entry'
  if (state.capacity) return 'capacity'
  if (state.notComparable) return 'notComparable'
  if (state.unchanged) return 'noProgress'
  if (state.pending) return 'pending'
  if (state.awaitingCheck) return 'unverified'
  return 'reviewed'
}
