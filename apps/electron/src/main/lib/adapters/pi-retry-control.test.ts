import { describe, expect, it } from 'bun:test'
import {
  createPiRetryObserver,
  createPiRetryTerminalGate,
  mapPiNativeRetryEvent,
} from './pi-retry-control'
import type { PiRetryUpdate } from './pi-retry-control'

const context = { runStartedAt: 100 }

function scheduledRetry(attempt = 1) {
  return {
    type: 'auto_retry_start' as const,
    attempt,
    maxAttempts: 3,
    delayMs: 2_000,
    errorMessage: '503 overloaded',
  }
}

function createHarness(now: () => number = () => 1_000) {
  const updates: PiRetryUpdate[] = []
  const observer = createPiRetryObserver(context, update => updates.push(update), now)
  return { observer, updates }
}

describe('Pi retry feedback', () => {
  it('displays the first retry and keeps the legacy event mapper usable', () => {
    const updates = mapPiNativeRetryEvent(scheduledRetry(), context, 1_200)

    expect(updates).toHaveLength(1)
    expect(updates[0]).toMatchObject({
      status: 'starting',
      attempt: 1,
      maxAttempts: 3,
      scheduledAt: 1_200,
      delaySeconds: 2,
      reason: '503 overloaded',
    })
    expect(updates[0]).not.toHaveProperty('maxTotalAttempts')
  })

  it('keeps a scheduled retry separate from an actual request attempt', () => {
    const { observer, updates } = createHarness()

    observer.onEvent(scheduledRetry())

    expect(updates.map(update => update.status)).toEqual(['starting'])
  })

  it('emits one attempt with the real request start time', () => {
    let timestamp = 2_000
    const { observer, updates } = createHarness(() => timestamp)

    observer.onEvent(scheduledRetry())
    observer.requestStarted()
    observer.requestStarted()

    expect(updates.map(update => update.status)).toEqual(['starting', 'attempt'])
    const attempt = updates[1]
    if (!attempt || attempt.status !== 'attempt') throw new Error('expected retry attempt')
    expect(attempt).toMatchObject({ status: 'attempt', totalAttempt: 1 })
    expect(attempt.attemptData.timestamp).toBe(2_000)
    expect(attempt.attemptData.totalAttempt).toBe(1)
    expect(attempt).not.toHaveProperty('maxTotalAttempts')
  })

  it('accumulates retry count across a successful segment and a later failure segment', () => {
    let timestamp = 3_000
    const { observer, updates } = createHarness(() => timestamp++)

    observer.onEvent(scheduledRetry(1))
    observer.requestStarted()
    observer.onEvent({ type: 'auto_retry_end', attempt: 1, success: true })

    observer.onEvent(scheduledRetry(1))
    observer.requestStarted()
    observer.onEvent({
      type: 'auto_retry_end',
      attempt: 1,
      success: false,
      finalError: '503 still overloaded',
    })

    expect(updates.map(update => update.status)).toEqual([
      'starting', 'attempt', 'cleared', 'starting', 'attempt', 'failed',
    ])
    expect(updates.map(update => update.totalAttempt)).toEqual([1, 1, 1, 2, 2, 2])
    expect(updates.every(update => !('maxTotalAttempts' in update))).toBe(true)
    const failed = updates[5]
    if (!failed || failed.status !== 'failed') throw new Error('expected retry failure')
    expect(failed.attemptData.timestamp).toBe(3_003)
    expect(failed.attemptData.reason).toBe('503 still overloaded')
    expect(failed.attemptData.maxTotalAttempts).toBeUndefined()
  })

  it('maps retry cancellation to cancelled without reporting a failed attempt', () => {
    const { observer, updates } = createHarness()

    observer.onEvent(scheduledRetry())
    observer.onEvent({
      type: 'auto_retry_end',
      attempt: 1,
      success: false,
      finalError: 'Retry cancelled',
    })

    expect(updates.map(update => update.status)).toEqual(['starting', 'cancelled'])
    expect(updates.some(update => update.status === 'failed')).toBe(false)
    const legacyUpdate = mapPiNativeRetryEvent({
      type: 'auto_retry_end',
      attempt: 1,
      success: false,
      finalError: 'Retry cancelled',
    }, context, 1_300)
    expect(legacyUpdate[0]?.status).toBe('cancelled')
  })

  it('ignores request starts and late native events after clear', () => {
    const { observer, updates } = createHarness()

    observer.onEvent(scheduledRetry())
    observer.clear()
    observer.requestStarted()
    observer.onEvent({ type: 'auto_retry_end', attempt: 1, success: true })

    expect(updates.map(update => update.status)).toEqual(['starting'])
  })

  it('preserves the terminal retry gate behavior', () => {
    const gate = createPiRetryTerminalGate<string>()

    gate.defer('pending terminal error')
    expect(gate.peek()).toBe('pending terminal error')
    expect(gate.settle(true)).toBeUndefined()
    expect(gate.peek()).toBeUndefined()

    gate.defer('final terminal error')
    expect(gate.settle(false)).toBe('final terminal error')
  })
})
