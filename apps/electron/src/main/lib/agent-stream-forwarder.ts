import type { AgentStreamEvent, AgentStreamPayload, SDKMessage } from '@proma/shared'

export const FOREGROUND_PARTIAL_INTERVAL_MS = 50
export const BACKGROUND_PARTIAL_INTERVAL_MS = 250
const FOREGROUND_THINKING_INTERVAL_MS = 16

type TimerHandle = ReturnType<typeof setTimeout>

interface PendingPartial {
  event: AgentStreamEvent
  send: (event: AgentStreamEvent) => void
  hasThinkingText: boolean
  timer?: TimerHandle
}

export interface AgentStreamForwarderOptions {
  now?: () => number
  schedule?: (callback: () => void, delayMs: number) => TimerHandle
  cancel?: (timer: TimerHandle) => void
}

function isPartialAssistantPayload(payload: AgentStreamPayload): boolean {
  if (payload.kind === 'sdk_delta') return true
  return payload.kind === 'sdk_message'
    && (payload.message as SDKMessage & { _partial?: unknown })._partial === true
}

/**
 * 在 main → renderer 边界合并 Pi 的原生 Delta。
 *
 * 前台思考文字在空闲时立即发送，连续到达时每 16ms 合并一批。
 * 其他前台增量保持 20fps，后台 4fps；终态消息总是先排空之前的增量。
 */
export class AgentStreamForwarder {
  private readonly pending = new Map<string, PendingPartial>()
  private readonly lastSentAt = new Map<string, number>()
  private readonly now: () => number
  private readonly schedule: (callback: () => void, delayMs: number) => TimerHandle
  private readonly cancel: (timer: TimerHandle) => void

  constructor(options: AgentStreamForwarderOptions = {}) {
    this.now = options.now ?? Date.now
    this.schedule = options.schedule ?? ((callback, delayMs) => setTimeout(callback, delayMs))
    this.cancel = options.cancel ?? clearTimeout
  }

  forward(
    event: AgentStreamEvent,
    send: (event: AgentStreamEvent) => void,
    foreground: boolean,
  ): void {
    const { sessionId, payload } = event
    if (!isPartialAssistantPayload(payload)) {
      // 保持 Delta 与紧随其后的终态/状态事件顺序，避免 permission 或 result 抢掉待发送 Delta。
      if (this.pending.has(sessionId)) this.emit(sessionId)
      this.clear(sessionId)
      send(event)
      return
    }

    const hasThinkingText = payload.kind === 'sdk_delta' && payload.delta.deltas.some(
      (delta) => delta.type === 'thinking_delta' && delta.delta.length > 0,
    )
    let existing = this.pending.get(sessionId)
    let nextEvent = event
    if (existing) {
      if (
        existing.event.payload.kind === 'sdk_delta'
        && payload.kind === 'sdk_delta'
        && existing.event.payload.delta.uuid === payload.delta.uuid
        && existing.event.payload.delta.runStartedAt === payload.delta.runStartedAt
        && existing.event.payload.delta.runGeneration === payload.delta.runGeneration
      ) {
        const current = existing.event.payload.delta
        nextEvent = {
          ...event,
          payload: {
            kind: 'sdk_delta',
            delta: {
              ...payload.delta,
              deltas: [...current.deltas, ...payload.delta.deltas],
            },
          },
        }
      } else if (existing.event.payload.kind === 'sdk_delta') {
        this.emit(sessionId)
        existing = undefined
      }
      if (existing) {
        const accelerate = foreground && hasThinkingText && !existing.hasThinkingText
        existing.event = nextEvent
        existing.send = send
        existing.hasThinkingText ||= hasThinkingText
        if (accelerate) this.reprioritize(sessionId, true)
        return
      }
    }

    const pending: PendingPartial = { event, send, hasThinkingText }
    this.pending.set(sessionId, pending)
    this.schedulePending(sessionId, pending, foreground)
  }

  /** 会话切换前后台时按新频率重排尚未发送的快照。 */
  reprioritize(sessionId: string, foreground: boolean): void {
    const pending = this.pending.get(sessionId)
    if (!pending) return
    if (pending.timer) this.cancel(pending.timer)
    this.schedulePending(sessionId, pending, foreground)
  }

  /** 当前会话切到前台时立即交付已合并快照，避免等待后台的 250ms 窗口。 */
  promote(sessionId: string): void {
    if (this.pending.has(sessionId)) this.emit(sessionId)
  }

  clear(sessionId: string): void {
    const pending = this.pending.get(sessionId)
    if (pending?.timer) this.cancel(pending.timer)
    this.pending.delete(sessionId)
    this.lastSentAt.delete(sessionId)
  }

  private schedulePending(sessionId: string, pending: PendingPartial, foreground: boolean): void {
    const elapsed = this.now() - (this.lastSentAt.get(sessionId) ?? -Infinity)
    let intervalMs = foreground ? FOREGROUND_PARTIAL_INTERVAL_MS : BACKGROUND_PARTIAL_INTERVAL_MS
    if (foreground && pending.hasThinkingText) {
      intervalMs = FOREGROUND_THINKING_INTERVAL_MS
      if (elapsed >= intervalMs) {
        this.emit(sessionId)
        return
      }
    }
    pending.timer = this.schedule(() => this.emit(sessionId), Math.max(0, intervalMs - elapsed))
  }

  private emit(sessionId: string): void {
    const pending = this.pending.get(sessionId)
    if (!pending) return
    this.pending.delete(sessionId)
    if (pending.timer) this.cancel(pending.timer)
    this.lastSentAt.set(sessionId, this.now())
    pending.send(pending.event)
  }
}
