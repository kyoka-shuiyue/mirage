import { afterAll, afterEach, describe, expect, mock, spyOn, test } from 'bun:test'
import { createServer, get as httpGet, type Server } from 'node:http'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import type { CodexOAuthBrowserPrompt } from '@proma/shared'

// 真实 Pi 登录链路，浏览器与远端 token 响应使用假数据，不读取或写入用户凭据。
const isolatedAgentDir = mkdtempSync(join(tmpdir(), 'mirage-codex-login-'))
const savedAgentDir = process.env.PI_CODING_AGENT_DIR
process.env.PI_CODING_AGENT_DIR = isolatedAgentDir
const originalFetch = globalThis.fetch
const openExternal = mock(async (_url: string) => {})
mock.module('electron', () => ({ shell: { openExternal } }))
mock.module('./oauth-proxy-scope', () => ({
  runWithOAuthProxyScope: async <T>(operation: () => Promise<T>): Promise<T> => operation(),
}))
// 测试环境模拟「已有可用代理」，网络错误保持原文，便于断言
mock.module('./proxy-settings-service', () => ({
  getEffectiveProxyUrlForProvider: async () => 'http://127.0.0.1:7890',
}))
const { loginCodexOAuth, cancelCodexOAuthLogin, submitCodexOAuthCallback, refreshCodexOAuth } = await import('./codex-oauth-service')
const accessToken = `header.${Buffer.from(JSON.stringify({
  'https://api.openai.com/auth': { chatgpt_account_id: 'test-account' },
})).toString('base64')}.signature`
let occupiedServer: Server | undefined
let activeLogin: Promise<unknown> | undefined

function installTokenResponse(): void {
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    expect(String(input)).toBe('https://auth.openai.com/oauth/token')
    expect(init?.method).toBe('POST')
    return Response.json({ access_token: accessToken, refresh_token: 'test-refresh', expires_in: 3600 })
  }) as unknown as typeof fetch
}

function callbackFor(prompt: CodexOAuthBrowserPrompt): string {
  const authorization = new URL(prompt.authorizationUrl)
  const callback = new URL(authorization.searchParams.get('redirect_uri')!)
  callback.searchParams.set('state', authorization.searchParams.get('state')!)
  callback.searchParams.set('code', 'test-authorization-code')
  return callback.toString()
}

function waitForBrowserPrompt(ownerId?: number): Promise<CodexOAuthBrowserPrompt> {
  return new Promise((resolve, reject) => {
    activeLogin = loginCodexOAuth({ ownerId, onBrowserPrompt: resolve })
    void activeLogin.catch(reject)
  })
}

function getLocalPage(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    httpGet(url, (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => { body += chunk })
      response.on('end', () => resolve(body))
    }).on('error', reject)
  })
}

async function occupyCallbackPort(host = '127.0.0.1'): Promise<void> {
  occupiedServer = createServer((_request, response) => response.end('OpenAI authentication completed.'))
  await new Promise<void>((resolve, reject) => {
    occupiedServer!.once('error', reject)
    occupiedServer!.listen(1455, host, resolve)
  })
}

afterEach(async () => {
  cancelCodexOAuthLogin()
  await activeLogin?.catch(() => {})
  activeLogin = undefined
  await Promise.all(openExternal.mock.results.map((result) => Promise.resolve(result.value).catch(() => {})))
  if (occupiedServer) await new Promise<void>((resolve) => occupiedServer!.close(() => resolve()))
  occupiedServer = undefined
  openExternal.mockReset()
  openExternal.mockImplementation(async () => {})
  globalThis.fetch = originalFetch
})

afterAll(() => {
  if (savedAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR
  else process.env.PI_CODING_AGENT_DIR = savedAgentDir
  if (dirname(resolve(isolatedAgentDir)) !== resolve(tmpdir()) || !basename(isolatedAgentDir).startsWith('mirage-codex-login-')) {
    throw new Error('测试临时目录超出预期范围')
  }
  rmSync(isolatedAgentDir, { recursive: true, force: true })
})

describe('ChatGPT 浏览器授权回传', () => {
  test('Given SDK 尚未启动 When 立即取消 Then 登录中止且不打开浏览器', async () => {
    activeLogin = loginCodexOAuth()
    cancelCodexOAuthLogin()
    await expect(activeLogin).rejects.toThrow('登录已取消')
    expect(openExternal).not.toHaveBeenCalled()
  })

  test('Given 本地回调可用 When 浏览器带当前 state 返回 Then 真实 Pi 换取凭据并完成登录', async () => {
    let callbackPage = ''
    installTokenResponse()
    openExternal.mockImplementation(async (url) => {
      const authorization = new URL(url)
      const callback = new URL(authorization.searchParams.get('redirect_uri')!)
      callback.hostname = '127.0.0.1'
      callback.searchParams.set('state', authorization.searchParams.get('state')!)
      callback.searchParams.set('code', 'test-authorization-code')
      callbackPage = await getLocalPage(callback.toString())
    })
    activeLogin = loginCodexOAuth()
    await expect(activeLogin).resolves.toMatchObject({ access: accessToken, refresh: 'test-refresh', accountId: 'test-account' })
    await openExternal.mock.results[0]?.value
    expect(callbackPage).toMatch(/authentication (?:completed|successful)/i)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    expect(readdirSync(isolatedAgentDir)).toEqual([])
  }, 15_000)

  test('Given 回调端口被其他登录占用 When 启动浏览器登录 Then 明确提示冲突而非在成功页后无限等待', async () => {
    await occupyCallbackPort()
    activeLogin = loginCodexOAuth()
    const outcome = await Promise.race([
      activeLogin.then(() => 'unexpected-success', (error: unknown) => error instanceof Error ? error.message : String(error)),
      new Promise<string>((resolve) => setTimeout(() => resolve('still-waiting'), 500)),
    ])
    expect(outcome).toContain('1455')
    expect(openExternal).not.toHaveBeenCalled()
  })

  test('Given 其他程序只占用 IPv6 [::1]:1455 When 启动浏览器登录 Then 提前提示冲突，避免授权后跳到别的程序显示 State mismatch', async () => {
    await occupyCallbackPort('::1')
    activeLogin = loginCodexOAuth()
    const outcome = await Promise.race([
      activeLogin.then(() => 'unexpected-success', (error: unknown) => error instanceof Error ? error.message : String(error)),
      new Promise<string>((resolve) => setTimeout(() => resolve('still-waiting'), 500)),
    ])
    expect(outcome).toContain('IPv6')
    expect(outcome).toContain('State mismatch')
    expect(openExternal).not.toHaveBeenCalled()
  })

  test('Given 浏览器未送达本地回调 When 原窗口粘贴本次完整回调 Then 校验 state 后通过真实 Pi 完成登录', async () => {
    installTokenResponse()
    const prompt = await waitForBrowserPrompt(10)
    const callback = callbackFor(prompt)
    expect(submitCodexOAuthCallback(prompt.requestId, callback, 20).success).toBe(false)
    expect(submitCodexOAuthCallback('stale-request', callback, 10).success).toBe(false)
    expect(submitCodexOAuthCallback(prompt.requestId, 'test-authorization-code', 10).success).toBe(false)
    expect(submitCodexOAuthCallback(prompt.requestId, callback.replace('localhost', 'external.example'), 10).success).toBe(false)
    const wrongState = new URL(callback)
    wrongState.searchParams.set('state', 'another-login')
    expect(submitCodexOAuthCallback(prompt.requestId, wrongState.toString(), 10).success).toBe(false)
    const missingCode = new URL(callback)
    missingCode.searchParams.delete('code')
    expect(submitCodexOAuthCallback(prompt.requestId, missingCode.toString(), 10).success).toBe(false)
    cancelCodexOAuthLogin(20)
    expect(submitCodexOAuthCallback(prompt.requestId, callback, 10)).toEqual({ success: true })
    await expect(activeLogin).resolves.toMatchObject({ accountId: 'test-account' })
    expect(submitCodexOAuthCallback(prompt.requestId, callback, 10).success).toBe(false)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    expect(readdirSync(isolatedAgentDir)).toEqual([])
  })

  test('Given 取消后立即重试 When 新登录开始 Then 先释放旧回调端口且旧请求不能提交', async () => {
    installTokenResponse()
    const firstPrompt = await waitForBrowserPrompt()
    const firstLogin = activeLogin!
    const secondPrompt = await waitForBrowserPrompt()
    expect(submitCodexOAuthCallback(firstPrompt.requestId, callbackFor(firstPrompt)).success).toBe(false)
    expect(submitCodexOAuthCallback(secondPrompt.requestId, callbackFor(secondPrompt)).success).toBe(true)
    await expect(activeLogin).resolves.toMatchObject({ accountId: 'test-account' })
    await expect(firstLogin).rejects.toThrow('登录已取消')
  })

  test('Given 本地回调不可用 When 切换设备码 Then 取消浏览器等待并通过轮询完成登录', async () => {
    await waitForBrowserPrompt()
    const browserLogin = activeLogin!
    globalThis.fetch = mock(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/deviceauth/usercode')) return Response.json({ device_auth_id: 'device-id', user_code: 'TEST-CODE', interval: 0 })
      if (url.endsWith('/deviceauth/token')) return Response.json({ authorization_code: 'device-code', code_verifier: 'device-verifier' })
      expect(url).toBe('https://auth.openai.com/oauth/token')
      return Response.json({ access_token: accessToken, refresh_token: 'test-refresh', expires_in: 3600 })
    }) as unknown as typeof fetch
    const onDeviceCode = mock(() => {})
    activeLogin = loginCodexOAuth({ method: 'device_code', onDeviceCode })
    await expect(activeLogin).resolves.toMatchObject({ accountId: 'test-account' })
    await expect(browserLogin).rejects.toThrow('登录已取消')
    expect(onDeviceCode).toHaveBeenCalledWith({ userCode: 'TEST-CODE', verificationUri: 'https://auth.openai.com/codex/device' })
    expect(globalThis.fetch).toHaveBeenCalledTimes(3)
  })

  test('Given 回调已收到但 token 请求无响应 When 登录期限到达 Then 中止网络等待并释放端口', async () => {
    const nativeSetTimeout = globalThis.setTimeout
    const timeoutSpy = spyOn(globalThis, 'setTimeout').mockImplementation(((handler: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => (
      nativeSetTimeout(handler, delay === 300_000 ? 150 : delay, ...args)
    )) as typeof setTimeout)
    try {
      globalThis.fetch = mock(async (_input: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        const cancel = (): void => reject(new Error('aborted token request'))
        if (init?.signal?.aborted) cancel()
        else init?.signal?.addEventListener('abort', cancel, { once: true })
      })) as unknown as typeof fetch
      const prompt = await waitForBrowserPrompt()
      expect(submitCodexOAuthCallback(prompt.requestId, callbackFor(prompt)).success).toBe(true)
      await expect(activeLogin).rejects.toThrow('等待超时')
      await occupyCallbackPort()
    } finally {
      timeoutSpy.mockRestore()
    }
  })

  test('Given token 交换明确失败 When 提交有效回调 Then 返回错误并允许下一次重新登录', async () => {
    globalThis.fetch = mock(async () => new Response('test unavailable', { status: 503 })) as unknown as typeof fetch
    const prompt = await waitForBrowserPrompt()
    expect(submitCodexOAuthCallback(prompt.requestId, callbackFor(prompt)).success).toBe(true)
    await expect(activeLogin).rejects.toThrow('503')
    installTokenResponse()
    const retry = await waitForBrowserPrompt()
    expect(submitCodexOAuthCallback(retry.requestId, callbackFor(retry)).success).toBe(true)
    await expect(activeLogin).resolves.toMatchObject({ accountId: 'test-account' })
  })

  test('Given 已保存的 refresh token When 续签 Then 真实 Pi 使用内存存储且不写入自身配置', async () => {
    installTokenResponse()
    await expect(refreshCodexOAuth('test-refresh')).resolves.toMatchObject({ accountId: 'test-account', refresh: 'test-refresh' })
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    expect(readdirSync(isolatedAgentDir)).toEqual([])
  })
})
