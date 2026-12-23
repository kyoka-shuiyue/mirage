/**
 * ChatGPT (OpenAI Codex) OAuth 登录服务
 *
 * 复用 Pi ModelRuntime 内置的 Codex OAuth 流程完成登录：
 * - 登录必须在主进程（Node 侧）执行——SDK 使用 Node crypto 生成 PKCE，并在
 *   本地 127.0.0.1:1455 起回调服务接收授权码，无法在渲染进程运行。
 * - 浏览器由本服务通过 shell.openExternal 打开；SDK 内部的回调服务负责接收
 *   redirect 并完成 code→token 交换，最终返回 { access, refresh, expires, accountId }。
 *
 * token 的加密存储与过期刷新由上层（channel-manager / pi-model-registry）负责，
 * 本服务只封装"跑一次登录流程""刷新一次 token"两个纯操作。
 */

import { shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:net'
import type { CodexOAuthBrowserPrompt, CodexOAuthCallbackResult, CodexOAuthCredentials, CodexOAuthDeviceCode, CodexOAuthLoginMethod } from '@proma/shared'
import { runWithOAuthProxyScope } from './oauth-proxy-scope'
import { getEffectiveProxyUrlForProvider } from './proxy-settings-service'
/** 保持动态 import，避免 Electron 主包将 Pi runtime 内联。 */
type PiSdk = typeof import('@earendil-works/pi-coding-agent')

let piSdkPromise: Promise<PiSdk> | undefined

function loadPiSdk(): Promise<PiSdk> {
  piSdkPromise ??= import('@earendil-works/pi-coding-agent')
  return piSdkPromise
}

interface OAuthCredential {
  type: 'oauth'
  access: string
  refresh: string
  expires: number
  [key: string]: unknown
}

/**
 * Pi 的 ModelRuntime 只要求 CredentialStore 的结构契约。OAuth 凭据仍由 Mirage
 * channel-manager 加密持久化；这里使用内存 store，避免 Pi 写入自己的 ~/.pi 配置。
 */
function createEphemeralCredentialStore(initial?: OAuthCredential) {
  let credential = initial
  return {
    async read(providerId: string): Promise<OAuthCredential | undefined> {
      return providerId === 'openai-codex' ? credential : undefined
    },
    async list(): Promise<readonly { providerId: string; type: 'oauth' }[]> {
      return credential ? [{ providerId: 'openai-codex', type: 'oauth' }] : []
    },
    async modify(providerId: string, fn: (current: OAuthCredential | undefined) => Promise<OAuthCredential | undefined>) {
      if (providerId !== 'openai-codex') return undefined
      credential = await fn(credential)
      return credential
    },
    async delete(providerId: string): Promise<void> {
      if (providerId === 'openai-codex') credential = undefined
    },
  }
}

function normalizeCredentials(value: unknown): CodexOAuthCredentials {
  if (!value || typeof value !== 'object') throw new Error('Pi OAuth 未返回有效凭据')
  const credential = value as Partial<OAuthCredential>
  if (typeof credential.access !== 'string' || typeof credential.refresh !== 'string' || typeof credential.expires !== 'number') {
    throw new Error('Pi OAuth 返回的凭据缺少 access、refresh 或 expires')
  }
  return {
    access: credential.access,
    refresh: credential.refresh,
    expires: credential.expires,
    ...(typeof credential.accountId === 'string' && credential.accountId ? { accountId: credential.accountId } : {}),
  }
}

interface CodexLoginSession {
  requestId: string
  ownerId?: number
  abort: AbortController
  settled: Promise<void>
  pendingPrompt?: { state: string; resolve: (input: string) => void }
}

let activeLogin: CodexLoginSession | undefined
const BROWSER_LOGIN_TIMEOUT_MS = 5 * 60_000
const DEVICE_LOGIN_TIMEOUT_MS = 16 * 60_000

/** Pi 会吞掉回调监听失败；在开浏览器前明确识别端口冲突，避免授权返回到其他程序。 */
const CALLBACK_PORT = 1455

/** 试绑定一个回调地址；IPv6 不可用时视为空闲。 */
function probeCallbackAddress(port: number, host: string): Promise<'free' | 'busy' | 'unavailable'> {
  const server = createServer()
  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE' || error.code === 'EACCES') resolve('busy')
      else if (error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT') resolve('unavailable')
      else reject(error)
    })
    server.listen(port, host, () => {
      server.close((error) => error ? reject(error) : resolve('free'))
    })
  })
}

/**
 * 登录前确认回调端口空闲。授权页回跳的是 `localhost:1455`，浏览器可能优先连 IPv6 的 `[::1]`；
 * 若其他程序（常见是别的 AI 客户端的登录）占着 `[::1]:1455`，回跳会落到它那里并显示 State mismatch，
 * 所以 IPv4 与 IPv6 两个回环地址都要检查。
 */
export async function checkCallbackPort(port = CALLBACK_PORT): Promise<void> {
  const ipv4Host = process.env.PI_OAUTH_CALLBACK_HOST || '127.0.0.1'
  try {
    for (const host of [ipv4Host, '::1']) {
      if (await probeCallbackAddress(port, host) === 'busy') {
        throw new Error(`ChatGPT 登录回调端口 ${port} 已被其他程序占用（${host === '::1' ? 'IPv6 [::1]' : host}），授权后浏览器会跳到那个程序并显示 State mismatch。请关闭其他 AI 客户端正在进行的登录后重试，或改用设备码登录。`)
      }
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('ChatGPT 登录回调端口')) throw error
    throw new Error('无法启动 ChatGPT 本地登录回调，请使用设备码登录。', { cause: error })
  }
}

/** 只接收当前窗口、当前登录且 state 匹配的完整回调地址，拒绝旧登录或裸授权码。 */
export function submitCodexOAuthCallback(requestId: string, input: string, ownerId?: number): CodexOAuthCallbackResult {
  const session = activeLogin
  if (!session || session.abort.signal.aborted || session.requestId !== requestId
    || session.ownerId !== ownerId || !session.pendingPrompt) {
    return { success: false, message: '当前登录已结束，请重新发起 ChatGPT 登录。' }
  }
  try {
    const callback = new URL(input.trim())
    if (callback.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(callback.hostname)
      || callback.port !== '1455' || callback.pathname !== '/auth/callback') {
      return { success: false, message: '请粘贴浏览器最终跳转的完整 localhost:1455/auth/callback 地址；若仍停在 OpenAI 页面，请改用设备码登录。' }
    }
    if (callback.searchParams.get('state') !== session.pendingPrompt.state) {
      return { success: false, message: '回调地址不属于本次登录，请使用当前授权页面的最终跳转地址。' }
    }
    if (!callback.searchParams.get('code')?.trim() || callback.searchParams.has('error')) {
      return { success: false, message: '回调地址缺少有效授权码，请重新完成授权或使用设备码登录。' }
    }
    session.pendingPrompt.resolve(callback.toString())
    return { success: true }
  } catch {
    return { success: false, message: '请输入完整回调地址，或使用设备码登录。' }
  }
}

export interface CodexLoginCallbacks {
  /** SDK 生成授权 URL 后回调，用于（除自动开浏览器外）通知渲染层展示 URL。 */
  onAuthUrl?: (url: string) => void
  /** Pi 生成 device code 后回调，供 UI 展示、复制或交给另一台设备扫码。 */
  onDeviceCode?: (deviceCode: CodexOAuthDeviceCode) => void
  onBrowserPrompt?: (prompt: CodexOAuthBrowserPrompt) => void
  /** 进度消息回调。 */
  onProgress?: (message: string) => void
}

export interface CodexLoginOptions extends CodexLoginCallbacks {
  /** 默认系统浏览器；网络受限时可选择 RFC 8628 device-code 流程。 */
  method?: CodexOAuthLoginMethod
  /** IPC 发起窗口，用于隔离手动回调提交。 */
  ownerId?: number
}

/**
 * 发起一次 ChatGPT (Codex) 浏览器 OAuth 登录。
 *
 * 成功返回规范化的 OAuth 凭据；用户取消或失败则抛错。
 * 登录期间自动用系统浏览器打开授权页，SDK 内部回调服务（:1455）接收授权码。
 */
export async function loginCodexOAuth(options?: CodexLoginOptions): Promise<CodexOAuthCredentials> {
  const method = options?.method ?? 'browser'
  const previous = activeLogin
  previous?.abort.abort(new Error('登录已取消'))
  const abort = new AbortController()
  let finish!: () => void
  const session: CodexLoginSession = {
    requestId: randomUUID(), ownerId: options?.ownerId, abort,
    settled: new Promise<void>((resolve) => { finish = resolve }),
  }
  activeLogin = session
  const timeout = setTimeout(() => abort.abort(new Error(
    method === 'browser'
      ? 'ChatGPT 登录等待超时。若浏览器已显示成功，请改用设备码登录，或重新登录后粘贴完整回调地址。'
      : 'ChatGPT 设备码登录等待超时，请重新获取设备码并检查 Mirage 的代理连接。',
  )), method === 'browser' ? BROWSER_LOGIN_TIMEOUT_MS : DEVICE_LOGIN_TIMEOUT_MS)

  try {
    // 等上一轮释放回调服务和代理连接，再开始新登录；取消在 SDK 加载期间也有效。
    await previous?.settled
    abort.signal.throwIfAborted()
    const sdk = await loadPiSdk()
    abort.signal.throwIfAborted()
    return await runWithOAuthProxyScope(async () => {
      const runtime = await sdk.ModelRuntime.create({
        credentials: createEphemeralCredentialStore(),
        modelsPath: null,
        allowModelNetwork: false,
      })
      abort.signal.throwIfAborted()
      if (method === 'browser') await checkCallbackPort()
      abort.signal.throwIfAborted()
      let authorizationUrl = ''
      const credentials = await runtime.login('openai-codex', 'oauth', {
        signal: abort.signal,
        prompt: async (prompt) => {
          if (prompt.type === 'select') return method
          if (prompt.type !== 'manual_code' || !authorizationUrl) throw new Error('ChatGPT 登录需要未支持的交互，请使用设备码登录。')
          return new Promise<string>((resolve, reject) => {
            const cleanup = (): void => {
              session.pendingPrompt = undefined
              prompt.signal?.removeEventListener('abort', cancel)
              abort.signal.removeEventListener('abort', cancel)
            }
            const cancel = (): void => {
              cleanup()
              reject(new Error('登录已取消'))
            }
            if (prompt.signal?.aborted || abort.signal.aborted) {
              cancel()
              return
            }
            session.pendingPrompt = {
              state: new URL(authorizationUrl).searchParams.get('state')!,
              resolve: (input) => { cleanup(); resolve(input) },
            }
            prompt.signal?.addEventListener('abort', cancel, { once: true })
            abort.signal.addEventListener('abort', cancel, { once: true })
            options?.onBrowserPrompt?.({ requestId: session.requestId, authorizationUrl })
          })
        },
        notify: (event) => {
          if (event.type === 'auth_url') {
            authorizationUrl = event.url
            options?.onAuthUrl?.(event.url)
            shell.openExternal(event.url).catch((err) => console.error('[Codex OAuth] 打开浏览器失败:', err))
          } else if (event.type === 'device_code') {
            console.log(`[Codex OAuth] 请在浏览器中授权（设备码：${event.userCode}）`)
            options?.onDeviceCode?.({ userCode: event.userCode, verificationUri: event.verificationUri })
            shell.openExternal(event.verificationUri).catch((err) => console.error('[Codex OAuth] 打开设备授权页面失败:', err))
          } else if (event.type === 'progress' || event.type === 'info') {
            console.log(`[Codex OAuth] ${event.message}`)
            options?.onProgress?.(event.message)
          }
        },
      })
      return normalizeCredentials(credentials)
    }, 'openai-codex')
  } catch (error) {
    if (abort.signal.aborted) throw abort.signal.reason
    throw await explainCodexNetworkError(error)
  } finally {
    clearTimeout(timeout)
    session.pendingPrompt = undefined
    if (activeLogin === session) activeLogin = undefined
    finish()
  }
}

/** 没有任何可用代理时，网络类失败几乎都是 OpenAI 在国内无法直连，给出可操作的提示。 */
async function explainCodexNetworkError(error: unknown): Promise<unknown> {
  if (!(error instanceof Error)) return error
  if (!/fetch failed|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|UND_ERR|socket|network|403|unsupported_country|timed? ?out/i.test(`${error.message} ${String(error.cause ?? '')}`)) return error
  if (await getEffectiveProxyUrlForProvider('openai-codex')) return error
  return new Error(`ChatGPT 登录服务无法直连（OpenAI 不支持当前地区直连）。请在「设置 → 代理」开启代理，或先开启系统代理后重试。原始错误：${error.message}`, { cause: error })
}

/** 取消进行中的 Codex OAuth 登录流程（若有）。 */
export function cancelCodexOAuthLogin(ownerId?: number): void {
  if (ownerId !== undefined && activeLogin?.ownerId !== ownerId) return
  activeLogin?.abort.abort(new Error('登录已取消'))
}

/**
 * 用 refresh token 刷新 Codex OAuth 凭据。
 *
 * 返回新的规范化凭据（含新的 expires）。SDK 在 refresh token 未轮换时会复用旧值。
 */
export async function refreshCodexOAuth(refreshToken: string): Promise<CodexOAuthCredentials> {
  const sdk = await loadPiSdk()
  return runWithOAuthProxyScope(async () => {
    const store = createEphemeralCredentialStore({
      type: 'oauth',
      access: '',
      refresh: refreshToken,
      expires: 0,
    })
    const runtime = await sdk.ModelRuntime.create({ credentials: store, modelsPath: null, allowModelNetwork: false })
    // getAuth() 走 provider 的标准 refresh 流程，并通过 store 原子更新凭据。
    await runtime.getAuth('openai-codex')
    return normalizeCredentials(await store.read('openai-codex'))
  }, 'openai-codex')
}
