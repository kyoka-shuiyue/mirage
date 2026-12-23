/**
 * 订阅渠道的系统代理回退（由 proxy-provider-fallback.test.ts 在独立进程中运行）。
 */

import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mirage-proxy-fallback-'))
const settingsPath = join(dir, 'proxy-settings.json')
let systemProxy: { success: boolean; proxyUrl?: string; message?: string } = { success: true, proxyUrl: 'http://127.0.0.1:7890' }

mock.module('./config-paths', () => ({ getProxySettingsPath: () => settingsPath }))
mock.module('./system-proxy-detector', () => ({ detectSystemProxy: async () => systemProxy }))

const { getEffectiveProxyUrlForProvider, needsSystemProxyFallback } = await import('./proxy-settings-service')

function writeSettings(value: Record<string, unknown>): void {
  writeFileSync(settingsPath, JSON.stringify(value))
}

beforeEach(() => {
  systemProxy = { success: true, proxyUrl: 'http://127.0.0.1:7890' }
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('订阅渠道的代理回退', () => {
  test('Mirage 代理关闭时，ChatGPT 订阅自动使用系统代理', async () => {
    writeSettings({ enabled: false, mode: 'system', manualUrl: '' })
    expect(needsSystemProxyFallback('openai-codex')).toBe(true)
    expect(await getEffectiveProxyUrlForProvider('openai-codex')).toBe('http://127.0.0.1:7890')
  })

  test('其他渠道保持原行为：代理关闭即直连', async () => {
    writeSettings({ enabled: false, mode: 'system', manualUrl: '' })
    expect(await getEffectiveProxyUrlForProvider('deepseek')).toBeUndefined()
    expect(await getEffectiveProxyUrlForProvider(undefined)).toBeUndefined()
  })

  test('用户开启了手动代理时以用户设置为准', async () => {
    writeSettings({ enabled: true, mode: 'manual', manualUrl: 'http://10.0.0.2:8080' })
    expect(await getEffectiveProxyUrlForProvider('openai-codex')).toBe('http://10.0.0.2:8080')
  })
})
