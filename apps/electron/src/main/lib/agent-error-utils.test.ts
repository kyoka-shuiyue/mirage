import { describe, expect, test } from 'bun:test'
import { isRetryableAssistantError, streamSimple } from '@earendil-works/pi-ai/compat'
import type { SDKAssistantMessage } from '@proma/shared'
import { mapAgentErrorToTypedError } from './agent-error-utils'
import { buildModel } from './adapters/pi-model-registry'
import { convertPiMessage, getPiAssistantErrorDetails } from './adapters/pi-message-adapter'
import type { PiAgentQueryOptions } from './adapters/pi-agent-adapter'

describe('Agent HTTP 402 错误分类', () => {
  test.each(['402 status code (no body)', 'HTTP 402', 'API Error: 402', 'statusCode: 402'])(
    'Given %s When Pi 作为 provider_error 返回 Then 不误报服务繁忙且不自动重试', (message) => {
      const error = mapAgentErrorToTypedError('provider_error', message, message)
      expect(error.code).toBe('billing_error')
      expect(error.title).toBe('请求额度受限')
      expect(error.message).toContain('最大输出')
      expect(error.canRetry).toBe(false)
      expect(error.actions.some(action => action.action === 'retry')).toBe(false)
      expect(error.originalError).toBe(message)
    },
  )
  test('Given 402 携带服务端原因 When 展示 Then 保留原始原因', () => {
    const message = '402 {"error":{"message":"pre-consumed quota is insufficient"}}'
    expect(mapAgentErrorToTypedError('provider_error', message, message).message).toContain('pre-consumed quota')
  })
  test.each(['429 status code (no body)', '503 status code (no body)'])(
    'Given %s When 分类 Then 保留可重试语义', (message) => {
      expect(mapAgentErrorToTypedError('provider_error', message, message).canRetry).toBe(true)
    },
  )
  test('Given 普通正文含编号 402 When 分类 Then 不猜测为 HTTP 错误', () => {
    expect(mapAgentErrorToTypedError('provider_error', 'tool 402 failed', '').code).toBe('provider_error')
  })
  test('Given GLM 渠道返回空体 402 When 真实 Pi 请求经过消息适配 Then 保留状态码且两层均不可重试', async () => {
    let requests = 0
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => {
      requests += 1
      return new Response(null, { status: 402 })
    } })
    try {
      const sdk = await import('@earendil-works/pi-coding-agent')
      const { model } = await buildModel(sdk, {
        provider: 'custom', model: 'glm-5.3', sessionId: 'fixture', apiKey: 'fixture-key',
        baseUrl: `http://127.0.0.1:${server.port}/v1`,
      } as PiAgentQueryOptions)
      const result = await streamSimple(model, {
        messages: [{ role: 'user', content: 'Reply OK.', timestamp: 1 }],
      }, { apiKey: 'fixture-key', reasoning: 'max', maxRetries: 2 }).result()
      expect(result.stopReason).toBe('error')
      expect(result.errorMessage).toBe('402 status code (no body)')
      expect(isRetryableAssistantError(result)).toBe(false)
      expect(requests).toBe(1)
      const message = convertPiMessage(result, 'fixture')
      if (message?.type !== 'assistant') throw new Error('缺少 assistant 错误消息')
      const assistant = message as SDKAssistantMessage
      const details = getPiAssistantErrorDetails(assistant)
      const mapped = mapAgentErrorToTypedError(assistant.error?.errorType ?? 'unknown', details.detailedMessage, details.originalError)
      expect(mapped.code).toBe('billing_error')
      expect(mapped.canRetry).toBe(false)
      expect(mapped.originalError).toContain('402')
    } finally { server.stop(true) }
  })
})
