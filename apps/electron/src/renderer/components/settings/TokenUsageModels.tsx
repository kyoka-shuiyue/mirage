import * as React from 'react'
import { SlidersHorizontal } from 'lucide-react'
import type { TokenModelPrice, TokenUsageModelRow } from '@proma/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cacheHitRate, formatCost, formatExactTokens, formatHitRate, formatShare } from './token-usage-format'

const priceFields = [
  ['input', '普通输入'], ['output', '输出'], ['cacheRead', '缓存读取'], ['cacheWrite', '缓存写入'],
] as const
export type SavePrice = (model: string, price: TokenModelPrice) => Promise<void>

function PriceEditor({ row, save, close }: { row: TokenUsageModelRow; save: SavePrice; close: () => void }): React.ReactElement {
  const [values, setValues] = React.useState(() => Object.fromEntries(priceFields.map(([k]) => [k, row.unitPrice ? String(row.unitPrice[k]) : ''])))
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState('')
  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (saving) return
    const rate: TokenModelPrice = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    for (const [k, label] of priceFields) {
      const raw = (values[k] ?? '').trim()
      const v = Number(raw)
      if (!raw || !Number.isFinite(v) || v < 0 || v > Number.MAX_SAFE_INTEGER) { setError(label + '单价须为非负数'); return }
      rate[k] = v
    }
    setSaving(true)
    try { await save(row.modelId, rate); close() }
    catch (e) { setError(e instanceof Error ? e.message : '单价保存失败'); setSaving(false) }
  }
  return <form className="tu-editor" aria-label={'修改 ' + row.modelId + ' 单价'} onSubmit={e => void submit(e)} noValidate>
    <b>模型单价</b><span>美元 / 百万 Token</span>
    <div className="tu-rate-inputs">{priceFields.map(([k, label], i) => <label key={k}>{label}
      <Input type="number" min="0" step="any" inputMode="decimal" autoFocus={i === 0} disabled={saving}
        value={values[k] ?? ''} onChange={e => { setValues({ ...values, [k]: e.target.value }); setError('') }} />
    </label>)}</div>
    {error && <p role="alert">{error}</p>}
    <div className="tu-editor-actions"><Button size="sm" type="button" variant="ghost" disabled={saving} onClick={close}>取消</Button>
      <Button size="sm" type="submit" disabled={saving}>{saving ? '保存中…' : '保存单价'}</Button></div>
  </form>
}

export function UsageModels({ rows, save, compact = false }: {
  rows: TokenUsageModelRow[]; save?: SavePrice; compact?: boolean
}): React.ReactElement {
  const [editing, setEditing] = React.useState<string>()
  return <div className={'tu-models' + (compact ? ' tu-models-nested' : '')}>
    <div className="tu-model-line tu-table-head"><span>模型</span><span>用量 / 占比</span><span>命中率</span><span>费用</span>{save && <span />}</div>
    {rows.map(row => <React.Fragment key={row.modelId}>
      <div className="tu-model-line" data-model={row.modelId}>
        <div className="tu-model-title"><b>{row.modelId}</b><div className="tu-bar"><i style={{ width: row.share * 100 + '%' }} /></div></div>
        <div><b>{formatExactTokens(row.total)}</b><small>{formatShare(row.share)}</small></div>
        <span>{formatHitRate(cacheHitRate(row))}</span><span className={row.cost === undefined ? 'tu-unpriced' : ''}>{formatCost(row.cost)}</span>
        {save && <button className="tu-edit" aria-label={'修改 ' + row.modelId + ' 单价'} aria-expanded={editing === row.modelId}
          onClick={() => setEditing(editing === row.modelId ? undefined : row.modelId)}><SlidersHorizontal size={14} /><span>调价</span></button>}
      </div>
      {editing === row.modelId && save && <PriceEditor row={row} save={save} close={() => setEditing(undefined)} />}
    </React.Fragment>)}
  </div>
}
