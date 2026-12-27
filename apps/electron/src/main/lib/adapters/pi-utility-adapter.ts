import { randomUUID } from 'node:crypto'
import type { ToolDefinition } from '@earendil-works/pi-coding-agent'
import type {
  AgentRuntimeEvent,
  AgentRuntimeRequest,
  AgentRuntimeError,
  SDKMessage,
  SDKUserMessageInput,
  SendQueuedMessageOptions,
} from '@proma/shared'
import {
  AGENT_RUNTIME_METHODS,
} from '@proma/shared'
import type { PermissionResult, CanUseToolOptions } from '../agent-permission-service'
import { AgentRuntimeClient } from '../agent-runtime-client'
import { TAB_AUTO_REVIEW_LIMIT, TAB_MANUAL_REVIEW_LIMIT } from '../agent-tab-policy'
import { validTabReviewMaterial } from '../tab-review-material'
import type { PiAgentQueryOptions } from './pi-agent-adapter'
import { readMirageToolProgress, toolProgressResult } from './pi-tool-progress'

type PendingQuery = {
  queryId: string
  sessionId: string
  input: PiAgentQueryOptions
  mcpTools: Map<string, ToolDefinition>
  client: AgentRuntimeClient
  queue: AsyncEventQueue<SDKMessage>
  accepted: boolean
  ended: boolean
  runtimeFailed: boolean
  tabReviewsClosed: boolean
  tabReviewIds: Set<string>
}

type CapabilityRequest = {
  controller: AbortController
  queryId: string
  tabReview?: boolean
}

type QueryAbortResponse = {
  accepted: boolean
  completed?: boolean
}

type AsyncEventQueue<T> = {
  push: (value: T) => void
  end: () => void
  fail: (error: unknown) => void
  next: () => Promise<IteratorResult<T>>
}

/**
 * Main-process facade for one utility process per active Agent session.
 * Only serializable query data crosses the boundary; Mirage callbacks return
 * through capability RPC so business ownership stays in the main process.
 */
export class PiUtilityAdapter {
  private readonly pendingQueries = new Map<string, PendingQuery>()
  private readonly capabilityAbortControllers = new Map<string, CapabilityRequest>()

  async *query(input: PiAgentQueryOptions): AsyncIterable<SDKMessage> {
    const queryId = randomUUID()
    const client = new AgentRuntimeClient({ sessionId: input.sessionId })
    const pending: PendingQuery = {
      queryId,
      sessionId: input.sessionId,
      input,
      client,
      mcpTools: new Map(),
      queue: createAsyncEventQueue<SDKMessage>(),
      accepted: false,
      ended: false,
      runtimeFailed: false,
      tabReviewsClosed: false,
      tabReviewIds: new Set(),
    }
    this.pendingQueries.set(queryId, pending)
    client.setRequestHandler((request) => {
      if (request.queryId !== queryId || (request.method !== AGENT_RUNTIME_METHODS.CAPABILITY_CANCEL
        && (request.payload as { queryId?: string })?.queryId !== queryId)) {
        throw new Error('运行时请求与当前会话不匹配')
      }
      return this.handleRuntimeRequest(request)
    })
    const unsubscribe = client.onEvent((event) => this.handleRuntimeEvent(event))

    try {
      await client.call(
        AGENT_RUNTIME_METHODS.QUERY_START,
        { queryId, input: serializeQueryInput(input) },
        { queryId },
      )
      pending.accepted = true

      while (true) {
        const result = await pending.queue.next()
        if (result.done) return
        yield result.value
      }
    } catch (error) {
      pending.queue.fail(error)
      throw error
    } finally {
      pending.ended = true
      this.abortCapabilitiesForQuery(queryId)
      unsubscribe()
      this.pendingQueries.delete(queryId)
      if (pending.accepted && !pending.runtimeFailed) {
        await client.call(
          AGENT_RUNTIME_METHODS.QUERY_ABORT,
          { queryId, sessionId: input.sessionId },
          { queryId, timeoutMs: 5_000 },
        ).catch(() => {})
      }
      await client.stop()
    }
  }

  abort(sessionId: string): void {
    // A recovery iterator can be late to release its runtime. Abort every
    // matching query rather than assuming the first map entry owns the session.
    for (const pending of this.pendingQueries.values()) {
      if (pending.sessionId !== sessionId) continue
      pending.tabReviewsClosed = true
      this.abortCapabilitiesForQuery(pending.queryId)
      void pending.client.call<QueryAbortResponse>(
        AGENT_RUNTIME_METHODS.QUERY_ABORT,
        { queryId: pending.queryId, sessionId },
        { queryId: pending.queryId, timeoutMs: 5_000 },
      ).then((result) => {
        if (result.completed !== false) return
        this.failStoppedQuery(pending, new Error('停止 Agent 超时，已关闭卡住的运行时'))
      }).catch((error) => {
        console.warn(`[PiUtilityAdapter] abort failed: sessionId=${sessionId}`, error)
        this.failStoppedQuery(pending, error)
      })
    }
  }

  private failStoppedQuery(pending: PendingQuery, error: unknown): void {
    if (pending.ended || pending.runtimeFailed) return
    pending.runtimeFailed = true
    this.abortCapabilitiesForQuery(pending.queryId)
    pending.queue.fail(error)
    void pending.client.stop()
  }

  private abortCapabilitiesForQuery(queryId: string): void {
    for (const [requestId, capability] of this.capabilityAbortControllers) {
      if (capability.queryId !== queryId) continue
      capability.controller.abort()
      this.capabilityAbortControllers.delete(requestId)
    }
  }

  /** 等待消费端排空已收到的消息时，复核应已停止，不影响其他服务。 */
  private closeTabReviews(pending: PendingQuery): void {
    pending.tabReviewsClosed = true
    for (const requestId of pending.tabReviewIds) {
      const active = this.capabilityAbortControllers.get(requestId)
      if (!active?.tabReview || active.queryId !== pending.queryId) continue
      active.controller.abort()
      this.capabilityAbortControllers.delete(requestId)
    }
  }

  async sendQueuedMessage(
    sessionId: string,
    message: SDKUserMessageInput,
    options?: SendQueuedMessageOptions,
  ): Promise<void> {
    const pending = this.findPending(sessionId)
    if (!pending) throw new Error('当前会话没有正在运行的 Agent')
    const { onAccepted: _onAccepted, ...serializableOptions } = options ?? {}
    await pending.client.call(
      AGENT_RUNTIME_METHODS.QUERY_SEND_QUEUED_MESSAGE,
      { sessionId, message, options: serializableOptions },
      { queryId: pending.queryId },
    )
    options?.onAccepted?.()
  }

  async setPermissionMode(sessionId: string, mode: string): Promise<void> {
    const pending = this.findPending(sessionId)
    if (!pending) return
    await pending.client.call(
      AGENT_RUNTIME_METHODS.QUERY_SET_PERMISSION_MODE,
      { sessionId, mode },
      { queryId: pending.queryId },
    )
  }

  dispose(): void {
    for (const pending of this.pendingQueries.values()) {
      pending.runtimeFailed = true
      pending.queue.fail(new Error('Agent utility stopped'))
      void pending.client.stop()
    }
    this.pendingQueries.clear()
    for (const { controller } of this.capabilityAbortControllers.values()) controller.abort()
    this.capabilityAbortControllers.clear()
  }

  async handleRuntimeRequest(request: AgentRuntimeRequest): Promise<unknown> {
    const payload = request.payload as Record<string, unknown> | undefined
    const queryId = typeof payload?.queryId === 'string' ? payload.queryId : undefined
    const pending = queryId ? this.pendingQueries.get(queryId) : undefined

    if (request.method === AGENT_RUNTIME_METHODS.CAPABILITY_CANCEL) {
      const requestId = typeof payload?.requestId === 'string' ? payload.requestId : ''
      const capability = this.capabilityAbortControllers.get(requestId)
      if (capability && capability.queryId === request.queryId) capability.controller.abort()
      return { accepted: true }
    }

    if (!pending) throw new Error(`No active Agent query: ${queryId ?? 'unknown'}`)

    // 只确认本次运行是否仍启用自动接续，不接受由子进程指定的模型、任务或工具。
    if (request.method === AGENT_RUNTIME_METHODS.CAPABILITY_TAB_CAN_CONTINUE) {
      if (!pending.input.tabCompletion?.auto || !pending.input.canContinueTab || pending.ended || pending.runtimeFailed
        || pending.tabReviewsClosed || request.sessionId !== pending.sessionId || payload?.sessionId !== pending.sessionId
        || request.queryId !== pending.queryId) return false
      const allowed = await pending.input.canContinueTab()
      return allowed === true && !pending.tabReviewsClosed && !pending.ended && !pending.runtimeFailed
    }

    if (request.method === AGENT_RUNTIME_METHODS.CAPABILITY_TAB_REVIEW) {
      const prompt = payload?.prompt
      const material = payload?.material
      const extended = pending.tabReviewIds.size >= TAB_MANUAL_REVIEW_LIMIT
      if (!pending.input.tabCompletion?.consult || !pending.input.consultTab || pending.ended || pending.runtimeFailed || pending.tabReviewsClosed
        || request.sessionId !== pending.sessionId || payload?.sessionId !== pending.sessionId || request.queryId !== pending.queryId
        || typeof request.requestId !== 'string' || !request.requestId.trim() || this.capabilityAbortControllers.has(request.requestId)
        || pending.input.abortSignal?.aborted || pending.tabReviewIds.has(request.requestId) || pending.tabReviewIds.size >= TAB_AUTO_REVIEW_LIMIT
        || (extended && (!pending.input.tabCompletion.auto || !pending.input.canContinueTab))
        || (material !== undefined && (pending.input.tabCompletion.shareArtifacts !== true || !validTabReviewMaterial(material)))
        || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 6000) return null
      const controller = new AbortController()
      pending.tabReviewIds.add(request.requestId)
      this.capabilityAbortControllers.set(request.requestId, { controller, queryId: pending.queryId, tabReview: true })
      try {
        const signal = pending.input.abortSignal ? AbortSignal.any([controller.signal, pending.input.abortSignal]) : controller.signal
        const active = (): boolean => !signal.aborted && !pending.ended && !pending.runtimeFailed && !pending.tabReviewsClosed
        // 先占用请求编号再等待授权，避免并发请求重复使用同一额度。额外咨询仅限仍获准自动接续的运行。
        if (extended && (await pending.input.canContinueTab?.(signal) !== true || !active())) return null
        const answer = await pending.input.consultTab(prompt, signal, material)
        return active() ? answer : null
      } finally {
        if (this.capabilityAbortControllers.get(request.requestId)?.controller === controller) {
          this.capabilityAbortControllers.delete(request.requestId)
        }
      }
    }

    if (request.method === AGENT_RUNTIME_METHODS.CAPABILITY_CAN_USE_TOOL) {
      if (!pending.input.canUseTool) throw new Error(`No canUseTool handler: ${pending.sessionId}`)
      const controller = new AbortController()
      this.capabilityAbortControllers.set(request.requestId, { controller, queryId: pending.queryId })
      try {
        const options = (payload?.options && typeof payload.options === 'object' ? payload.options : {}) as Record<string, unknown>
        return await pending.input.canUseTool(
          String(payload?.toolName ?? ''),
          asRecord(payload?.input),
          { ...options, signal: controller.signal } as CanUseToolOptions,
        ) as PermissionResult
      } finally {
        this.capabilityAbortControllers.delete(request.requestId)
      }
    }

    if (request.method === AGENT_RUNTIME_METHODS.CAPABILITY_MCP_TOOLS) {
      const source = pending.input.mcpSource
      if (!source || pending.ended) throw new Error('当前会话未启用 MCP 服务')
      const names = Array.isArray(payload?.names) ? payload.names : []
      const requested = source.servers.filter((name) => names.includes(name))
      const waitFor = typeof payload?.waitFor === 'string' ? payload.waitFor : undefined
      const controller = new AbortController()
      this.capabilityAbortControllers.set(request.requestId, { controller, queryId: pending.queryId })
      try {
        const batches = await source.read(requested, waitFor, controller.signal)
        controller.signal.throwIfAborted()
        if (pending.ended) return []
        return batches.map(({ server, tools, failed }) => {
          const descriptors = []
          for (const tool of tools) {
            if (pending.mcpTools.has(tool.name) || pending.input.customTools?.some((item) => item.name === tool.name)) continue
            pending.mcpTools.set(tool.name, tool)
            descriptors.push(serializeTool(tool))
          }
          return { server, tools: descriptors, failed }
        })
      } finally {
        this.capabilityAbortControllers.delete(request.requestId)
      }
    }

    if (request.method === AGENT_RUNTIME_METHODS.CAPABILITY_CUSTOM_TOOL) {
      const toolName = String(payload?.toolName ?? '')
      const tool = pending.input.customTools?.find((candidate) => candidate.name === toolName)
        ?? pending.mcpTools.get(toolName)
      if (!tool) throw new Error(`No custom tool handler: ${toolName}`)
      const controller = new AbortController()
      this.capabilityAbortControllers.set(request.requestId, { controller, queryId: pending.queryId })
      try {
        const execute = tool.execute as unknown as (
          toolCallId: string,
          input: Record<string, unknown>,
          signal: AbortSignal,
          onUpdate: (partial: unknown) => void,
        ) => Promise<unknown>
        let lastProgressAt = 0
        return await execute(String(payload?.toolCallId ?? ''), asRecord(payload?.input), controller.signal, (partial) => {
          if (controller.signal.aborted || pending.ended || !this.capabilityAbortControllers.has(request.requestId)) return
          const progress = readMirageToolProgress(partial)
          const now = Date.now()
          if (!progress || now - lastProgressAt < 250) return
          lastProgressAt = now
          pending.client.sendCapabilityProgress(pending.queryId, request.requestId, toolProgressResult(progress))
        })
      } finally {
        this.capabilityAbortControllers.delete(request.requestId)
      }
    }

    if (request.method === AGENT_RUNTIME_METHODS.CAPABILITY_CODEX_OAUTH_REFRESHED) {
      await pending.input.onCodexOAuthCredentialsRefreshed?.(payload?.credentials as never)
      return { accepted: true }
    }
    if (request.method === AGENT_RUNTIME_METHODS.CAPABILITY_GITHUB_COPILOT_OAUTH_REFRESHED) {
      await pending.input.onGithubCopilotOAuthCredentialsRefreshed?.(payload?.credentials as never)
      return { accepted: true }
    }
    if (request.method === AGENT_RUNTIME_METHODS.CAPABILITY_XAI_OAUTH_REFRESHED) {
      await pending.input.onXaiOAuthCredentialsRefreshed?.(payload?.credentials as never)
      return { accepted: true }
    }

    throw new Error(`Unsupported Agent runtime request: ${request.method}`)
  }

  private findPending(sessionId: string): PendingQuery | undefined {
    return Array.from(this.pendingQueries.values()).find((item) => item.sessionId === sessionId)
  }

  private handleRuntimeEvent(event: AgentRuntimeEvent): void {
    if (event.method === AGENT_RUNTIME_METHODS.EVENT_CRASHED) {
      const error = toRuntimeError(event.payload)
      const failed = Array.from(this.pendingQueries.values())
        .filter((pending) => pending.sessionId === event.sessionId)
      for (const pending of failed) {
        pending.runtimeFailed = true
        pending.queue.fail(error)
      }
      for (const [requestId, capability] of this.capabilityAbortControllers) {
        if (failed.some((pending) => pending.queryId === capability.queryId)) {
          capability.controller.abort()
          this.capabilityAbortControllers.delete(requestId)
        }
      }
      return
    }

    const payload = event.payload as Record<string, unknown> | undefined
    const queryId = event.queryId
      ?? (typeof payload?.queryId === 'string' ? payload.queryId : undefined)
    if (!queryId) return
    const pending = this.pendingQueries.get(queryId)
    if (!pending) return

    if (event.method === AGENT_RUNTIME_METHODS.EVENT_QUERY) {
      const message = payload?.message
      if (message && typeof message === 'object') pending.queue.push(message as SDKMessage)
      return
    }
    if (event.method === AGENT_RUNTIME_METHODS.EVENT_QUERY_END) {
      this.closeTabReviews(pending)
      pending.queue.end()
      return
    }
    if (event.method === AGENT_RUNTIME_METHODS.EVENT_QUERY_ERROR) {
      this.closeTabReviews(pending)
      pending.queue.fail(toRuntimeError(payload?.error))
      return
    }
    if (event.method !== AGENT_RUNTIME_METHODS.EVENT_QUERY_CALLBACK) return

    const callback = payload?.callback
    const callbackPayload = payload?.payload as Record<string, unknown> | undefined
    switch (callback) {
      case 'session_id':
        pending.input.onSessionId?.(String(callbackPayload?.sdkSessionId ?? ''), callbackPayload?.sessionFile as string | undefined)
        break
      case 'pi_entry_bindings':
        pending.input.onPiEntryBindings?.((callbackPayload?.bindings ?? {}) as Record<string, string>)
        break
      case 'model_resolved':
        pending.input.onModelResolved?.(String(callbackPayload?.model ?? ''))
        break
      case 'context_window':
        pending.input.onContextWindow?.(Number(callbackPayload?.contextWindow ?? 0))
        break
      case 'retry':
        pending.input.onRetry?.(callbackPayload?.update as never)
        break
      case 'skill_activated':
        pending.input.onSkillActivated?.(
          (callbackPayload?.activations ?? []) as never,
          String(callbackPayload?.userMessageUuid ?? ''),
        )
        break
      case 'runtime_feedback':
        pending.input.onRuntimeFeedback?.(callbackPayload?.feedback as Parameters<NonNullable<PiAgentQueryOptions['onRuntimeFeedback']>>[0])
        break
    }
  }
}

function serializeTool(tool: ToolDefinition): Record<string, unknown> {
  const { execute: _execute, ...descriptor } = tool
  return descriptor
}

function serializeQueryInput(input: PiAgentQueryOptions): Record<string, unknown> {
  const {
    abortSignal: _abortSignal,
    canUseTool: _canUseTool,
    consultTab: _consultTab,
    canContinueTab: _canContinueTab,
    customTools,
    mcpSource,
    onSessionId: _onSessionId,
    onPiEntryBindings: _onPiEntryBindings,
    onModelResolved: _onModelResolved,
    onContextWindow: _onContextWindow,
    onRetry: _onRetry,
    onSkillActivated: _onSkillActivated,
    onRuntimeFeedback: _onRuntimeFeedback,
    onCodexOAuthCredentialsRefreshed: _onCodexOAuthCredentialsRefreshed,
    onGithubCopilotOAuthCredentialsRefreshed: _onGithubCopilotOAuthCredentialsRefreshed,
    onXaiOAuthCredentialsRefreshed: _onXaiOAuthCredentialsRefreshed,
    ...serializable
  } = input
  const serializedCustomTools = (customTools ?? []).map(serializeTool)
  return {
    ...serializable,
    ...(mcpSource && { mcpServers: mcpSource.servers }),
    ...(serializedCustomTools.length > 0 ? { customTools: serializedCustomTools } : {}),
  }
}

function createAsyncEventQueue<T>(): AsyncEventQueue<T> {
  const values: T[] = []
  const waiters: Array<{ resolve: (result: IteratorResult<T>) => void; reject: (error: unknown) => void }> = []
  let ended = false
  let failure: unknown

  return {
    push(value) {
      if (ended || failure !== undefined) return
      const waiter = waiters.shift()
      if (waiter) waiter.resolve({ done: false, value })
      else values.push(value)
    },
    end() {
      if (ended || failure !== undefined) return
      ended = true
      while (waiters.length > 0) waiters.shift()!.resolve({ done: true, value: undefined })
    },
    fail(error) {
      if (ended || failure !== undefined) return
      failure = error
      while (waiters.length > 0) waiters.shift()!.reject(error)
    },
    async next() {
      if (values.length > 0) return { done: false, value: values.shift()! }
      if (failure !== undefined) throw failure
      if (ended) return { done: true, value: undefined }
      return new Promise((resolve, reject) => waiters.push({ resolve, reject }))
    },
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function toRuntimeError(value: unknown): Error {
  if (value && typeof value === 'object' && typeof (value as AgentRuntimeError).message === 'string') {
    const error = new Error((value as AgentRuntimeError).message)
    Object.assign(error, value)
    return error
  }
  return new Error(typeof value === 'string' ? value : 'Agent utility query failed')
}
