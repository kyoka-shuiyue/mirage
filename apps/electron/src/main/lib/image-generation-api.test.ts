import { describe, expect, test } from 'bun:test'
import {
  fetchImageGenerationModels,
  normalizeImageGenerationBaseUrl,
  imageRequestRetryPolicy,
  requestGeneratedImage,
} from './image-generation-api'

imageRequestRetryPolicy.baseDelayMs = 0

interface FetchCall {
  url: string
  init?: RequestInit
}

function createFetchStub(responses: Response[]): { fetcher: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = []
  const fetcher: typeof fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      const response = responses.shift()
      if (!response) throw new Error('测试 fetcher 收到意外请求')
      return response
    },
    { preconnect: fetch.preconnect },
  )
  return { fetcher, calls }
}

function startHttpFixture(handler: (request: Request) => Response | Promise<Response>): {
  baseUrl: string
  stop: () => void
} {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: request => handler(request),
  })
  return {
    baseUrl: `http://127.0.0.1:${server.port}/v1`,
    stop: () => server.stop(true),
  }
}

async function rejectionMessage(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error: unknown) {
    if (error instanceof Error) return error.message
    throw error
  }
  throw new Error('预期请求失败，但请求成功')
}

describe('生图 API URL', () => {
  test('统一处理 API 根地址、模型地址和完整 generations 地址', () => {
    expect(normalizeImageGenerationBaseUrl(' https://images.example.test ')).toBe('https://images.example.test/v1')
    expect(normalizeImageGenerationBaseUrl('https://images.example.test/v1/')).toBe('https://images.example.test/v1')
    expect(normalizeImageGenerationBaseUrl('https://images.example.test/v1/models')).toBe('https://images.example.test/v1')
    expect(normalizeImageGenerationBaseUrl('https://images.example.test/v1/images/generations')).toBe('https://images.example.test/v1')
    expect(normalizeImageGenerationBaseUrl('https://images.example.test/v1/images/generations/')).toBe('https://images.example.test/v1')
  })

  test('拒绝包含凭据、查询参数或片段的地址', () => {
    for (const url of [
      'https://user:pass@images.example.test/v1',
      'https://images.example.test/v1?token=secret',
      'https://images.example.test/v1#fragment',
      'file:///tmp/images',
    ]) {
      expect(() => normalizeImageGenerationBaseUrl(url)).toThrow()
    }
  })
})

describe('生图模型列表', () => {
  test('返回服务端提供的全部模型、去重并按名称提示生图模型', async () => {
    const ids = [
      'text-only-model',
      'Flux-Pro',
      'dall-e-3',
      'custom-image-v2',
      ...Array.from({ length: 32 }, (_, index) => `vendor-model-${index + 1}`),
    ]
    const { fetcher, calls } = createFetchStub([
      Response.json({ data: [...ids.map(id => ({ id })), { id: 'Flux-Pro' }, { id: '  ' }, { name: 'missing-id' }] }),
    ])

    const models = await fetchImageGenerationModels('https://images.example.test/v1/images/generations', 'local-test-key', fetcher)

    expect(calls[0]?.url).toBe('https://images.example.test/v1/models')
    expect(calls[0]?.init?.method).toBeUndefined()
    expect(calls[0]?.init?.headers).toEqual({ Authorization: 'Bearer local-test-key' })
    expect(models).toHaveLength(ids.length)
    expect(models.filter(model => model.id === 'Flux-Pro')).toEqual([{ id: 'Flux-Pro', imageHint: true }])
    expect(models.find(model => model.id === 'dall-e-3')?.imageHint).toBe(true)
    expect(models.find(model => model.id === 'custom-image-v2')?.imageHint).toBe(true)
    expect(models.find(model => model.id === 'text-only-model')?.imageHint).toBe(false)
    expect(models.filter(model => model.id.startsWith('vendor-model-'))).toHaveLength(32)
  })
})

describe('生图结果', () => {
  test('已验证网关默认使用 JSON 编辑，六张参考图的原始字节和顺序不变', async () => {
    const references = Array.from({ length: 6 }, (_, index) => ({ bytes: Buffer.from([137, 80, index, 0, 255]), mimeType: 'image/png', filename: `${index}.png` }))
    const { fetcher, calls } = createFetchStub([Response.json({ data: [{ b64_json: Buffer.from('result').toString('base64') }] })])
    await requestGeneratedImage('https://api.zayuapi.com/v1', 'local-test-key', 'image-model', {prompt:'保留所有参考图',size:'1536x1024',quality:'high'}, fetcher, undefined, references)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('https://api.zayuapi.com/v1/images/edits')
    const body = JSON.parse(String(calls[0]?.init?.body))
    expect(body.size).toBe('1536x1024')
    expect(body.quality).toBe('high')
    expect(body.images.map((image: {image_url: string}) => Buffer.from(image.image_url.split(',')[1]!, 'base64'))).toEqual(references.map(reference => reference.bytes))
  })
  test('读取 base64 图片并保留服务端修订后的描述', async () => {
    const expectedBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
    const { fetcher, calls } = createFetchStub([
      Response.json({ data: [{ b64_json: expectedBytes.toString('base64'), revised_prompt: '优化后的描述' }] }),
    ])

    const result = await requestGeneratedImage(
      'https://images.example.test/v1',
      'local-test-key',
      'test-image-model',
      { prompt: '  一朵蓝色莲花  ', size: '  1024x1024 ', quality: ' high ', transparentBackground: true },
      fetcher,
    )

    expect(result.bytes).toEqual(expectedBytes)
    expect(result.revisedPrompt).toBe('优化后的描述')
    expect(calls[0]?.init?.method).toBe('POST')
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      model: 'test-image-model',
      prompt: '一朵蓝色莲花',
      n: 1,
      size: '1024x1024',
      quality: 'high',
      background: 'transparent',
      output_format: 'png',
    })
  })

  test('从返回的 URL 下载图片时不把 API Key 发给图片服务器', async () => {
    interface AuthorizationObservations {
      api: string | null
      image: string | null
    }
    const authorization: AuthorizationObservations = { api: null, image: null }
    const fixture = startHttpFixture(request => {
      const url = new URL(request.url)
      if (url.pathname === '/v1/images/generations') {
        authorization.api = request.headers.get('authorization')
        return Response.json({ data: [{ url: `${url.origin}/generated.png` }] })
      }
      if (url.pathname === '/generated.png') {
        authorization.image = request.headers.get('authorization')
        return new Response(new Uint8Array([137, 80, 78, 71, 1, 2, 3]), {
          headers: { 'content-type': 'image/png' },
        })
      }
      return new Response('not found', { status: 404 })
    })

    try {
      const result = await requestGeneratedImage(
        fixture.baseUrl,
        'local-test-key',
        'test-image-model',
        { prompt: '一张测试图片' },
      )

      expect(result.bytes).toEqual(Buffer.from([137, 80, 78, 71, 1, 2, 3]))
      expect(authorization.api).toBe('Bearer local-test-key')
      expect(authorization.image).toBeNull()
    } finally {
      fixture.stop()
    }
  })

  test('图片下载超过大小上限时拒绝结果', async () => {
    const { fetcher } = createFetchStub([
      Response.json({ data: [{ url: 'https://images.example.test/generated.png' }] }),
      new Response('x', { headers: { 'content-length': String(30 * 1024 * 1024 + 1) } }),
    ])

    await expect(requestGeneratedImage(
      'https://images.example.test/v1',
      'local-test-key',
      'test-image-model',
      { prompt: '一张测试图片' },
      fetcher,
    )).rejects.toThrow('超过大小限制')
  })

  test('带六张参考图的编辑请求被平台拒绝时，只补发一次 JSON 编辑并保留全部图片', async () => {
    const { fetcher, calls } = createFetchStub([
      Response.json({ error: { message: 'Images API is not supported for this platform' } }, { status: 404 }),
      Response.json({ error: { message: 'Images API is not supported for this platform' } }, { status: 404 }),
    ])
    const references = Array.from({ length: 6 }, (_, index) => ({
      bytes: Buffer.from('fixture'), mimeType: 'image/png', filename: `${index}.png`,
    }))
    const message = await rejectionMessage(requestGeneratedImage(
      'https://images.example.test/v1', 'local-test-key', 'test-image-model',
      { prompt: '参考图测试' }, fetcher, undefined, references,
    ))
    expect(message).toContain('POST …/images/edits')
    expect(message).toContain('HTTP 404')
    expect(message).toContain('编辑接口与请求格式')
    expect(message).not.toContain('local-test-key')
    expect(calls).toHaveLength(2)
    expect(calls[1]?.url).toBe('https://images.example.test/v1/images/edits')
    expect(JSON.parse(String(calls[1]?.init?.body)).images).toEqual(references.map(reference => ({ image_url: `data:image/png;base64,${reference.bytes.toString('base64')}` })))
  })

  test('multipart 编辑格式被拒绝后，JSON 编辑能返回图片并保留全部生成参数', async () => {
    const bytes = Buffer.from('fixture-image')
    const { fetcher, calls } = createFetchStub([
      Response.json({ error: { message: 'Images API is not supported for this platform' } }, { status: 404 }),
      Response.json({ data: [{ b64_json: bytes.toString('base64') }] }),
    ])
    const result = await requestGeneratedImage('https://images.example.test/v1', 'local-test-key', 'image-model',
      { prompt: ' 保留图形，改背景 ', size: '1024x1024', quality: 'high', transparentBackground: true }, fetcher, undefined,
      [{ bytes, mimeType: 'image/png', filename: 'ref.png' }])
    expect(result.bytes).toEqual(bytes)
    expect(calls[0]?.init?.body).toBeInstanceOf(FormData)
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ model: 'image-model', prompt: '保留图形，改背景', n: 1, size: '1024x1024', quality: 'high', background: 'transparent', output_format: 'png', images: [{image_url: `data:image/png;base64,${bytes.toString('base64')}`}] })
  })

  test('上游错误中的 API Key 和 Bearer 凭据会被隐藏', async () => {
    const apiKey = 'local-secret-key'
    const { fetcher } = createFetchStub([
      Response.json({ error: { message: `invalid key ${apiKey}; upstream sent Bearer other-secret` } }, { status: 401 }),
    ])

    const message = await rejectionMessage(requestGeneratedImage(
      'https://images.example.test/v1',
      apiKey,
      'test-image-model',
      { prompt: '一张测试图片' },
      fetcher,
    ))

    expect(message).toContain('生图接口请求失败')
    expect(message).toContain('[已隐藏]')
    expect(message).not.toContain(apiKey)
    expect(message).not.toContain('other-secret')
  })

  test('上游返回非 JSON 时提供不泄露响应正文的错误', async () => {
    const { fetcher } = createFetchStub(Array.from({ length: 3 }, () => new Response('private upstream trace', { status: 502 })))

    const message = await rejectionMessage(requestGeneratedImage(
      'https://images.example.test/v1',
      'local-test-key',
      'test-image-model',
      { prompt: '一张测试图片' },
      fetcher,
    ))

    expect(message).toContain('非 JSON 内容（HTTP 502）')
    expect(message).not.toContain('private upstream trace')
  })

  test('成功响应没有图片时给出可操作错误', async () => {
    const { fetcher } = createFetchStub([Response.json({ data: [] })])

    await expect(requestGeneratedImage(
      'https://images.example.test/v1',
      'local-test-key',
      'test-image-model',
      { prompt: '一张测试图片' },
      fetcher,
    )).rejects.toThrow('没有返回图片')
  })

  test('传入的取消信号能中断正在等待的生成请求', async () => {
    const controller = new AbortController()
    let requestSignal: AbortSignal | undefined
    const fetcher: typeof fetch = Object.assign(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        requestSignal = init?.signal ?? undefined
        return await new Promise<Response>((_resolve, reject) => {
          requestSignal?.addEventListener('abort', () => reject(new Error('请求已取消')), { once: true })
        })
      },
      { preconnect: fetch.preconnect },
    )

    const pending = requestGeneratedImage(
      'https://images.example.test/v1',
      'local-test-key',
      'test-image-model',
      { prompt: '一张测试图片' },
      fetcher,
      controller.signal,
    )
    controller.abort()

    expect(requestSignal?.aborted).toBe(true)
    await expect(pending).rejects.toThrow('请求已取消')
  })
})

describe('生图 API 重定向', () => {
  test('不跟随生成接口发出的 HTTP 重定向', async () => {
    let redirectedRequestReached = false
    const fixture = startHttpFixture(request => {
      const url = new URL(request.url)
      if (url.pathname === '/v1/images/generations') {
        return Response.redirect(`${url.origin}/redirect-target`, 302)
      }
      redirectedRequestReached = true
      return Response.json({ data: [] })
    })

    try {
      await expect(requestGeneratedImage(
        fixture.baseUrl,
        'local-test-key',
        'test-image-model',
        { prompt: '一张测试图片' },
      )).rejects.toThrow()
      expect(redirectedRequestReached).toBe(false)
    } finally {
      fixture.stop()
    }
  })

  test('不跟随图片下载 URL 发出的 HTTP 重定向', async () => {
    let redirectedImageReached = false
    const fixture = startHttpFixture(request => {
      const url = new URL(request.url)
      if (url.pathname === '/v1/images/generations') {
        return Response.json({ data: [{ url: `${url.origin}/image-redirect` }] })
      }
      if (url.pathname === '/image-redirect') return Response.redirect(`${url.origin}/redirected-image`, 302)
      redirectedImageReached = true
      return new Response(new Uint8Array([1, 2, 3]))
    })

    try {
      await expect(requestGeneratedImage(
        fixture.baseUrl,
        'local-test-key',
        'test-image-model',
        { prompt: '一张测试图片' },
      )).rejects.toThrow()
      expect(redirectedImageReached).toBe(false)
    } finally {
      fixture.stop()
    }
  })
})

describe('参考图生成', () => {
  test('带参考图时以 multipart 调用 /images/edits，多张图用 image[] 字段', async () => {
    const expectedBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 9])
    const { fetcher, calls } = createFetchStub([
      Response.json({ data: [{ b64_json: expectedBytes.toString('base64') }] }),
    ])
    const references = [
      { bytes: Buffer.from('a'), mimeType: 'image/png', filename: 'yu.png' },
      { bytes: Buffer.from('b'), mimeType: 'image/jpeg', filename: 'nian.jpg' },
    ]

    const result = await requestGeneratedImage(
      'https://images.example.test/v1', 'local-test-key', 'gpt-image-2',
      { prompt: ' 按参考图画两人同框 ', size: '3840x2160' }, fetcher, undefined, references,
    )

    expect(result.bytes).toEqual(expectedBytes)
    expect(calls[0]?.url).toBe('https://images.example.test/v1/images/edits')
    const headers = new Headers(calls[0]?.init?.headers)
    expect(headers.get('content-type')).toBeNull()
    const form = calls[0]?.init?.body as FormData
    expect(form.get('model')).toBe('gpt-image-2')
    expect(form.get('prompt')).toBe('按参考图画两人同框')
    expect(form.get('size')).toBe('3840x2160')
    const images = form.getAll('image[]') as File[]
    expect(images.map(file => file.name)).toEqual(['yu.png', 'nian.jpg'])
    expect(images[1]?.type).toBe('image/jpeg')
  })

  test('单张参考图使用 image 字段；没有参考图仍走 generations', async () => {
    const png = Buffer.from([137, 80, 78, 71]).toString('base64')
    const { fetcher, calls } = createFetchStub([
      Response.json({ data: [{ b64_json: png }] }),
      Response.json({ data: [{ b64_json: png }] }),
    ])
    await requestGeneratedImage('https://images.example.test/v1', 'k', 'm', { prompt: 'x' }, fetcher, undefined, [{ bytes: Buffer.from('a'), mimeType: 'image/png', filename: 'a.png' }])
    await requestGeneratedImage('https://images.example.test/v1', 'local-test-key', 'm', { prompt: 'x' }, fetcher)
    expect((calls[0]?.init?.body as FormData).getAll('image')).toHaveLength(1)
    expect(calls[1]?.url).toBe('https://images.example.test/v1/images/generations')
  })
})

describe('瞬时故障重试', () => {
  const png = Buffer.from([137, 80, 78, 71]).toString('base64')
  const request = (fetcher: typeof fetch) => requestGeneratedImage('https://images.example.test/v1', 'local-test-key', 'm', { prompt: 'x' }, fetcher)

  test('429 / 502 重试后成功，且每次都重新发送请求体', async () => {
    const { fetcher, calls } = createFetchStub([
      new Response('busy', { status: 429, headers: { 'retry-after': '0' } }),
      new Response('bad gateway', { status: 502 }),
      Response.json({ data: [{ b64_json: png }] }),
    ])
    const result = await request(fetcher)
    expect(result.bytes.length).toBe(4)
    expect(calls).toHaveLength(3)
    expect(calls.every(call => String(call.init?.body).includes('"prompt":"x"'))).toBe(true)
  })

  test('重试用尽后返回最后一次错误；401 等不可恢复的错误不重试', async () => {
    const exhausted = createFetchStub(Array.from({ length: 3 }, () => Response.json({ error: { message: '服务繁忙' } }, { status: 503 })))
    expect(await rejectionMessage(request(exhausted.fetcher))).toContain('服务繁忙')
    expect(exhausted.calls).toHaveLength(3)

    const auth = createFetchStub([Response.json({ error: { message: 'invalid key' } }, { status: 401 })])
    expect(await rejectionMessage(request(auth.fetcher))).toContain('invalid key')
    expect(auth.calls).toHaveLength(1)
  })

  test('瞬时网络错误重试；超时与取消不重试', async () => {
    let attempts = 0
    const flaky: typeof fetch = Object.assign(async () => {
      attempts += 1
      if (attempts < 2) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
      return Response.json({ data: [{ b64_json: png }] })
    }, { preconnect: fetch.preconnect })
    await request(flaky)
    expect(attempts).toBe(2)

    let timeouts = 0
    const timing: typeof fetch = Object.assign(async () => { timeouts += 1; throw new DOMException('timeout', 'TimeoutError') }, { preconnect: fetch.preconnect })
    await rejectionMessage(request(timing))
    expect(timeouts).toBe(1)
  })
})
