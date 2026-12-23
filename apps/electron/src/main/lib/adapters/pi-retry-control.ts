import type { RetryAttempt } from '@proma/shared'

/** 保留旧调用方导入；Pi native retry 从第一次安排时就向 UI 展示。 */
export const PI_RETRY_VISIBILITY_THRESHOLD = 0

/** 将 Pi native retry 与当前 renderer stream 绑定，拒绝迟到事件污染下一轮。 */
export interface PiRetryEventContext {
  runStartedAt: number
}

interface PiRetryMetadata {
  attempt: number
  /** 当前连续失败段的上限；observer 从对应 start 事件继承。 */
  maxAttempts: number
  /** 当前顶层 run 内累计已安排的 retry 次数，不代表总预算。 */
  totalAttempt?: number
  runStartedAt: number
}

export type PiRetryUpdate =
  | ({ status: 'starting'; delaySeconds: number; reason: string; scheduledAt: number } & PiRetryMetadata)
  | ({ status: 'attempt'; attemptData: RetryAttempt } & PiRetryMetadata)
  | ({ status: 'cleared' } & PiRetryMetadata)
  | ({ status: 'failed'; attemptData: RetryAttempt } & PiRetryMetadata)
  | ({ status: 'cancelled'; reason: string } & PiRetryMetadata)

interface PiNativeRetryDetails {
  attempt: number
  maxAttempts?: number
  delayMs?: number
  errorMessage?: string
}

export type PiNativeRetryEvent =
  | ({ type: 'auto_retry_start' } & PiNativeRetryDetails)
  | ({ type: 'auto_retry_end'; success: boolean; finalError?: string } & PiNativeRetryDetails)

export interface PiRetryObserver {
  onEvent: (nativeEvent: PiNativeRetryEvent) => void
  requestStarted: () => void
  clear: () => void
}

/**
 * Pi native retry 的终态事件门控。
 *
 * Pi 在判定可重试时会先结束一次失败的 agent loop，再在同一 transcript 上 continue。
 * 在确认 `willRetry` 前，调用方不能把 error 或 result 当作最终状态交给外层编排器。
 */
export function createPiRetryTerminalGate<T>(): {
  defer: (error: T) => void
  peek: () => T | undefined
  settle: (willRetry: boolean) => T | undefined
} {
  let pendingError: T | undefined

  return {
    defer(error) {
      pendingError = error
    },
    peek() {
      return pendingError
    },
    settle(willRetry) {
      const terminalError = willRetry ? undefined : pendingError
      pendingError = undefined
      return terminalError
    },
  }
}

function retryMetadata(
  event: PiNativeRetryDetails,
  context: PiRetryEventContext,
  totalAttempt?: number,
  maxAttempts = event.maxAttempts ?? event.attempt,
): PiRetryMetadata {
  return {
    attempt: event.attempt,
    maxAttempts,
    ...(totalAttempt == null ? {} : { totalAttempt }),
    runStartedAt: context.runStartedAt,
  }
}

function retryAttempt(
  event: PiNativeRetryDetails,
  timestamp: number,
  errorMessage: string,
  totalAttempt?: number,
): RetryAttempt {
  return {
    attempt: event.attempt,
    ...(totalAttempt == null ? {} : { totalAttempt }),
    timestamp,
    reason: errorMessage,
    errorMessage,
    // 这里记录的是本次 retry 实际开始前已经等待的退避时间。
    delaySeconds: (event.delayMs ?? 0) / 1_000,
  }
}

function isRetryCancelled(error: string | undefined): boolean {
  return error?.trim().toLowerCase() === 'retry cancelled'
}

/**
 * 保留旧的无状态映射接口，供尚未切换到 observer 的调用方使用。
 * 无法从单个 native event 推断顶层累计次数或 retry 总预算，因此不填这两个字段。
 */
export function mapPiNativeRetryEvent(
  event: PiNativeRetryEvent,
  context: PiRetryEventContext,
  timestamp = Date.now(),
): PiRetryUpdate[] {
  const metadata = retryMetadata(event, context)

  if (event.type === 'auto_retry_start') {
    return [{
      status: 'starting',
      ...metadata,
      scheduledAt: timestamp,
      delaySeconds: (event.delayMs ?? 0) / 1_000,
      reason: event.errorMessage ?? '未知错误',
    }]
  }

  if (event.success) {
    return [{ status: 'cleared', ...metadata }]
  }

  const error = event.finalError ?? '未知错误'
  if (isRetryCancelled(error)) {
    return [{ status: 'cancelled', ...metadata, reason: error }]
  }

  return [{
    status: 'failed',
    ...metadata,
    attemptData: retryAttempt(event, timestamp, error),
  }]
}

interface ActivePiRetry {
  details: PiNativeRetryDetails
  totalAttempt: number
  awaitingRequestStart: boolean
  attemptData?: RetryAttempt
}

/**
 * 将 schedule 与真实请求开始分开记录。只由 requestStarted 发出 retry_attempt，
 * 因此退避等待期间中断不会被显示成一次已经发出的请求。
 */
export function createPiRetryObserver(
  context: PiRetryEventContext,
  onUpdate: (update: PiRetryUpdate) => void,
  now: () => number = Date.now,
): PiRetryObserver {
  let totalAttempt = 0
  let activeRetry: ActivePiRetry | undefined
  let cleared = false

  const observer: PiRetryObserver = {
    onEvent(nativeEvent) {
      if (cleared) return

      if (nativeEvent.type === 'auto_retry_start') {
        totalAttempt += 1
        activeRetry = {
          details: nativeEvent,
          totalAttempt,
          awaitingRequestStart: true,
        }
        onUpdate({
          status: 'starting',
          ...retryMetadata(nativeEvent, context, totalAttempt),
          scheduledAt: now(),
          delaySeconds: (nativeEvent.delayMs ?? 0) / 1_000,
          reason: nativeEvent.errorMessage ?? '未知错误',
        })
        return
      }

      const currentRetry = activeRetry?.details.attempt === nativeEvent.attempt ? activeRetry : undefined
      const metadata = retryMetadata(
        nativeEvent,
        context,
        currentRetry?.totalAttempt ?? totalAttempt,
        currentRetry?.details.maxAttempts,
      )

      if (nativeEvent.success) {
        onUpdate({ status: 'cleared', ...metadata })
        activeRetry = undefined
        return
      }

      const error = nativeEvent.finalError ?? '未知错误'
      if (isRetryCancelled(error)) {
        onUpdate({ status: 'cancelled', ...metadata, reason: error })
        activeRetry = undefined
        return
      }

      const attemptData = currentRetry?.attemptData
        ? {
            ...currentRetry.attemptData,
            reason: error,
            errorMessage: error,
          }
        : retryAttempt(
            nativeEvent,
            now(),
            error,
            currentRetry?.totalAttempt ?? totalAttempt,
          )
      onUpdate({ status: 'failed', ...metadata, attemptData })
      activeRetry = undefined
    },

    requestStarted() {
      if (cleared || !activeRetry?.awaitingRequestStart) return

      const retry = activeRetry
      retry.awaitingRequestStart = false
      retry.attemptData = retryAttempt(
        retry.details,
        now(),
        retry.details.errorMessage ?? '未知错误',
        retry.totalAttempt,
      )
      onUpdate({
        status: 'attempt',
        ...retryMetadata(retry.details, context, retry.totalAttempt),
        attemptData: retry.attemptData,
      })
    },

    clear() {
      cleared = true
      activeRetry = undefined
    },
  }

  return observer
}
