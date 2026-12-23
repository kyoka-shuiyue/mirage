/**
 * 全局代理配置服务
 *
 * 管理应用的全局代理配置，支持系统代理自动检测和手动配置。
 * 配置文件存储在 ~/.proma/proxy-settings.json。
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { ProviderType, ProxyConfig } from '@proma/shared'
import { getProxySettingsPath } from './config-paths'
import { detectSystemProxy } from './system-proxy-detector'

/**
 * 默认代理配置
 */
const DEFAULT_PROXY_CONFIG: ProxyConfig = {
  enabled: false,
  mode: 'system',
  manualUrl: '',
}

const SYSTEM_PROXY_CACHE_TTL_MS = 30_000
let systemProxyCache: { expiresAt: number; result: Awaited<ReturnType<typeof detectSystemProxy>> } | undefined
let pendingSystemProxyDetection: Promise<Awaited<ReturnType<typeof detectSystemProxy>>> | undefined

/**
 * 系统代理检测可能需要调用 OS 命令。合并并短暂缓存检测，避免网络请求热路径重复触发它。
 */
async function getCachedSystemProxy(): Promise<Awaited<ReturnType<typeof detectSystemProxy>>> {
  const now = Date.now()
  if (systemProxyCache && systemProxyCache.expiresAt > now) return systemProxyCache.result

  if (!pendingSystemProxyDetection) {
    pendingSystemProxyDetection = detectSystemProxy()
      .then((result) => {
        systemProxyCache = { result, expiresAt: Date.now() + SYSTEM_PROXY_CACHE_TTL_MS }
        return result
      })
      .finally(() => {
        pendingSystemProxyDetection = undefined
      })
  }

  return await pendingSystemProxyDetection
}

/** 代理 URL 可能携带认证信息；日志中绝不能输出其用户名或密码。 */
export function redactProxyUrl(proxyUrl: string): string {
  try {
    const url = new URL(proxyUrl)
    if (!['http:', 'https:', 'socks:', 'socks4:', 'socks5:'].includes(url.protocol)) {
      return '[invalid proxy URL]'
    }
    if (url.username || url.password) {
      url.username = '***'
      url.password = '***'
    }
    return url.toString()
  } catch {
    return '[invalid proxy URL]'
  }
}

/**
 * 读取代理配置
 *
 * 如果配置文件不存在，返回默认配置。
 */
export async function getProxySettings(): Promise<ProxyConfig> {
  const configPath = getProxySettingsPath()

  if (!existsSync(configPath)) {
    console.log('[代理配置] 配置文件不存在，使用默认配置')
    return DEFAULT_PROXY_CONFIG
  }

  try {
    const raw = readFileSync(configPath, 'utf-8')
    return JSON.parse(raw) as ProxyConfig
  } catch (error) {
    console.error('[代理配置] 读取配置失败:', error)
    return DEFAULT_PROXY_CONFIG
  }
}

/**
 * 保存代理配置
 *
 * @param config 代理配置
 */
export async function saveProxySettings(config: ProxyConfig): Promise<void> {
  const configPath = getProxySettingsPath()

  try {
    writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf-8')
    systemProxyCache = undefined
    console.log('[代理配置] 配置已保存:', {
      ...config,
      manualUrl: config.manualUrl ? redactProxyUrl(config.manualUrl) : '',
    })
  } catch (error) {
    console.error('[代理配置] 保存配置失败:', error)
    throw new Error('保存代理配置失败')
  }
}

/**
 * 获取当前生效的代理 URL
 *
 * 根据配置返回实际使用的代理地址：
 * - 如果代理未启用，返回 undefined
 * - 如果是系统代理模式，自动检测系统代理
 * - 如果是手动模式，返回手动配置的地址
 *
 * @returns 代理 URL（如果有）
 */
/**
 * 这些订阅渠道在国内无法直连（2026-10 实测：auth.openai.com 直连 403、chatgpt.com 直连超时）。
 * 用户没开 Mirage 代理时，系统浏览器能走系统代理完成授权，主进程的换 token 与后续请求却会直连失败，
 * 表现为「登录后无法使用」。对这类渠道，Mirage 代理关闭时自动沿用已检测到的系统代理。
 */
const SYSTEM_PROXY_FALLBACK_PROVIDERS: ReadonlySet<ProviderType> = new Set<ProviderType>(['openai-codex'])

export function needsSystemProxyFallback(provider: ProviderType | undefined): boolean {
  return provider !== undefined && SYSTEM_PROXY_FALLBACK_PROVIDERS.has(provider)
}

/** 按渠道取代理：已开启 Mirage 代理时与 getEffectiveProxyUrl 一致；否则仅对订阅渠道回退到系统代理。 */
export async function getEffectiveProxyUrlForProvider(provider: ProviderType | undefined): Promise<string | undefined> {
  const config = await getProxySettings()
  if (config.enabled || !needsSystemProxyFallback(provider)) return getEffectiveProxyUrl()
  const result = await getCachedSystemProxy()
  if (result.success && result.proxyUrl) {
    console.log(`[代理配置] ${provider} 无法直连，Mirage 代理未开启，自动使用系统代理:`, redactProxyUrl(result.proxyUrl))
    return result.proxyUrl
  }
  return undefined
}

export async function getEffectiveProxyUrl(): Promise<string | undefined> {
  const config = await getProxySettings()

  if (!config.enabled) {
    return undefined
  }

  if (config.mode === 'system') {
    const result = await getCachedSystemProxy()
    if (result.success && result.proxyUrl) {
      console.log('[代理配置] 使用系统代理:', redactProxyUrl(result.proxyUrl))
      return result.proxyUrl
    }
    console.log('[代理配置] 系统代理检测失败:', result.message)
    return undefined
  }

  // 手动模式
  if (config.manualUrl.trim()) {
    console.log('[代理配置] 使用手动配置代理:', redactProxyUrl(config.manualUrl))
    return config.manualUrl.trim()
  }

  return undefined
}
