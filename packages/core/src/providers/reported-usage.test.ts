import { describe, expect, test } from 'bun:test'
import { readReportedUsage, type ReportedUsage } from './reported-usage'
import { OpenAIAdapter } from './openai-adapter'
import { streamSSE } from './sse-reader'

describe('普通 Chat 供应商用量回执', () => {
  test('Given OpenAI 已报告缓存 When 末片重复总输入但省略明细 Then 每次请求只上报一次且缓存只计一次', async () => {
    const receipts: ReportedUsage[] = []
    const stream = [
      'data: {"choices":[],"usage":{"prompt_tokens":100,"prompt_tokens_details":{"cached_tokens":90}}}',
      'data: {"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":20}}',
      'data: [DONE]',
    ].join('\n\n') + '\n\n'
    await streamSSE({
      request: { url: 'http://localhost/test', headers: {}, body: '{}' },
      adapter: new OpenAIAdapter(),
      fetchFn: Object.assign(async () => new Response(stream), { preconnect: () => {} }),
      onEvent: () => {},
      onUsage: usage => receipts.push(usage),
    })
    expect(receipts).toEqual([{ input: 10, output: 20, cacheRead: 90, cacheWrite: 0 }])
  })

  test('Given Responses 已报告总输入 When 缓存明细迟到、缺失或明确归零 Then 只重新拆分已知输入', () => {
    const first = readReportedUsage('{"response":{"usage":{"input_tokens":100,"output_tokens":20}}}')
    const late = readReportedUsage('{"response":{"usage":{"input_tokens_details":{"cached_tokens":90}}}}', first)
    expect(late).toEqual({ input: 10, output: 20, cacheRead: 90, cacheWrite: 0 })
    expect(readReportedUsage('{"response":{"usage":{"input_tokens_details":null}}}', late)).toBe(late)
    const reset = readReportedUsage('{"response":{"usage":{"input_tokens_details":{"cached_tokens":0}}}}', late)
    expect(reset).toEqual({ input: 100, output: 20, cacheRead: 0, cacheWrite: 0 })
    expect(first?.input).toBe(100)
  })

  test('Given 兼容网关先发缓存明细 When 缓存更正且总输入稍后到达 Then 只使用实际收到的计数', () => {
    const first = readReportedUsage('{"usage":{"prompt_cache_hit_tokens":90}}')
    const corrected = readReportedUsage('{"usage":{"prompt_cache_hit_tokens":80}}', first)
    expect(corrected).toEqual({ input: 0, output: 0, cacheRead: 80, cacheWrite: 0 })
    const end = readReportedUsage('{"usage":{"prompt_tokens":120,"completion_tokens":20}}', corrected)
    expect(end).toEqual({ input: 40, output: 20, cacheRead: 80, cacheWrite: 0 })
  })

  test('Given Google 缓存、工具与思考分片上报 When 更新累计输入和候选输出 Then 分项独立替换', () => {
    const first = readReportedUsage('{"usageMetadata":{"promptTokenCount":100,"toolUsePromptTokenCount":8,"thoughtsTokenCount":5}}')
    const late = readReportedUsage('{"usageMetadata":{"cachedContentTokenCount":90}}', first)
    expect(late).toEqual({ input: 18, output: 5, cacheRead: 90, cacheWrite: 0 })
    const end = readReportedUsage('{"usageMetadata":{"promptTokenCount":110,"candidatesTokenCount":15}}', late)
    expect(end).toEqual({ input: 28, output: 20, cacheRead: 90, cacheWrite: 0 })
  })

  test('Given 网关拒绝 stream_options When 普通 Chat 流式请求 Then 只去掉该可选参数重试，保留返回用量', async () => {
    let calls = 0
    const usage: number[] = []
    const body = JSON.stringify({ model:'m', stream:true, stream_options:{include_usage:true} })
    const mockFetch = (async (_url: unknown, init: RequestInit) => {
      const sent = JSON.parse(String(init.body))
      calls++
      if (sent.stream_options) return new Response('Unsupported parameter stream_options', { status: 400 })
      return new Response('data: {"choices":[{"delta":{"content":"完成"}}],"usage":{"prompt_tokens":7,"completion_tokens":2}}\n\ndata: [DONE]\n\n')
    }) as typeof fetch
    const result = await streamSSE({ request:{ url:'http://localhost/test', headers:{}, body }, adapter:new OpenAIAdapter(),
      fetchFn:mockFetch, onEvent:()=>{}, onUsage:u=>usage.push(u.input+u.output) })
    expect(result.content).toBe('完成')
    expect(calls).toBe(2)
    expect(usage).toEqual([9])
  })
  test('Anthropic 起始和结束回执更新同一次请求，缓存读取和写入保持独立', () => {
    const first=readReportedUsage(JSON.stringify({type:'message_start',message:{usage:{input_tokens:10,cache_read_input_tokens:90,cache_creation_input_tokens:8,output_tokens:1}}}))
    const end=readReportedUsage(JSON.stringify({type:'message_delta',usage:{output_tokens:20}}),first)
    expect(end).toEqual({input:10,cacheRead:90,cacheWrite:8,output:20})
    expect(readReportedUsage('{"delta":"text"}',end)).toBe(end)
  })
  test('OpenAI 两种协议先扣已缓存输入，Google 计入思考输出', () => {
    const expected={input:10,cacheRead:90,cacheWrite:0,output:20}
    const inputs=[
      {usage:{prompt_tokens:100,prompt_tokens_details:{cached_tokens:90},completion_tokens:20}},
      {response:{usage:{input_tokens:100,input_tokens_details:{cached_tokens:90},output_tokens:20}}},
      {usageMetadata:{promptTokenCount:100,cachedContentTokenCount:90,candidatesTokenCount:15,thoughtsTokenCount:5}},
    ]
    for(const data of inputs) expect(readReportedUsage(JSON.stringify(data))).toEqual(expected)
    expect(readReportedUsage('{"usage":null}')).toBeUndefined()
  })
})
