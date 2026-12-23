import * as React from 'react'
import { TOKEN_KINDS, bucketShares, formatExactTokens, formatShare, type TokenBuckets } from './token-usage-format'

/** 会话和设置使用相同的颜色、顺序与精度。条形只表达构成，数值始终可读。 */
export function TokenBreakdown({ counts, compact = false }: { counts: TokenBuckets; compact?: boolean }): React.ReactElement {
  const shares = bucketShares(counts)
  return <div aria-label="四类 Token 占比" className="space-y-3 tabular-nums">
    <div aria-hidden className="flex h-2 overflow-hidden rounded-full bg-muted">
      {TOKEN_KINDS.map(({ kind, color }) => <span key={kind} className="motion-safe:transition-[width] motion-safe:duration-200"
        style={{ background: color, width: shares[kind] * 100 + '%' }} />)}
    </div>
    <div className={compact ? 'space-y-1.5' : 'tu-buckets'}>
      {TOKEN_KINDS.map(({ kind, color, label }) => (
        <div key={kind} data-testid={'token-type-' + kind} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          <i aria-hidden className="size-2 shrink-0 rounded-sm" style={{ background: color }} />
          <span className="text-muted-foreground">{label}</span>
          <b className={compact ? 'ml-auto font-medium' : 'font-medium'}>{formatExactTokens(counts[kind])}</b>
          <span className={compact ? 'w-14 text-right text-muted-foreground' : 'text-muted-foreground'}>{formatShare(shares[kind])}</span>
        </div>
      ))}
    </div>
  </div>
}
