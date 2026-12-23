import type { AgentInputReceipt } from '@proma/shared'

interface PendingInput {
  id: number
  prompt: string
  messageId: string
}

/** 按实际进入 transcript 的时点确认输入；相同文本按 FIFO 对应各自 UUID。 */
export class PiInputReceiptTracker {
  private nextId = 1
  private readonly pending = new Map<number, PendingInput>()

  constructor(private readonly publish: (receipt: AgentInputReceipt) => void) {}

  register(prompt: string, messageId: string | undefined): number | undefined {
    if (!messageId) return undefined
    const id = this.nextId++
    this.pending.set(id, { id, prompt, messageId })
    this.emit(messageId, 'queued')
    return id
  }

  consume(prompt: string): void {
    const entry = [...this.pending.values()].find((item) => item.prompt === prompt)
    if (entry) this.settle(entry.id, 'consumed')
  }

  settle(id: number | undefined, status: Exclude<AgentInputReceipt['status'], 'queued'>): void {
    if (id === undefined) return
    const entry = this.pending.get(id)
    if (!entry) return
    this.pending.delete(id)
    this.emit(entry.messageId, status)
  }

  clear(): void {
    for (const id of this.pending.keys()) this.settle(id, 'cancelled')
  }

  private emit(messageId: string, status: AgentInputReceipt['status']): void {
    this.publish({ messageId, status, timestamp: Date.now() })
  }
}
