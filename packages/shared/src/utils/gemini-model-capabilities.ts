import type { AgentThinkingLevel } from '../types/agent'
import { isNonTextModelSku, normalizeModelFamilyId } from './model-family-id'

export type GeminiThinkingLevel = Extract<AgentThinkingLevel, 'minimal' | 'low' | 'medium' | 'high'>

export interface GeminiThinkingCapability {
  thinkingLevels: readonly GeminiThinkingLevel[]
  defaultThinkingLevel: GeminiThinkingLevel
  /** 思考无法关闭且必须显式传 thinkingLevel（Gemini 4） */
  thinkingRequired?: boolean
}

export interface GeminiModelCapability extends GeminiThinkingCapability {
  contextWindow: number
  maxOutputTokens: number
}

const ONE_MILLION = 1_000_000
const GEMINI_4_CONTEXT = 1_048_576
/** Gemini 4 单次请求输出上限；更长输出需 continuationToken 续写 */
const GEMINI_4_MAX_OUTPUT = 32_768
const SIXTY_FOUR_K = 65_536

const ALL_LEVELS = ['minimal', 'low', 'medium', 'high'] as const satisfies readonly GeminiThinkingLevel[]
const NO_MINIMAL_LEVELS = ['low', 'medium', 'high'] as const satisfies readonly GeminiThinkingLevel[]

/**
 * Gemini 文本模型的产品级能力表。
 *
 * Pi catalog 负责 Agent runtime 的协议与计费元数据；这里仅保存 Mirage 必须跨
 * Agent、Chat 和上下文展示共用的官方模型约束，避免把 Image / Live SKU 误判为 1M。
 */
const GEMINI_TEXT_MODEL_CAPABILITIES: Readonly<Record<string, GeminiModelCapability>> = {
  'gemini-3-flash-preview': {
    contextWindow: ONE_MILLION,
    maxOutputTokens: SIXTY_FOUR_K,
    thinkingLevels: ALL_LEVELS,
    defaultThinkingLevel: 'high',
  },
  'gemini-3.1-pro': {
    contextWindow: ONE_MILLION,
    maxOutputTokens: SIXTY_FOUR_K,
    thinkingLevels: NO_MINIMAL_LEVELS,
    defaultThinkingLevel: 'high',
  },
  'gemini-3.1-pro-preview': {
    contextWindow: ONE_MILLION,
    maxOutputTokens: SIXTY_FOUR_K,
    thinkingLevels: NO_MINIMAL_LEVELS,
    defaultThinkingLevel: 'high',
  },
  // Google catalog 在启用 custom tools 时使用此精确别名；它仍是同一文本模型，
  // 不能误回退到旧版 thinkingBudget 或默认 200K 上下文。
  'gemini-3.1-pro-preview-customtools': {
    contextWindow: ONE_MILLION,
    maxOutputTokens: SIXTY_FOUR_K,
    thinkingLevels: NO_MINIMAL_LEVELS,
    defaultThinkingLevel: 'high',
  },
  'gemini-3.1-flash-lite': {
    contextWindow: ONE_MILLION,
    maxOutputTokens: SIXTY_FOUR_K,
    thinkingLevels: ALL_LEVELS,
    defaultThinkingLevel: 'minimal',
  },
  'gemini-3.1-flash-lite-preview': {
    contextWindow: ONE_MILLION,
    maxOutputTokens: SIXTY_FOUR_K,
    thinkingLevels: ALL_LEVELS,
    defaultThinkingLevel: 'minimal',
  },
  'gemini-3.5-flash': {
    contextWindow: ONE_MILLION,
    maxOutputTokens: SIXTY_FOUR_K,
    thinkingLevels: ALL_LEVELS,
    defaultThinkingLevel: 'medium',
  },
  'gemini-3.5-flash-lite': {
    contextWindow: ONE_MILLION,
    maxOutputTokens: SIXTY_FOUR_K,
    thinkingLevels: ALL_LEVELS,
    defaultThinkingLevel: 'minimal',
  },
  'gemini-3.6-flash': {
    contextWindow: ONE_MILLION,
    maxOutputTokens: SIXTY_FOUR_K,
    thinkingLevels: ALL_LEVELS,
    defaultThinkingLevel: 'medium',
  },
  'gemini-3.7-flash': {
    contextWindow: ONE_MILLION,
    maxOutputTokens: SIXTY_FOUR_K,
    thinkingLevels: NO_MINIMAL_LEVELS,
    defaultThinkingLevel: 'medium',
  },
  // Gemini 4 Argon：thinkingLevel 必填、不能关闭思考，支持 low / medium（默认）/ high。
  // 依据 ai.google.dev thinking 文档与 Pi catalog（2026-10 核验）。
  'gemini-4-argon': {
    contextWindow: GEMINI_4_CONTEXT,
    maxOutputTokens: GEMINI_4_MAX_OUTPUT,
    thinkingLevels: NO_MINIMAL_LEVELS,
    defaultThinkingLevel: 'medium',
    thinkingRequired: true,
  },
  'gemini-4-argon-cyber-permissive': {
    contextWindow: GEMINI_4_CONTEXT,
    maxOutputTokens: GEMINI_4_MAX_OUTPUT,
    thinkingLevels: NO_MINIMAL_LEVELS,
    defaultThinkingLevel: 'high',
    thinkingRequired: true,
  },
  'gemini-3.8-flash': {
    contextWindow: ONE_MILLION,
    maxOutputTokens: SIXTY_FOUR_K,
    thinkingLevels: NO_MINIMAL_LEVELS,
    defaultThinkingLevel: 'medium',
  },
}

function normalizeGeminiModelId(modelId: string | undefined): string | undefined {
  return normalizeModelFamilyId(modelId)
}

/** 新渠道文本型号的兼容档位；不据此推断未经核实的上下文和输出上限。 */
const GEMINI_4_GATEWAY_THINKING: GeminiThinkingCapability = {
  thinkingLevels: NO_MINIMAL_LEVELS,
  defaultThinkingLevel: 'medium',
  thinkingRequired: true,
}

export function getGeminiThinkingCapability(modelId: string | undefined): GeminiThinkingCapability | undefined {
  const known = getGeminiModelCapability(modelId)
  if (known) return known
  const normalized = normalizeGeminiModelId(modelId)
  // 只识别明确的文本型号，排除 image / Live / TTS / audio SKU。
  const family = normalized && /^gemini-(\d+)(?:\.\d+)?-(?:carbon|hydrogen|argon)(?:-|$)/.exec(normalized)
  if (normalized && family && Number(family[1]) >= 4 && !isNonTextModelSku(normalized)) {
    return GEMINI_4_GATEWAY_THINKING
  }
  const legacy = normalized && /^gemini-(\d+)(?:\.(\d+))?-(pro|flash)(-lite)?(?:-|$)/.exec(normalized)
  if (normalized && legacy && Number(legacy[1]) >= 3 && !isNonTextModelSku(normalized)) {
    const major = Number(legacy[1]), minor = Number(legacy[2] ?? 0)
    // 没有已知基线的旧 Pro/Lite 不能套用 Flash；新版本沿各自分支继承。
    if (major === 3 && minor === 0 && (legacy[3] === 'pro' || legacy[4])) return undefined
    const baseline = legacy[3] === 'pro' ? 'gemini-3.1-pro'
      : legacy[4] ? 'gemini-3.5-flash-lite'
        : major > 3 || minor >= 7 ? 'gemini-3.8-flash' : minor >= 5 ? 'gemini-3.5-flash' : 'gemini-3-flash-preview'
    const knownThinking = GEMINI_TEXT_MODEL_CAPABILITIES[baseline]!
    return { thinkingLevels: knownThinking.thinkingLevels, defaultThinkingLevel: knownThinking.defaultThinkingLevel }
  }
  return undefined
}

export function getGeminiModelCapability(modelId: string | undefined): GeminiModelCapability | undefined {
  const normalized = normalizeGeminiModelId(modelId)
  if (!normalized) return undefined
  const exact = GEMINI_TEXT_MODEL_CAPABILITIES[normalized]
  if (exact) return exact
  // 预览、日期等后缀的 Gemini 4 文本模型沿用同一约束；图片 / Live 等 SKU 不套用
  if (/^gemini-4-argon-(?!.*(?:image|live|tts|audio))/.test(normalized)) {
    return /cyber-permissive/.test(normalized)
      ? GEMINI_TEXT_MODEL_CAPABILITIES['gemini-4-argon-cyber-permissive']
      : GEMINI_TEXT_MODEL_CAPABILITIES['gemini-4-argon']
  }
  return undefined
}

export function normalizeGeminiThinkingLevel(
  modelId: string | undefined,
  level: GeminiThinkingLevel | undefined,
): GeminiThinkingLevel | undefined {
  const capability = getGeminiThinkingCapability(modelId)
  if (!capability) return level
  return level && capability.thinkingLevels.includes(level) ? level : capability.defaultThinkingLevel
}
