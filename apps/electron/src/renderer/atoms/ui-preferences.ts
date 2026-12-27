/**
 * UI 偏好设置状态管理
 *
 * 管理用户界面相关的显示偏好，如输入框 Markdown 渲染等。
 */

import { atom, type Setter } from 'jotai'
import { DEFAULT_PRODUCTIVITY_TOOLS_SETTINGS, type AgentTabReviewer, type ProductivityToolsSettings } from '@/types/settings'

// ===== Jotai Atoms =====

/** 粘贴长文本时是否自动转为附件 */
export const longTextPasteAsAttachmentEnabledAtom = atom<boolean>(false)

/** 输入框是否渲染 Markdown 富文本格式（默认关闭，纯文本模式；开启后渲染富文本，仍保留 Mention 引用） */
export const richTextRenderingEnabledAtom = atom<boolean>(false)

/** 左侧会话列表悬浮预览迷你地图（默认关闭，需手动开启） */
export const sessionHoverPreviewEnabledAtom = atom<boolean>(false)

/** 手动显示建议与 Persistent 自动接续分别控制，共用复核方式。 */
export const agentTabSuggestionsEnabledAtom = atom<boolean>(true)
export const persistentAutoTabEnabledAtom = atom<boolean>(true)
export const agentTabReviewerAtom = atom<AgentTabReviewer>('local')
export const agentTabShareArtifactsAtom = atom(false)

/** 默认全部可见；初始化后由通用设置同步。 */
export const productivityToolsAtom = atom<ProductivityToolsSettings>(DEFAULT_PRODUCTIVITY_TOOLS_SETTINGS)

// ===== 初始化 =====

/**
 * 从主进程加载 UI 偏好设置
 */
export async function initializeUiPreferences(set: Setter): Promise<void> {
  try {
    const settings = await window.electronAPI.getSettings()
    set(longTextPasteAsAttachmentEnabledAtom, settings.longTextPasteAsAttachmentEnabled ?? false)
    set(richTextRenderingEnabledAtom, settings.richTextRenderingEnabled ?? false)
    set(sessionHoverPreviewEnabledAtom, settings.sessionHoverPreviewEnabled ?? false)
    set(productivityToolsAtom, settings.productivityTools)
    set(agentTabSuggestionsEnabledAtom, settings.agentTabSuggestionsEnabled ?? true)
    set(persistentAutoTabEnabledAtom, settings.persistentAutoTabEnabled ?? true)
    set(agentTabReviewerAtom, settings.agentTabReviewer ?? 'local')
    set(agentTabShareArtifactsAtom, !!settings.agentTabReviewer && settings.agentTabReviewer !== 'local'
      && settings.agentTabShareArtifacts === true)
  } catch (error) {
    console.error('[UI偏好] 初始化失败:', error)
  }
}

// ===== 持久化更新 =====

export async function updateAgentTabSuggestionsEnabled(enabled: boolean): Promise<void> {
  await window.electronAPI.updateSettings({ agentTabSuggestionsEnabled: enabled })
}

export async function updatePersistentAutoTabEnabled(enabled: boolean): Promise<void> {
  await window.electronAPI.updateSettings({ persistentAutoTabEnabled: enabled })
}

export async function updateAgentTabReviewer(reviewer: AgentTabReviewer): Promise<void> {
  await window.electronAPI.updateSettings({ agentTabReviewer: reviewer, agentTabShareArtifacts: false })
}

export async function updateAgentTabShareArtifacts(enabled: boolean, reviewer: AgentTabReviewer): Promise<void> {
  // 启用时带上用户正在看的对象。主进程会拒绝过期页面为新对象打开授权。
  await window.electronAPI.updateSettings({ agentTabShareArtifacts: enabled, ...(enabled && { agentTabReviewer: reviewer }) })
}

/**
 * 更新长文本粘贴转附件开关并持久化
 */
export async function updateLongTextPasteAsAttachmentEnabled(enabled: boolean): Promise<void> {
  await window.electronAPI.updateSettings({ longTextPasteAsAttachmentEnabled: enabled })
}

/**
 * 更新输入框 Markdown 渲染开关并持久化
 */
export async function updateRichTextRenderingEnabled(enabled: boolean): Promise<void> {
  await window.electronAPI.updateSettings({ richTextRenderingEnabled: enabled })
}

/**
 * 更新左侧会话悬浮预览开关并持久化
 */
export async function updateSessionHoverPreviewEnabled(enabled: boolean): Promise<void> {
  await window.electronAPI.updateSettings({ sessionHoverPreviewEnabled: enabled })
}

/** 更新 Todo、日程与 Obsidian 的通用可用性设置。 */
export async function updateProductivityTools(settings: ProductivityToolsSettings): Promise<void> {
  await window.electronAPI.updateSettings({ productivityTools: settings })
}
