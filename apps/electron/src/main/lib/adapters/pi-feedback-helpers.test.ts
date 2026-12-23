import { describe, expect, test } from 'bun:test'
import type { AgentInputReceipt } from '@proma/shared'
import { PiInputReceiptTracker } from './pi-input-receipts'
import { readMirageToolProgress } from './pi-tool-progress'

describe('追加输入的实际采用回执', () => {
  test('给定相同文本的两个 UUID，实际进入上下文时按 FIFO 确认且不携带正文', () => {
    const receipts: AgentInputReceipt[] = []
    const tracker = new PiInputReceiptTracker((receipt) => receipts.push(receipt))
    tracker.register('private text', 'u1')
    tracker.register('private text', 'u2')
    tracker.consume('unrelated')
    tracker.consume('private text')
    tracker.consume('private text')
    tracker.consume('private text')
    expect(receipts.map(({ messageId, status }) => [messageId, status])).toEqual([
      ['u1', 'queued'], ['u2', 'queued'], ['u1', 'consumed'], ['u2', 'consumed'],
    ])
    expect(JSON.stringify(receipts)).not.toContain('private text')
  })

  test('给定处理器接管或运行结束，未消费输入有明确终态且不会再次确认', () => {
    const receipts: AgentInputReceipt[] = []
    const tracker = new PiInputReceiptTracker((receipt) => receipts.push(receipt))
    const handled = tracker.register('handled', 'u1')
    tracker.settle(handled, 'handled')
    tracker.register('queued', 'u2')
    tracker.clear()
    tracker.clear()
    tracker.consume('queued')
    expect(receipts.map(({ status }) => status)).toEqual(['queued', 'handled', 'queued', 'cancelled'])
    expect(tracker.register('no uuid', undefined)).toBeUndefined()
  })
})

describe('工具进度只传显式阶段', () => {
  test('给定原始输出、图片或任意 details，不将内容当作用户进度', () => {
    expect(readMirageToolProgress({ content: [{ type: 'text', text: 'secret stdout' }], details: { token: 'secret' } })).toBeUndefined()
    expect(readMirageToolProgress({ content: [{ type: 'image', data: 'base64' }] })).toBeUndefined()
    expect(readMirageToolProgress(null)).toBeUndefined()
  })

  test('给定显式阶段，限制长度并拒绝非有限耗时', () => {
    const result = readMirageToolProgress({ details: { mirageProgress: { label: `阶段\n${'a'.repeat(200)}`, elapsedSeconds: Infinity } } })
    expect(result?.label?.length).toBe(160)
    expect(result?.label).not.toContain('\n')
    expect(result?.elapsedSeconds).toBeUndefined()
    expect(readMirageToolProgress({ details: { mirageProgress: { elapsedSeconds: -2 } } })?.elapsedSeconds).toBe(0)
  })
})
