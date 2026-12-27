/**
 * 应用设置服务
 *
 * 管理应用设置（主题模式等）的读写。
 * 正式版存储在 ~/.mirage/settings.json
 */

import { readFileSync, existsSync } from 'node:fs'
import { writeJsonFileAtomic } from './safe-file'
import { getSettingsPath } from './config-paths'
import { isGitAttributionEnabled } from './agent-git-attribution'
import { normalizeTabReviewer, sameTabReviewer } from './agent-tab-policy'
import { DEFAULT_THEME_MODE, normalizeProductivityToolsSettings } from '../../types'
import type { AgentIslandSettings, AppSettings } from '../../types'
import { getTerminalProfilesForPlatform, isTerminalProfile } from '@proma/shared'

// 关闭后再开启也不能恢复旧轮次尚未发送的成品，信号只存在于本次主进程中。
let shareConsent = new AbortController()
export function getTabArtifactConsentSignal(): AbortSignal {
  return shareConsent.signal
}

function sanitizeAgentIslandSettings(input: unknown): AgentIslandSettings | undefined {
  if (!input || typeof input !== 'object') return undefined
  const raw = input as { enabled?: unknown }
  return typeof raw.enabled === 'boolean' ? { enabled: raw.enabled } : undefined
}

export function sanitizeWindowsTerminalProfile(input: unknown): AppSettings['lastWindowsTerminalProfile'] {
  return isTerminalProfile(input) && getTerminalProfilesForPlatform('win32').includes(input)
    ? input
    : undefined
}

function defaultSettings(): AppSettings {
  return {
    themeMode: DEFAULT_THEME_MODE,
    onboardingCompleted: false,
    environmentCheckSkipped: false,
    notificationsEnabled: true,
    longTextPasteAsAttachmentEnabled: false,
    richTextRenderingEnabled: false,
    feishuSessionMirror: { mode: 'off' },
    visionRelay: { enabled: false },
    windowsShellPreference: 'auto',
    agentThinking: { type: 'adaptive' },
    gitAttributionEnabled: isGitAttributionEnabled(),
    productivityTools: normalizeProductivityToolsSettings(undefined),
  }
}

/** 旧版听写配置只保留在原文件，既不通过通用设置接口返回，也不接受界面覆盖。 */
function activeSettings<T extends Partial<AppSettings>>(settings: T): T {
  const clean: T & { voiceDictation?: unknown } = { ...settings }
  delete clean.voiceDictation
  if (clean.shortcutOverrides?.['voice-dictation']) {
    clean.shortcutOverrides = { ...clean.shortcutOverrides }
    delete clean.shortcutOverrides['voice-dictation']
  }
  return clean
}

export function getSettings(): AppSettings {
  return activeSettings(readStoredSettings())
}

function readStoredSettings(): AppSettings {
  const filePath = getSettingsPath()

  if (!existsSync(filePath)) {
    return defaultSettings()
  }

  try {
    const raw = readFileSync(filePath, 'utf-8')
    const data = JSON.parse(raw) as Partial<AppSettings> & {
      experimentalAgentRuntimeSwitchEnabled?: boolean
      agentRuntime?: unknown
      agentChannelIds?: unknown
      builtinMcpDisabledIds?: unknown
      interfaceVariant?: unknown
      /** PR #1895 早期构建写入的无平台 profile 字段；仅在 Windows 上迁移。 */
      lastTerminalProfile?: unknown
    }
    // Pi-only：读取时丢弃旧 runtime selector、界面风格与 Claude 白名单，避免下次写回复活。
    const {
      experimentalAgentRuntimeSwitchEnabled: _legacyRuntimeSwitch,
      agentRuntime: _legacyAgentRuntime,
      agentChannelIds: _legacyAgentChannelIds,
      builtinMcpDisabledIds: _legacyBuiltinMcpDisabledIds,
      interfaceVariant: _legacyInterfaceVariant,
      lastTerminalProfile: legacyLastTerminalProfile,
      ...settings
    } = data
    const reviewer = normalizeTabReviewer(settings.agentTabReviewer)
    return {
      ...settings,
      ...(settings.agentTabReviewer !== undefined && { agentTabReviewer: reviewer }),
      agentTabShareArtifacts: reviewer !== 'local' && settings.agentTabShareArtifacts === true,
      themeMode: data.themeMode || DEFAULT_THEME_MODE,
      onboardingCompleted: data.onboardingCompleted ?? false,
      environmentCheckSkipped: data.environmentCheckSkipped ?? false,
      notificationsEnabled: data.notificationsEnabled ?? true,
      longTextPasteAsAttachmentEnabled: data.longTextPasteAsAttachmentEnabled ?? false,
      richTextRenderingEnabled: data.richTextRenderingEnabled ?? false,
      feishuSessionMirror: data.feishuSessionMirror ?? { mode: 'off' },
      visionRelay: data.visionRelay ?? { enabled: false },
      windowsShellPreference: settings.windowsShellPreference ?? 'auto',
      lastWindowsTerminalProfile: process.platform === 'win32'
        ? sanitizeWindowsTerminalProfile(settings.lastWindowsTerminalProfile ?? legacyLastTerminalProfile)
        : undefined,
      agentThinking: settings.agentThinking ?? { type: 'adaptive' },
      gitAttributionEnabled: isGitAttributionEnabled(settings.gitAttributionEnabled),
      // 缺省全部开启：老配置文件不会因升级意外隐藏生产力工具。
      productivityTools: normalizeProductivityToolsSettings(data.productivityTools),
      // 仅保留 macOS 原生 Island 开关；清理旧非原生 surface 的持久化残留字段。
      agentIsland: sanitizeAgentIslandSettings(data.agentIsland),
    }
  } catch (error) {
    console.error('[设置] 读取失败:', error)
    return defaultSettings()
  }
}

/**
 * 更新应用设置
 *
 * 合并更新字段并写入文件。
 */
export function updateSettings(updates: Partial<AppSettings>): AppSettings {
  const current = readStoredSettings()
  const previous = normalizeTabReviewer(current.agentTabReviewer)
  const reviewer = Object.hasOwn(updates, 'agentTabReviewer') ? normalizeTabReviewer(updates.agentTabReviewer) : previous
  const changed = !sameTabReviewer(previous, reviewer)
  if (updates.agentTabShareArtifacts === true && (changed || reviewer === 'local')) {
    throw new Error('请先选择复核模型，再单独开启成品分享')
  }
  const updated: AppSettings = {
    ...current,
    ...activeSettings(updates),
    ...(Object.hasOwn(updates, 'agentTabReviewer') && { agentTabReviewer: reviewer }),
    agentTabShareArtifacts: !changed && reviewer !== 'local'
      && (Object.hasOwn(updates, 'agentTabShareArtifacts') ? updates.agentTabShareArtifacts : current.agentTabShareArtifacts) === true,
    // 仅保留 macOS 原生 Island 开关，避免旧非原生 surface 字段被继续回写。
    agentIsland: updates.agentIsland === undefined
      ? sanitizeAgentIslandSettings(current.agentIsland)
      : sanitizeAgentIslandSettings({ ...current.agentIsland, ...updates.agentIsland }),
    productivityTools: updates.productivityTools === undefined
      ? normalizeProductivityToolsSettings(current.productivityTools)
      : normalizeProductivityToolsSettings({ ...current.productivityTools, ...updates.productivityTools }),
  }
  const previousShortcut = current.shortcutOverrides?.['voice-dictation']
  if (previousShortcut) {
    updated.shortcutOverrides = { ...updated.shortcutOverrides, 'voice-dictation': previousShortcut }
  }
  const filePath = getSettingsPath()

  try {
    writeJsonFileAtomic(filePath, updated)
    if (changed || (current.agentTabShareArtifacts === true && (!updated.agentTabShareArtifacts
      || Number(updated.agentMaxBudgetUsd) > 0))) {
      shareConsent.abort()
      shareConsent = new AbortController()
    }
    console.log('[设置] 已更新 keys:', Object.keys(updates).join(', '))
  } catch (error) {
    console.error('[设置] 写入失败:', error)
    throw new Error('写入应用设置失败')
  }

  return activeSettings(updated)
}
