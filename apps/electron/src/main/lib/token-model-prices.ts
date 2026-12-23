import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { TokenModelPrice } from '@proma/shared'
import { findModelPrice } from './model-pricing'
import { readJsonFileSafe, writeJsonFileAtomic } from './safe-file'

const FILE = 'token-model-prices.json'
const fields = ['input', 'output', 'cacheRead', 'cacheWrite'] as const

function validPrice(value: unknown): value is TokenModelPrice {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return fields.every((key) => {
    const rate = row[key]
    return typeof rate === 'number' && Number.isFinite(rate) && rate >= 0 && rate <= Number.MAX_SAFE_INTEGER
  })
}

export function readTokenModelPrices(dir: string): Map<string, TokenModelPrice> {
  const path = join(dir, FILE)
  const data = readJsonFileSafe<{ version: number; prices: Record<string, TokenModelPrice> }>(path)
  if (data === null && !existsSync(path)) return new Map()
  if (!data || data.version !== 1 || !data.prices || typeof data.prices !== 'object' || Array.isArray(data.prices)) {
    throw new Error('本机自定义价目表无法读取')
  }
  const entries = Object.entries(data.prices)
  if (entries.some(([, price]) => !validPrice(price))) throw new Error('本机价目表中有无效单价')
  return new Map(entries)
}

/** 同一主进程内读、合并和原子替换连续执行，两个窗口改不同模型也会保留双方的修改。 */
export function setTokenModelPrice(dir: string, modelId: string, price: TokenModelPrice): void {
  if (typeof modelId !== 'string' || !modelId.trim() || modelId.length > 1024) throw new Error('模型 ID 无效')
  if (!validPrice(price)) throw new Error('四项单价均须为有限的非负数')
  const prices = readTokenModelPrices(dir)
  prices.set(modelId, { input: price.input, output: price.output, cacheRead: price.cacheRead, cacheWrite: price.cacheWrite })
  writeJsonFileAtomic(join(dir, FILE), { version: 1, prices: Object.fromEntries(prices) })
}

export function effectiveModelPrice(modelId: string, overrides: ReadonlyMap<string, TokenModelPrice>): TokenModelPrice | undefined {
  const custom = overrides.get(modelId)
  if (custom) return custom
  const base = findModelPrice(modelId)
  if (!base || (base.input === null && base.output === null)) return undefined
  return { input: base.input ?? 0, output: base.output ?? 0, cacheRead: base.cacheRead ?? 0, cacheWrite: base.cacheWrite ?? 0 }
}
