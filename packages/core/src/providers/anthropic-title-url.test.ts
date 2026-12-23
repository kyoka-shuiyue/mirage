import { describe, expect, test } from 'bun:test'
import { AnthropicAdapter } from './anthropic-adapter'

describe('Anthropic 兼容渠道的标题请求', () => {
  const adapter = new AnthropicAdapter('anthropic-compatible')
  test.each([
    ['http://127.0.0.1:8045', 'http://127.0.0.1:8045/v1/messages'],
    ['https://proxy.test/?region=a', 'https://proxy.test/v1/messages?region=a'],
    ['https://proxy.test/v1/', 'https://proxy.test/v1/messages'],
    ['https://proxy.test/team/v2?tenant=a', 'https://proxy.test/team/v2/messages?tenant=a'],
    ['https://proxy.test/v1/messages?tenant=a', 'https://proxy.test/v1/messages?tenant=a'],
    ['https://proxy.test/custom/gateway?tenant=a', 'https://proxy.test/custom/gateway?tenant=a'],
  ])('%s 使用正确的 Messages 地址', (baseUrl, expected) => {
    expect(adapter.buildTitleRequest({ baseUrl, apiKey: '', modelId: 'model', prompt: '标题' }).url).toBe(expected)
  })
})
