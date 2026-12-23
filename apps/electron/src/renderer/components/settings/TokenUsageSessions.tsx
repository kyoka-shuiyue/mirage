import * as React from 'react'
import { ChevronRight, CornerDownRight, ExternalLink } from 'lucide-react'
import type { TokenUsageFamily, TokenUsageSessionRow } from '@proma/shared'
import { Button } from '@/components/ui/button'
import { UsageModels } from './TokenUsageModels'
import { formatCost, formatExactTokens, formatShare, formatTokens, summarizeModelIds } from './token-usage-format'

function sessionCost(row: TokenUsageSessionRow): string {
  if (row.cost !== undefined) return formatCost(row.cost)
  const priced = row.models.filter(m => m.cost !== undefined)
  return priced.length ? formatCost(priced.reduce((v, m) => v + (m.cost ?? 0), 0)) + ' + 未计价' : '未计价'
}

export function UsageSessions({ rows, total, open }: {
  rows: TokenUsageFamily[]; total: number; open: (row: TokenUsageSessionRow) => void
}): React.ReactElement {
  const [limit, setLimit] = React.useState(8)
  return <div className="tu-sessions">
    <div className="tu-session-line tu-table-head"><span>会话</span><span /><span>用量 / 占比</span><span>估算费用</span></div>
    {rows.slice(0, limit).map(row =>
      <details key={row.sessionId} className="tu-session" data-session={row.sessionId}>
        <summary className="tu-session-line">
          <div className="tu-session-name"><ChevronRight size={14} aria-hidden /><div><b>{row.title}</b>
            <small>{row.kind === 'chat' ? 'Chat' : 'Agent'}{row.children.length > 0 && ' · ' + row.children.length + ' 个子 Agent'} · {summarizeModelIds(row.models, 1)} · {row.records} 次调用</small></div></div>
          <div className="tu-bar" aria-hidden><i style={{ width: (total ? row.total / total * 100 : 0) + '%' }} /></div>
          <div><b>{formatTokens(row.total)}</b><small>{formatShare(row.total / total)}</small></div><span>{sessionCost(row)}</span>
        </summary>
        <div className="tu-session-detail">
          <div className="tu-session-equation"><span>合计 <b>{formatExactTokens(row.total)}</b> = 主对话 <b>{formatExactTokens(row.ownTotal)}</b> + 子 Agent <b>{formatExactTokens(row.total - row.ownTotal)}</b></span>
            <button className="tu-link" onClick={() => open(row)}>打开会话 <ExternalLink size={12} /></button></div>
          <h4>会话内模型排名{row.children.length > 0 && <small>含子 Agent</small>}</h4>
          <UsageModels rows={row.models} compact />
          {row.children.length > 0 && <div className="tu-children"><h4>子 Agent <small>{row.children.length} 个</small></h4>
            {row.children.map(child => <details key={child.sessionId} className="tu-child" data-child={child.sessionId}>
              <summary><CornerDownRight size={13} aria-hidden /><b>{child.title}</b><span>{formatExactTokens(child.total)} Token</span><ChevronRight size={13} /></summary>
              <UsageModels rows={child.models} compact />
            </details>)}</div>}
        </div>
      </details>)}
    {rows.length > limit && <Button variant="ghost" size="sm" onClick={() => setLimit(n => n + 25)}>继续显示（剩余 {rows.length - limit} 个会话）</Button>}
  </div>
}
