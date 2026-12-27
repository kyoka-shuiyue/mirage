import type { ReactElement } from 'react'
import { ArrowRight, CircleAlert, ScanLine, SquareCheck } from 'lucide-react'
import type { TabContinuationReason, TabReviewComparison, TabReviewEntry, TabReviewReport } from '@proma/shared'
import { cn } from '@/lib/utils'

const stopLabels: Record<TabReviewReport['stop'], string> = {
  entry: '已核对交付入口', limit: '达到本次复核上限', noProgress: '没有新的核验结果，已停止重复检查',
  pending: '仍有待核验项', scope: '核对范围或来源有变，不能直接判定改善',
  waiting: '等待你的确认或补充', reviewed: '没有新的自动复核项', unverified: '仍缺最终复验',
  changed: '复核时文件发生变化，已停止', interrupted: '本次复核已中断', capacity: '已为收尾保留余量',
  notComparable: '两次检查条件不同，尚不能对照',
  issues: '交付表仍有差异',
}

const measurements: Record<TabReviewComparison['metric'], [string, string]> = {
  net: ['净额不符', '条'], columns: ['列数不符', '条'], repetition: ['重复长行', '处'],
  titleRange: ['标题亮度跨度', ''], views: ['观察画面', '个'], characters: ['正文长度', '字'], lines: ['非空行', '行'],
}
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000

/** 历史记录可以来自旧版或手动导入。只接收合法的计数及枚举，不回显未知值。 */
export function usableReviewReport(value?: TabReviewReport): TabReviewReport | undefined {
  if (!value || typeof value.stop !== 'string' || !Object.hasOwn(stopLabels, value.stop)) return
  const { limit, remainingFiles, comparison: metric, preference } = value
  if (limit !== undefined && (!count(limit) || limit < 5 || limit > 20)) return
  if (preference !== undefined && preference !== 'original' && preference !== 'candidate') return
  if (remainingFiles !== undefined && (!Array.isArray(remainingFiles) || remainingFiles.length < 2
    || remainingFiles.length > 21 || !remainingFiles[0] || !remainingFiles.every(n => count(n) && n <= remainingFiles[0]!))) return
  if (metric !== undefined) {
    if (!metric || typeof metric.metric !== 'string' || !Object.hasOwn(measurements, metric.metric) || !count(metric.before)) return
    if (![metric.after, metric.records, metric.nextRecords, metric.checked, metric.nextChecked].every(n => n === undefined || count(n))) return
    if (metric.tableCount !== undefined && (!count(metric.tableCount) || metric.tableCount < 2 || metric.tableCount > 16
      || (metric.metric !== 'columns' && metric.metric !== 'net'))) return
    if (metric.entryReads !== undefined && (!metric.tableCount || !count(metric.entryReads)
      || metric.entryReads > metric.tableCount || (metric.entryReads !== metric.tableCount
        && (metric.atEntry !== undefined || value.stop === 'entry' || value.stop === 'reviewed')))) return
    if (metric.differentScope !== undefined && metric.differentScope !== true) return
    if (metric.atEntry !== undefined && (!count(metric.atEntry) || metric.differentScope
      || (metric.metric !== 'columns' && metric.metric !== 'net') || metric.after === undefined
      || !metric.records || metric.nextRecords !== metric.records || metric.atEntry > metric.records
      || (metric.metric === 'net' && (metric.checked !== metric.records || metric.nextChecked !== metric.records)))) return
    if ((metric.checked ?? 0) > (metric.records ?? 0) || (metric.nextChecked ?? 0) > (metric.nextRecords ?? 0)) return
    if (metric.metric === 'net' && (!metric.checked || metric.before > metric.checked
      || (metric.after ?? 0) > (metric.nextChecked ?? 0))) return
  }
  if (value.stop === 'issues' && !metric?.atEntry) return
  if (metric?.atEntry && (value.stop === 'entry' || value.stop === 'reviewed')) return
  return value
}

/** 收起明细后仍能分清完成清单和核验交付物。只取当前轮记录。 */
export function reviewNotice(report?: TabReviewReport): string | undefined {
  if (!report) return
  const left = report.remainingFiles?.at(-1)
  if (left) return left + ' 份待核对'
  if (report.stop === 'scope') return '核对范围有变'
  if (report.stop === 'issues' && report.comparison?.atEntry) {
    return report.comparison.atEntry + ' 条' + measurements[report.comparison.metric][0]
  }
  if (report.stop === 'unverified' || report.stop === 'notComparable') return '仍待复验'
  if (report.stop === 'changed') return '文件已变更'
  if (report.stop === 'limit') return '复核达到上限'
  if (report.stop === 'waiting') return '等待确认'
  if (report.stop === 'noProgress') return '未获新证据'
  if (report.stop === 'interrupted') return '复核已中断'
  if (report.stop === 'pending') return '仍待核对'
}

export function reviewStepLabel(key: TabContinuationReason, label: string, report?: TabReviewReport): string {
  const kind = report?.comparison?.metric
  if (kind === 'net' || kind === 'columns') {
    if (key === 'refine') return kind === 'net' ? '核对差额' : '检查错列'
    if (key === 'compare') return kind === 'net' ? '对照复算' : '对照表格'
  }
  return label
}

function scopeNote({ records, nextRecords, checked, nextChecked, tableCount, metric }: TabReviewComparison): string {
  if (records === undefined || nextRecords === undefined) return '未能确认改稿的完整记录'
  if (records !== nextRecords) {
    const difference = nextRecords - records
    return '改稿' + (difference < 0 ? '少' : '多') + '了 ' + Math.abs(difference) + ' 条记录（' + records + ' → ' + nextRecords + '）'
  }
  if (metric === 'net') {
    if (nextChecked !== records) return '改稿只能复算 ' + (nextChecked ?? 0) + ' / ' + records + ' 条'
    if (checked !== records) return '原稿只能复算 ' + (checked ?? 0) + ' / ' + records + ' 条'
    if (tableCount) return '同为 ' + records + ' 条，归属表或核算依据有变'
    return '同为 ' + records + ' 条，净额以外的字段有变'
  }
  if (tableCount) return '总数不变，各表的范围或检查条件有变'
  return '改稿的检查条件有变'
}

function Measure({ item }: { item: TabReviewComparison }): ReactElement {
  const { before, after, metric, records, checked, atEntry } = item
  const finalChanged = atEntry !== undefined && after !== undefined && atEntry !== after && !item.differentScope
  const [label, unit] = measurements[metric]
  const changed = !!item.differentScope
  const coverage = changed
    ? scopeNote(item)
    : metric === 'net' ? '已复算 ' + checked + (records !== checked ? ' / ' + records : '') + ' 条'
    : metric === 'columns' && records ? '已核对 ' + records + ' 条'
    : metric === 'titleRange' ? '范围 0–255，仅供对照' : ''
  return (
    <div data-review-metric={metric} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 tabular-nums">
      <span>{changed && '原稿'}{label}</span>
      <span className="inline-flex flex-wrap items-center gap-1.5 font-medium text-foreground" title={finalChanged ? '原稿 → 改稿 → 交付表' : undefined}>
        <span>{before}{unit && ' ' + unit}</span>
        {after !== undefined && !changed && (
          <>
            <ArrowRight className="size-3.5 text-muted-foreground/80" aria-hidden />
            <span className="sr-only">改稿为</span>
            <span>{after}{unit && ' ' + unit}</span>
          </>
        )}
        {finalChanged && (
          <>
            <ArrowRight className="size-3.5 text-muted-foreground/80" aria-hidden />
            <span className="sr-only">交付表为</span>
            <span data-review-final={atEntry}>{atEntry}{unit && ' ' + unit}</span>
          </>
        )}
      </span>
      {coverage && <span className="text-xs text-muted-foreground">{coverage}</span>}
      {item.tableCount !== undefined && (
        <span className="text-xs text-muted-foreground">{item.entryReads === undefined
          ? '原表 ' + item.tableCount + ' 份' : '交付表回读 ' + item.entryReads + ' / ' + item.tableCount + ' 份'}</span>
      )}
    </div>
  )
}

function FileProgress({ values }: { values: number[] }): ReactElement {
  const total = values[0]!
  const count = values.at(-1)!
  const checked = total - count
  return (
    <div data-review-files={total} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
      <span>文件核对</span>
      <span role="img" aria-label={'每轮待核对份数 ' + values.join('、')} title={'每轮待核对 ' + values.join(' → ') + ' 份'}
        className="flex h-2 w-24 shrink-0 items-stretch gap-0.5 overflow-hidden rounded-[2px]">
        {total <= 24 ? Array.from({ length: total }, (_, i) => (
          <span key={i} className={cn('flex-1 rounded-[1.5px]', i < checked ? 'bg-primary/75' : 'bg-foreground/15')} />
        )) : <span className="h-full w-full bg-foreground/15"><span className="block h-full bg-primary/75" style={{ width: checked * 100 / total + '%' }} /></span>}
      </span>
      <span className="font-medium text-foreground">{checked} / {total} 份</span>
      {count > 0 && <span className="text-xs text-muted-foreground">还有 {count} 份待核对</span>}
    </div>
  )
}

export function TabReviewSummary({ report, entry, entryText, steps }: {
  report: TabReviewReport
  entry?: TabReviewEntry
  entryText?: string
  steps: string[]
}): ReactElement {
  const { stop, comparison, remainingFiles, limit, preference } = report
  const warning = stop !== 'entry' && stop !== 'reviewed'
  const Icon = !warning ? SquareCheck : stop === 'noProgress' || stop === 'waiting' ? ScanLine : CircleAlert
  const end = stop === 'issues' && comparison?.atEntry ? '交付表仍有 ' + comparison.atEntry + ' 条' + measurements[comparison.metric][0]
    : stop === 'limit' && limit ? '已到本次 ' + limit + ' 轮复核上限' : stopLabels[stop]
  const preferenceText = preference === 'original' ? '独立复核建议原稿' : preference === 'candidate' ? '独立复核建议改稿' : ''
  const observed = entry === 'recalculated' && comparison?.metric === 'net' && comparison.atEntry === 0
    ? '交付表 · ' + comparison.records + ' 条净额复算一致' : entryText
  const showEnd = !observed || (stop !== 'entry' && !(entry === 'unverified' && stop === 'unverified'))
  return (
    <div data-review-stop={stop} data-agent-history-selection-excluded="true"
      className="ml-1 space-y-1 border-l-2 border-primary/25 py-0.5 pl-3 text-[13px] leading-5 text-muted-foreground [overflow-wrap:anywhere]">
      {comparison && <Measure item={comparison} />}
      {remainingFiles && <FileProgress values={remainingFiles} />}
      {steps.length > 0 && <p>复核顺序 · {steps.join(' → ')}</p>}
      <div className="flex flex-wrap items-baseline gap-x-1.5">
        <Icon aria-hidden className={cn('size-3.5 shrink-0 self-center', warning ? 'text-muted-foreground' : 'text-primary')} />
        {preferenceText && <span>{preferenceText} ·</span>}
        {observed && <span data-tab-entry={entry}>{observed}</span>}
        {showEnd && <span className={cn(stop === 'issues' && 'text-amber-800 dark:text-amber-300')}>{observed && '· '}{end}</span>}
      </div>
    </div>
  )
}
