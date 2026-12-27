import type { ProviderType } from './channel'
import type { AgentThinkingLevel } from './agent'
import { getGeminiThinkingCapability } from '../utils/gemini-model-capabilities'
import { isNonTextModelSku, matchMiniMaxLanguageModel, normalizeModelFamilyId, splitReasoningRoute } from '../utils/model-family-id'

/** Mirage 可识别的 reasoning 请求协议族。 */
export type ReasoningTransport =
  | 'anthropic-messages'
  | 'openai-completions'
  | 'openai-responses'
  | 'other'

/**
 * 将渠道归类到其实际的 reasoning 请求协议。
 *
 * 渠道名不能直接决定请求字段；profile 必须同时匹配模型 ID 和 transport，
 * 才能避免把 OpenAI 的 reasoning_effort 发送到 Anthropic endpoint。
 */
export function inferReasoningTransport(provider: ProviderType | undefined): ReasoningTransport {
  switch (provider) {
    case 'openai':
    case 'opencode-go-openai':
    case 'zhipu':
    case 'doubao':
    case 'doubao-api':
    case 'qwen':
    case 'custom':
      return 'openai-completions'
    case 'openai-codex':
    case 'openai-responses':
    case 'xai':
      return 'openai-responses'
    case 'google':
      return 'other'
    default:
      return 'anthropic-messages'
  }
}

/** 编译器据此生成 runtime 专属请求参数。 */
export type ReasoningEncodingKind =
  | 'adaptive-effort'
  | 'deepseek-output-effort'
  | 'openai-reasoning-effort'
  | 'zai-thinking-effort'
  | 'anthropic-thinking-budget'
  | 'google-thinking-level'
  | 'minimax-thinking'

/** 每个产品等级映射为目标协议可接受的 effort 值。 */
export type ReasoningEffortMap = Partial<Record<AgentThinkingLevel, string | null>>

export interface ReasoningEncoding {
  kind: ReasoningEncodingKind
  effortMap: ReasoningEffortMap
}

export interface ReasoningProfile {
  id: 'deepseek-v4-flash' | 'deepseek-flash' | 'deepseek-v4-pro' | 'kimi-k3' | 'kimi-k3.1-pro' | 'kimi-k3.2-flash' | 'glm-5.2' | 'glm-5.3' | 'openai-reasoning-standard' | 'openai-reasoning-max' | 'openai-reasoning-astra' | 'openai-reasoning-sol' | 'openai-reasoning-sol-6.1' | 'openai-reasoning-luna' | 'claude-adaptive' | 'gemini-thinking' | 'grok-reasoning' | 'grok-fixed' | 'grok-non-reasoning' | 'minimax-m3' | 'minimax-effort'
  levels: readonly AgentThinkingLevel[]
  defaultLevel: AgentThinkingLevel
  normalize(level: AgentThinkingLevel | undefined): AgentThinkingLevel
  encodings: Partial<Record<ReasoningTransport, ReasoningEncoding>>
  /** 模型 ID 已携带固定路由档位；请求必须交由路由管理，不再注入预算。 */
  fixedLevel?: AgentThinkingLevel
  control?: 'toggle'
}

/** Pi model catalog 中与会话级 reasoning 选择有关的最小元数据。 */
export interface PiCatalogReasoningMetadata {
  reasoning?: boolean
  thinkingLevelMap?: Partial<Record<AgentThinkingLevel, string | null>>
}

/**
 * 可跨主进程和渲染进程传输的 reasoning capability。
 *
 * 不携带 protocol encoding；Pi catalog 继续负责把所选 level 编码为实际请求字段。
 */
export interface ReasoningCapability {
  source: 'profile' | 'pi-catalog' | 'channel' | 'model-id' | 'unknown'
  mode: 'adjustable' | 'toggle' | 'fixed' | 'automatic' | 'unsupported' | 'unknown'
  levels: readonly AgentThinkingLevel[]
  defaultLevel: AgentThinkingLevel
}

/** 渠道模型列表可明确声明控制方式；缺省时才继承系列规则。 */
export interface ModelReasoningDeclaration {
  mode: Exclude<ReasoningCapability['mode'], 'unknown'>
  levels?: readonly AgentThinkingLevel[]
  defaultLevel?: AgentThinkingLevel
}

export interface ResolveReasoningCapabilityInput {
  profile?: ReasoningProfile
  catalog?: PiCatalogReasoningMetadata
  declaration?: ModelReasoningDeclaration
  transport?: ReasoningTransport
}

export interface ResolveReasoningProfileInput {
  modelId: string | undefined
  transport: ReasoningTransport
}

const DEEPSEEK_V4_LEVELS = ['off', 'low', 'high', 'xhigh', 'max'] as const satisfies readonly AgentThinkingLevel[]
const K3_LEVELS = ['off', 'low', 'high', 'max'] as const satisfies readonly AgentThinkingLevel[]
const GLM_52_LEVELS = ['off', 'high', 'max'] as const satisfies readonly AgentThinkingLevel[]
const GLM_53_LEVELS = ['low', 'high', 'max'] as const satisfies readonly AgentThinkingLevel[]
/**
 * GLM-5.3 强制开启思考，深度由 reasoning_effort / output_config.effort 控制。
 * Coding Plan 会把历史开关输入映射为 low，故不向运行时暴露 off。
 */
const GLM_53_EFFORT_MAP: ReasoningEffortMap = {
  off: null,
  minimal: null,
  low: 'low',
  medium: null,
  high: 'high',
  xhigh: null,
  max: 'max',
}
const OPENAI_STANDARD_LEVELS = ['off', 'low', 'medium', 'high', 'xhigh'] as const satisfies readonly AgentThinkingLevel[]
const OPENAI_MAX_LEVELS = [...OPENAI_STANDARD_LEVELS, 'max'] as const satisfies readonly AgentThinkingLevel[]

// DeepSeek Anthropic compatibility only honors output_config.effort. The official
// V4 Flash and Pro mappings differ at low and xhigh; off is handled by emitting
// `thinking: { type: 'disabled' }` rather than an effort value.
const DEEPSEEK_V4_FLASH_EFFORT_MAP: ReasoningEffortMap = {
  minimal: null,
  low: 'low',
  medium: null,
  high: 'high',
  xhigh: 'high',
  max: 'max',
}
const DEEPSEEK_V4_PRO_EFFORT_MAP: ReasoningEffortMap = {
  minimal: null,
  low: 'high',
  medium: null,
  high: 'high',
  xhigh: 'max',
  max: 'max',
}

const K3_EFFORT_MAP: ReasoningEffortMap = {
  minimal: 'low',
  low: 'low',
  medium: 'high',
  high: 'high',
  xhigh: 'max',
  max: 'max',
}

const GLM_52_OPENAI_EFFORT_MAP: ReasoningEffortMap = {
  minimal: null,
  low: 'high',
  medium: 'high',
  high: 'high',
  xhigh: 'max',
  max: 'max',
}

const GLM_52_ANTHROPIC_EFFORT_MAP: ReasoningEffortMap = {
  minimal: 'high',
  low: 'high',
  medium: 'high',
  high: 'high',
  xhigh: 'max',
  max: 'max',
}

// Pi uses this sparse map as an override for its native level mapping. In particular,
// off must become none because OpenAI reasoning models otherwise default to medium.
const OPENAI_STANDARD_EFFORT_MAP: ReasoningEffortMap = {
  off: 'none',
  minimal: 'low',
  xhigh: 'xhigh',
}
const OPENAI_MAX_EFFORT_MAP: ReasoningEffortMap = {
  ...OPENAI_STANDARD_EFFORT_MAP,
  max: 'max',
}

function normalizeDeepSeekV4Level(level: AgentThinkingLevel | undefined): AgentThinkingLevel {
  switch (level) {
    case 'off':
      return 'off'
    case 'minimal':
    case 'low':
      return 'low'
    case 'medium':
    case 'high':
      return 'high'
    case 'xhigh':
      return 'xhigh'
    case 'max':
      return 'max'
    default:
      return 'high'
  }
}

function normalizeK3Level(level: AgentThinkingLevel | undefined): AgentThinkingLevel {
  switch (level) {
    case 'off':
      return 'off'
    case 'minimal':
    case 'low':
      return 'low'
    case 'medium':
    case 'high':
      return 'high'
    case 'xhigh':
    case 'max':
      return 'max'
    default:
      return 'high'
  }
}

function normalizeGlm52Level(level: AgentThinkingLevel | undefined): AgentThinkingLevel {
  if (level === 'off') return 'off'
  return level === 'xhigh' || level === 'max' ? 'max' : 'high'
}

function normalizeGlm53Level(level: AgentThinkingLevel | undefined): AgentThinkingLevel {
  switch (level) {
    case 'minimal':
    case 'low':
    case 'off':
      return 'low'
    case 'medium':
    case 'high':
      return 'high'
    case 'xhigh':
    case 'max':
      return 'max'
    default:
      return 'max'
  }
}

function normalizeOpenAIStandardLevel(level: AgentThinkingLevel | undefined): AgentThinkingLevel {
  if (level === 'off') return 'off'
  if (level === 'minimal') return 'low'
  if (level === 'max') return 'xhigh'
  return level ?? 'high'
}

function normalizeOpenAIMaxLevel(level: AgentThinkingLevel | undefined): AgentThinkingLevel {
  if (level === 'minimal') return 'low'
  return level ?? 'high'
}

const DEEPSEEK_V4_FLASH_PROFILE: ReasoningProfile = {
  id: 'deepseek-v4-flash',
  levels: DEEPSEEK_V4_LEVELS,
  defaultLevel: 'high',
  normalize: normalizeDeepSeekV4Level,
  encodings: {
    'anthropic-messages': { kind: 'deepseek-output-effort', effortMap: DEEPSEEK_V4_FLASH_EFFORT_MAP },
  },
}

const DEEPSEEK_FLASH_PROFILE: ReasoningProfile = {
  id: 'deepseek-flash',
  levels: DEEPSEEK_V4_LEVELS,
  defaultLevel: 'high',
  normalize: normalizeDeepSeekV4Level,
  encodings: {
    'anthropic-messages': { kind: 'deepseek-output-effort', effortMap: DEEPSEEK_V4_FLASH_EFFORT_MAP },
  },
}

// V4.1 Flash 的日期版本保留原始模型 ID；仅复用 Flash 强度映射。
const DEEPSEEK_V41_FLASH_PROFILE: ReasoningProfile = {
  ...DEEPSEEK_V4_FLASH_PROFILE,
  encodings: {
    ...DEEPSEEK_V4_FLASH_PROFILE.encodings,
    'openai-completions': { kind: 'openai-reasoning-effort', effortMap: DEEPSEEK_V4_FLASH_EFFORT_MAP },
  },
}

// 1214 的部分渠道省略 Flash。仅识别该日期别名，保留用户的完整路由 ID。
// https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/
const DEEPSEEK_V41_1214_PROFILE: ReasoningProfile = {
  ...DEEPSEEK_V41_FLASH_PROFILE,
  encodings: {
    ...DEEPSEEK_V41_FLASH_PROFILE.encodings,
    'openai-responses': {
      kind: 'openai-reasoning-effort',
      effortMap: { ...DEEPSEEK_V4_FLASH_EFFORT_MAP, off: 'none' },
    },
  },
}

const DEEPSEEK_V4_PRO_PROFILE: ReasoningProfile = {
  id: 'deepseek-v4-pro',
  levels: DEEPSEEK_V4_LEVELS,
  defaultLevel: 'high',
  normalize: normalizeDeepSeekV4Level,
  encodings: {
    'anthropic-messages': { kind: 'deepseek-output-effort', effortMap: DEEPSEEK_V4_PRO_EFFORT_MAP },
  },
}

const K3_PROFILE: ReasoningProfile = {
  id: 'kimi-k3',
  levels: K3_LEVELS,
  defaultLevel: 'high',
  normalize: normalizeK3Level,
  encodings: {
    'anthropic-messages': { kind: 'adaptive-effort', effortMap: K3_EFFORT_MAP },
    'openai-completions': { kind: 'openai-reasoning-effort', effortMap: K3_EFFORT_MAP },
  },
}

/**
 * Kimi K3.1 Pro：思考常开，reasoning_effort 只有 low / high / max，官方默认 max。
 * 依据 platform.kimi.ai K3.1 Pro quickstart（2026-10 核验）；关闭思考的旧设置落到 low。
 */
const K31_PRO_LEVELS = ['low', 'high', 'max'] as const satisfies readonly AgentThinkingLevel[]
const K31_PRO_EFFORT_MAP: ReasoningEffortMap = { ...K3_EFFORT_MAP, off: null }
const K31_PRO_PROFILE: ReasoningProfile = {
  id: 'kimi-k3.1-pro',
  levels: K31_PRO_LEVELS,
  defaultLevel: 'max',
  normalize: (level) => level === 'off' ? 'low' : normalizeK3Level(level ?? 'max'),
  encodings: {
    'anthropic-messages': { kind: 'adaptive-effort', effortMap: K31_PRO_EFFORT_MAP },
    'openai-completions': { kind: 'openai-reasoning-effort', effortMap: K31_PRO_EFFORT_MAP },
  },
}

const GLM_53_PROFILE: ReasoningProfile = {
  id: 'glm-5.3',
  levels: GLM_53_LEVELS,
  defaultLevel: 'max',
  normalize: normalizeGlm53Level,
  encodings: {
    'anthropic-messages': { kind: 'adaptive-effort', effortMap: GLM_53_EFFORT_MAP },
    'openai-completions': { kind: 'zai-thinking-effort', effortMap: GLM_53_EFFORT_MAP },
  },
}

// Kimi K3.2 Flash 的 Chat Completions 使用五档 reasoning_effort，思考常开。
// https://platform.kimi.ai/docs/guide/kimi-k3-2-flash-quickstart
const K32_FLASH_PROFILE: ReasoningProfile = {
  id: 'kimi-k3.2-flash',
  levels: ['low', 'medium', 'high', 'xhigh', 'max'],
  defaultLevel: 'max',
  normalize: level => level === 'off' || level === 'minimal' ? 'low' : level ?? 'max',
  encodings: {
    'openai-completions': {
      kind: 'openai-reasoning-effort',
      effortMap: { off: null, minimal: 'low', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
    },
  },
}

const GLM_52_PROFILE: ReasoningProfile = {
  id: 'glm-5.2',
  levels: GLM_52_LEVELS,
  defaultLevel: 'high',
  normalize: normalizeGlm52Level,
  encodings: {
    'anthropic-messages': { kind: 'adaptive-effort', effortMap: GLM_52_ANTHROPIC_EFFORT_MAP },
    'openai-completions': { kind: 'zai-thinking-effort', effortMap: GLM_52_OPENAI_EFFORT_MAP },
  },
}

const OPENAI_STANDARD_PROFILE: ReasoningProfile = {
  id: 'openai-reasoning-standard',
  levels: OPENAI_STANDARD_LEVELS,
  defaultLevel: 'high',
  normalize: normalizeOpenAIStandardLevel,
  encodings: {
    'openai-completions': { kind: 'openai-reasoning-effort', effortMap: OPENAI_STANDARD_EFFORT_MAP },
    'openai-responses': { kind: 'openai-reasoning-effort', effortMap: OPENAI_STANDARD_EFFORT_MAP },
  },
}

const OPENAI_MAX_PROFILE: ReasoningProfile = {
  id: 'openai-reasoning-max',
  levels: OPENAI_MAX_LEVELS,
  defaultLevel: 'high',
  normalize: normalizeOpenAIMaxLevel,
  encodings: {
    'openai-completions': { kind: 'openai-reasoning-effort', effortMap: OPENAI_MAX_EFFORT_MAP },
    'openai-responses': { kind: 'openai-reasoning-effort', effortMap: OPENAI_MAX_EFFORT_MAP },
  },
}

const OPENAI_ASTRA_PROFILE: ReasoningProfile = {
  id: 'openai-reasoning-astra',
  levels: ['low', 'medium', 'high', 'xhigh', 'max'],
  defaultLevel: 'low',
  normalize: (level) => level === 'off' || level === 'minimal' ? 'low' : level ?? 'low',
  encodings: {
    'openai-completions': { kind: 'openai-reasoning-effort', effortMap: { off: null, minimal: null, xhigh: 'xhigh', max: 'max' } },
    'openai-responses': { kind: 'openai-reasoning-effort', effortMap: { off: null, minimal: null, xhigh: 'xhigh', max: 'max' } },
  },
}

/** 完整声明可用档位，避免 Pi 对缺失键采用通用默认档位。 */
function createEffortProfile(
  id: ReasoningProfile['id'],
  levels: readonly AgentThinkingLevel[],
  defaultLevel: AgentThinkingLevel,
  transports: readonly ReasoningTransport[],
  kind: ReasoningEncodingKind = 'openai-reasoning-effort',
): ReasoningProfile {
  const effortMap: ReasoningEffortMap = { off: null, minimal: null, low: null, medium: null, high: null, xhigh: null, max: null }
  for (const level of levels) effortMap[level] = level === 'off' ? 'none' : level
  return {
    id, levels, defaultLevel,
    normalize: (level) => {
      if (level === 'off' && !levels.includes('off')) return levels[0]!
      if (level === 'minimal') return levels.includes('low') ? 'low' : defaultLevel
      return normalizeReasoningCapabilityLevel({ source: 'profile', mode: 'adjustable', levels, defaultLevel }, level) ?? defaultLevel
    },
    encodings: Object.fromEntries(transports.map(transport => [transport, { kind, effortMap }])),
  }
}

const OPENAI_SOL_PROFILE = createEffortProfile(
  'openai-reasoning-sol', OPENAI_MAX_LEVELS, 'medium', ['openai-completions', 'openai-responses'],
)
// GPT-6 Sol 支持 none；6.1 Sol 移除了 none/minimal，不能按系列共用档位。
const OPENAI_61_SOL_PROFILE = createEffortProfile(
  'openai-reasoning-sol-6.1', ['low', 'medium', 'high', 'xhigh', 'max'], 'medium', ['openai-completions', 'openai-responses'],
)
const OPENAI_LUNA_PROFILE = createEffortProfile(
  'openai-reasoning-luna', OPENAI_MAX_LEVELS, 'medium', ['openai-completions', 'openai-responses'],
)
const CLAUDE_ADAPTIVE_PROFILE = createEffortProfile(
  'claude-adaptive', ['low', 'medium', 'high', 'xhigh', 'max'], 'high', ['anthropic-messages'], 'adaptive-effort',
)
const CLAUDE_OPUS_55_PROFILE: ReasoningProfile = {
  ...CLAUDE_ADAPTIVE_PROFILE,
  defaultLevel: 'medium',
  normalize: (level) => CLAUDE_ADAPTIVE_PROFILE.normalize(level ?? 'medium'),
}
const CLAUDE_LEGACY_PROFILE: ReasoningProfile = {
  ...createEffortProfile('claude-adaptive', ['off', 'high'], 'high', ['anthropic-messages'], 'anthropic-thinking-budget'),
  control: 'toggle',
}
const CLAUDE_46_PROFILE = createEffortProfile('claude-adaptive', ['off', 'low', 'medium', 'high', 'max'], 'high', ['anthropic-messages'], 'adaptive-effort')
const MINIMAX_TRANSPORTS = ['anthropic-messages', 'openai-completions'] as const
const MINIMAX_EFFORT_PROFILE = createEffortProfile(
  'minimax-effort', ['low', 'medium', 'high', 'xhigh', 'max'], 'max', MINIMAX_TRANSPORTS, 'minimax-thinking',
)
const MINIMAX_M3_PROFILE: ReasoningProfile = {
  ...createEffortProfile('minimax-m3', ['off', 'high'], 'high', MINIMAX_TRANSPORTS, 'minimax-thinking'),
  control: 'toggle',
}
// 渠道兼容策略：Gemini 保留三档；Anthropic 网关用 Pi 原生预算协议，
// OpenAI 网关用 effort，Google 用 thinkingLevel。不是新型号官方规格声明。
function resolveGeminiThinkingProfile(modelId: string): ReasoningProfile | undefined {
  const capability = getGeminiThinkingCapability(modelId)
  if (!capability) return undefined
  const profile = createEffortProfile('gemini-thinking', capability.thinkingLevels, capability.defaultThinkingLevel,
    ['openai-completions', 'openai-responses'])
  const effortMap = profile.encodings['openai-completions']!.effortMap
  return {
    ...profile,
    encodings: {
      ...profile.encodings,
      'anthropic-messages': { kind: 'anthropic-thinking-budget', effortMap },
      other: { kind: 'google-thinking-level', effortMap },
    },
  }
}
const GROK_TRANSPORTS = ['openai-completions', 'openai-responses'] as const
const GROK_47_PROFILE = createEffortProfile('grok-reasoning', ['low', 'medium', 'high', 'xhigh'], 'high', GROK_TRANSPORTS)
const GROK_45_PROFILE = createEffortProfile('grok-reasoning', ['low', 'medium', 'high'], 'high', GROK_TRANSPORTS)
const GROK_43_PROFILE = createEffortProfile('grok-reasoning', ['off', 'low', 'medium', 'high', 'xhigh'], 'low', GROK_TRANSPORTS)
const GROK_3_MINI_PROFILE = createEffortProfile('grok-reasoning', ['low', 'high'], 'low', GROK_TRANSPORTS)
const GROK_FIXED_PROFILE = createEffortProfile('grok-fixed', ['high'], 'high', GROK_TRANSPORTS)
const GROK_NON_REASONING_PROFILE = createEffortProfile('grok-non-reasoning', ['off'], 'off', GROK_TRANSPORTS)

export const REASONING_PROFILES: readonly ReasoningProfile[] = [
  MINIMAX_EFFORT_PROFILE,
  MINIMAX_M3_PROFILE,
  DEEPSEEK_V4_FLASH_PROFILE,
  DEEPSEEK_FLASH_PROFILE,
  DEEPSEEK_V4_PRO_PROFILE,
  K3_PROFILE,
  K31_PRO_PROFILE,
  K32_FLASH_PROFILE,
  GLM_52_PROFILE,
  GLM_53_PROFILE,
  OPENAI_STANDARD_PROFILE,
  OPENAI_MAX_PROFILE,
  OPENAI_ASTRA_PROFILE,
  OPENAI_SOL_PROFILE,
  OPENAI_61_SOL_PROFILE,
  OPENAI_LUNA_PROFILE,
  CLAUDE_ADAPTIVE_PROFILE,
  GROK_47_PROFILE,
  GROK_FIXED_PROFILE,
  GROK_NON_REASONING_PROFILE,
]

function resolveNewFamilyProfile(modelId: string): ReasoningProfile | undefined {
  const minimax = matchMiniMaxLanguageModel(modelId)
  if (minimax?.major === 3 && minimax.minor === 0) return MINIMAX_M3_PROFILE
  if (minimax && minimax.major >= 3) return MINIMAX_EFFORT_PROFILE
  const geminiProfile = resolveGeminiThinkingProfile(modelId)
  if (geminiProfile) return geminiProfile
  const fable = /^(?:claude[- .])?fable[- .](\d+)(?:[- .]\d+)?(?:[- .:@]|$)/.exec(modelId)
  if (fable && Number(fable[1]) >= 5) return CLAUDE_ADAPTIVE_PROFILE
  if (/^gpt-6\.1-sol(?:-|$)/.test(modelId)) return OPENAI_61_SOL_PROFILE
  if (/^gpt-6(?:\.0)?-sol(?:-|$)/.test(modelId)) return OPENAI_SOL_PROFILE
  if (/^gpt-6-luna(?:-|$)/.test(modelId)) return OPENAI_LUNA_PROFILE
  if (/^gpt-6-astra(?:-|$)/.test(modelId)) return OPENAI_ASTRA_PROFILE
  // 同一命名系列的后续版本继承最近能力；旧 Sol 的 off 是明确的版本例外。
  const gptFamily = /^gpt-(\d+)(?:\.(\d+))?-(sol|astra|luna)(?:-|$)/.exec(modelId)
  if (gptFamily && Number(gptFamily[1]) >= 6) {
    return gptFamily[3] === 'sol' ? OPENAI_61_SOL_PROFILE : gptFamily[3] === 'astra' ? OPENAI_ASTRA_PROFILE : OPENAI_LUNA_PROFILE
  }
  if (/claude[- .](?:(?:fable|mythos)[- .]5(?:[- .]1)?|opus[- .]5[- .]5|sonnet[- .]5[- .]5)(?:[- .:@]|$)/.test(modelId)) {
    return /opus[- .]5[- .]5/.test(modelId) ? CLAUDE_OPUS_55_PROFILE : CLAUDE_ADAPTIVE_PROFILE
  }
  const claude = /^claude-(opus|sonnet)-(\d+)(?:[-.](\d{1,2})(?=-|$))?(?:-|$)/.exec(modelId)
  if (claude) {
    const major = Number(claude[2]), minor = Number(claude[3] ?? 0)
    if (claude[1] === 'opus' && (major > 5 || major === 5 && minor >= 5)) return CLAUDE_OPUS_55_PROFILE
    if (major >= 5 || major === 4 && minor >= 7) return CLAUDE_ADAPTIVE_PROFILE
    if (major === 4 && minor === 6) return CLAUDE_46_PROFILE
    if (major === 4 || major === 3 && minor === 7) return CLAUDE_LEGACY_PROFILE
  }
  if (!/^grok(?:-|$)/.test(modelId)) return undefined
  if (/non-reasoning|^grok-(?:2|3)(?!-mini)(?:-|$)|image|video/.test(modelId)) return GROK_NON_REASONING_PROFILE
  if (/^grok-4\.(?:6|7)(?:-|$)/.test(modelId)) return GROK_47_PROFILE
  if (/^grok-4\.5(?:-|$)/.test(modelId)) return GROK_45_PROFILE
  if (/^grok-4\.3(?:-|$)/.test(modelId)) return GROK_43_PROFILE
  if (/^grok-3-mini(?:-|$)/.test(modelId)) return GROK_3_MINI_PROFILE
  // 多代理版的 effort 控制代理数量，同样接受四档参数；须先于普通 4.20 固定档匹配。
  if (/^grok-4\.20-multi-agent(?:-|$)/.test(modelId)) return GROK_47_PROFILE
  if (/^grok-(?:4(?:-|$|\.20(?:-|$))|code)/.test(modelId)) return GROK_FIXED_PROFILE
  const grok = /^grok-(\d+)(?:\.(\d+))?(?:-|$)/.exec(modelId)
  if (grok && (Number(grok[1]) > 4 || Number(grok[1]) === 4 && Number(grok[2]) >= 6)) return GROK_47_PROFILE
  return undefined
}

/** 仅按模型 ID 匹配，再以实际 transport 确认该模型是否有已验证的协议 encoding。 */
function resolveFamilyProfile(input: ResolveReasoningProfileInput): ReasoningProfile | undefined {
  const modelId = input.modelId
  if (!modelId) return undefined

  // 仅对有该编码的兼容协议识别小浣熊的连字符别名，保留其他协议的既有系列规则。
  if (input.transport === 'openai-completions'
    && /^(?:sn-)?(?:kimi-)?k3[.-]2-flash(?:-(?:\d{4}-\d{2}-\d{2}|\d{4,8}|preview|latest))*$/.test(modelId)) return K32_FLASH_PROFILE

  // raccoon 的 sn-deepseek-v4-1-flash-1214 用连字符分隔版本号，仅在匹配能力时兼容。
  const familyProfile = /^(?:sn-)?deepseek-v4[.-]1(?:-flash)?-1214$/.test(modelId)
    ? DEEPSEEK_V41_1214_PROFILE
    : resolveNewFamilyProfile(modelId)
  if (familyProfile) return familyProfile.encodings[input.transport] ? familyProfile : undefined

  const isOpenAITransport = input.transport === 'openai-completions' || input.transport === 'openai-responses'
  const isOpenAIReasoningModel = !modelId.endsWith('-chat-latest')
    && (/^gpt-5(?:\.\d+)?(?:-(?:codex|terra|sol|mini|nano|pro|preview|latest|\d{4,8}))*$/.test(modelId) || /^(o1|o3|o4)(?:-|$)/.test(modelId))
  const deepseekFlash = /^deepseek-v(\d+)(?:\.(\d+))?-flash(?:-|$)/.exec(modelId)
  const deepseekPro = /^deepseek-v(\d+)(?:\.\d+)?-pro(?:-|$)/.exec(modelId)
  const kimi = /^(?:kimi-)?k(\d+)(?:\.(\d+))?(?:-pro)?(?:-|$)/.exec(modelId)
  const glm = /^glm-(\d+)(?:\.(\d+))?(?:-|$)/.exec(modelId)
  const profile = deepseekFlash && (Number(deepseekFlash[1]) > 4 || Number(deepseekFlash[1]) === 4 && Number(deepseekFlash[2]) >= 1)
    ? DEEPSEEK_V41_FLASH_PROFILE
    : /^deepseek-flash(?:-|$)/.test(modelId)
    ? DEEPSEEK_FLASH_PROFILE
    : /^deepseek-v4(?:\.0)?-flash(?:-|$)/.test(modelId)
      ? DEEPSEEK_V4_FLASH_PROFILE
      : deepseekPro && Number(deepseekPro[1]) >= 4
        ? DEEPSEEK_V4_PRO_PROFILE
      : kimi && (Number(kimi[1]) > 3 || Number(kimi[1]) === 3 && Number(kimi[2]) >= 1)
        ? K31_PRO_PROFILE
      : /^(?:k3(?:-256k)?|kimi-k3)$/.test(modelId)
        ? K3_PROFILE
        : glm && (Number(glm[1]) > 5 || Number(glm[1]) === 5 && Number(glm[2]) >= 3)
          ? GLM_53_PROFILE
          : /^glm-5\.2(?:-|$)/.test(modelId)
            ? GLM_52_PROFILE
            : isOpenAITransport && isOpenAIReasoningModel
              ? Number(/^gpt-5\.(\d+)/.exec(modelId)?.[1] ?? 0) >= 6 ? OPENAI_MAX_PROFILE : OPENAI_STANDARD_PROFILE
              : undefined

  return profile?.encodings[input.transport] ? profile : undefined
}

export function resolveReasoningProfile(input: ResolveReasoningProfileInput): ReasoningProfile | undefined {
  const modelId = normalizeModelFamilyId(input.modelId)
  if (!modelId || isNonTextModelSku(modelId)) return undefined
  const { familyId, fixedLevel } = splitReasoningRoute(modelId)
  const profile = resolveFamilyProfile({ ...input, modelId: familyId })
  if (!profile || !fixedLevel) return profile
  return { ...profile, fixedLevel, levels: [fixedLevel], defaultLevel: fixedLevel, normalize: () => fixedLevel }
}

const PI_EXTENDED_THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly AgentThinkingLevel[]

function getPiCatalogThinkingLevels(catalog: PiCatalogReasoningMetadata): AgentThinkingLevel[] {
  if (!catalog.reasoning) return []

  return PI_EXTENDED_THINKING_LEVELS.filter(level => typeof catalog.thinkingLevelMap?.[level] === 'string')
}

/**
 * 解析最终会话 capability。显式 profile 优先于 Pi catalog，保留经过验证的模型专属编码。
 */
export function resolveReasoningCapability(input: ResolveReasoningCapabilityInput): ReasoningCapability {
  const declaration = parseModelReasoningDeclaration(input.declaration)
  if (declaration) {
    const levels = declaration.levels ?? (declaration.mode === 'toggle' ? ['off', 'high'] : [])
    const encoding = input.transport && input.profile?.encodings[input.transport]
    // 声明强度并不等于声明了预算的编码方式；未知协议不能再借 UI 造出请求参数。
    if ((declaration.mode === 'adjustable' || declaration.mode === 'toggle')
      && (!input.profile && !input.catalog
        || encoding?.kind === 'anthropic-thinking-budget' && levels.some(level => !['off', 'minimal', 'low', 'medium', 'high'].includes(level)))) {
      return { source: 'channel', mode: 'automatic', levels: [], defaultLevel: 'off' }
    }
    return { source: 'channel', mode: declaration.mode, levels, defaultLevel: declaration.defaultLevel ?? levels.at(-1) ?? 'off' }
  }
  if (input.catalog?.reasoning === false) return { source: 'pi-catalog', mode: 'unsupported', levels: [], defaultLevel: 'off' }
  if (input.profile?.fixedLevel) return { source: 'model-id', mode: 'fixed', levels: [input.profile.fixedLevel], defaultLevel: input.profile.fixedLevel }
  // 专属协议 profile 也记录已知版本例外；Pi 的稀疏 map 是编码覆盖，不是完整产品档位表。
  if (input.profile) {
    return {
      source: 'profile',
      mode: input.profile.control ?? (input.profile.levels.every(level => level === 'off') ? 'unsupported' : input.profile.levels.length === 1 ? 'automatic' : 'adjustable'),
      levels: input.profile.levels,
      defaultLevel: input.profile.defaultLevel,
    }
  }

  if (!input.catalog) return { source: 'unknown', mode: 'unknown', levels: [], defaultLevel: 'off' }
  const levels = getPiCatalogThinkingLevels(input.catalog)
  if (levels.length === 0) return { source: 'pi-catalog', mode: input.catalog.reasoning ? 'automatic' : 'unknown', levels: [], defaultLevel: 'off' }
  const mode = levels.every(level => level === 'off') ? 'unsupported' : levels.length === 1 ? 'automatic' : 'adjustable'
  const defaultLevel = normalizeReasoningCapabilityLevel(
    { source: 'pi-catalog', mode, levels, defaultLevel: 'high' },
    'high',
  ) ?? levels[0]!
  return {
    source: 'pi-catalog',
    mode,
    levels,
    defaultLevel,
  }
}

/**
 * 与 Pi `clampThinkingLevel` 保持一致：请求档位不可用时优先向更高档位靠拢，再向低档位回退。
 */
export function normalizeReasoningCapabilityLevel(
  capability: ReasoningCapability | undefined,
  level: AgentThinkingLevel | undefined,
): AgentThinkingLevel | undefined {
  if (!capability) return level
  if (capability.mode === 'unsupported' || capability.mode === 'unknown' || capability.mode === 'automatic') return 'off'
  if (capability.mode === 'fixed') return capability.defaultLevel
  const requested = level ?? capability.defaultLevel
  if (capability.levels.includes(requested)) return requested

  if (requested === 'off') return capability.levels[0] ?? capability.defaultLevel

  const requestedIndex = PI_EXTENDED_THINKING_LEVELS.indexOf(requested)
  if (requestedIndex === -1) return capability.levels[0]
  for (let index = requestedIndex; index < PI_EXTENDED_THINKING_LEVELS.length; index += 1) {
    const candidate = PI_EXTENDED_THINKING_LEVELS[index]
    if (candidate && capability.levels.includes(candidate)) return candidate
  }
  for (let index = requestedIndex - 1; index >= 0; index -= 1) {
    const candidate = PI_EXTENDED_THINKING_LEVELS[index]
    if (candidate && capability.levels.includes(candidate)) return candidate
  }
  return capability.levels[0]
}

/** 不信任远端的任意字段：只接受已知模式、合法档位，并规范化顺序。 */
export function parseModelReasoningDeclaration(value: unknown): ModelReasoningDeclaration | undefined {
  if (value === false) return { mode: 'unsupported' }
  if (value === true) return { mode: 'automatic' }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  if (!['adjustable', 'toggle', 'fixed', 'automatic', 'unsupported'].includes(String(raw.mode))) return undefined
  const mode = raw.mode as ModelReasoningDeclaration['mode']
  if (mode === 'automatic' || mode === 'unsupported' || mode === 'toggle') return { mode }
  const levels = PI_EXTENDED_THINKING_LEVELS.filter(level => Array.isArray(raw.levels) && raw.levels.includes(level))
  if (mode === 'fixed' && levels.length !== 1 || mode === 'adjustable' && levels.length < 2) return undefined
  const defaultLevel = levels.includes(raw.defaultLevel as AgentThinkingLevel) ? raw.defaultLevel as AgentThinkingLevel : levels.at(-1)!
  return { mode, levels, defaultLevel }
}

export function normalizeReasoningLevel(
  profile: ReasoningProfile | undefined,
  level: AgentThinkingLevel | undefined,
): AgentThinkingLevel | undefined {
  return profile ? profile.normalize(level) : level
}
