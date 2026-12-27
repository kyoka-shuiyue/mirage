import type { ProviderType } from './channel'
import type { AgentRuntimeFeedbackEvent } from './agent-feedback'

/**
 * Agent 相关类型定义
 *
 * 包含 Agent SDK 集成所需的事件类型、会话管理、消息持久化和 IPC 通道常量。
 */

// ===== Agent 工作区 =====

/** 本地项目根目录的即时可用状态；仅在读取工作区列表时计算，不写入索引。 */
export type LocalProjectRootStatus = 'available' | 'missing' | 'not_directory' | 'unavailable'

/** Agent 工作区 */
/** 指向某个渠道里某个模型的引用（跨渠道选择模型时使用） */
export interface AgentModelRef {
  channelId: string
  modelId: string
}

export interface AgentWorkspace {
  /** 工作区唯一标识 */
  id: string
  /** 显示名称 */
  name: string
  /** URL-safe 目录名（创建后不可变） */
  slug: string
  /**
   * 用户选择的本地项目根目录。未设置时，项目文件使用 Mirage 托管的
   * workspace-files/ 目录；设置后，项目文件直接指向该原始目录。
   */
  projectRootPath?: string
  /** 本地项目根目录的运行时状态；Mirage 托管项目不设置此字段。 */
  projectRootStatus?: LocalProjectRootStatus
  /** 禁用全部外部配置（外部 Skills、AGENTS.md、记忆、用户 MCP），用于测试模型本身能力；Mirage 内置能力照常可用。 */
  externalConfigDisabled?: boolean
  /** 创建时间戳 */
  createdAt: number
  /** 更新时间戳 */
  updatedAt: number
}

/** 新建项目的输入。 */
export interface CreateAgentWorkspaceInput {
  /** 项目显示名称 */
  name: string
  /** 可选的用户本地项目根目录 */
  projectRootPath?: string
}

/** 创建项目后自动生成的首个 Agent 会话。 */
export interface CreateAgentProjectResult {
  workspace: AgentWorkspace
  session: AgentSessionMeta
}

// ===== SDK 新增类型声明（0.2.52 ~ 0.2.63） =====

/**
 * 思考模式配置
 *
 * 控制 Claude 的推理/思考行为：
 * - adaptive: Claude 自行决定何时以及思考多少（Opus 4.6+ 默认）
 * - enabled: 固定思考 Token 预算（旧模型）
 * - disabled: 不使用扩展思考
 */
export type ThinkingConfig =
  | { type: 'adaptive' }
  | { type: 'enabled'; budgetTokens: number }
  | { type: 'disabled' }

/**
 * 推理深度等级
 *
 * 与 adaptive thinking 配合使用，引导思考深度：
 * - low: 最少思考，最快响应
 * - medium: 适度思考
 * - high: 深度推理（默认）
 * - max: 最大深度（仅 Opus 4.6）
 */
export type AgentEffort = 'low' | 'medium' | 'high' | 'max'

/** Agent 思考等级（用于 Pi runtime；Claude runtime 继续使用 ThinkingConfig/AgentEffort） */
export type AgentThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** 协作策略只属于 Agent 会话，不作为供应商的推理档位发送。 */
export interface AgentThinkingSelection {
  mode: 'standard' | 'ultra' | 'persistent'
  /** 未传时保留用户上次选择的普通档位。 */
  level?: AgentThinkingLevel
}

/** 旧版本保存的子会话可能只剩一项委派标记。 */
export function isDelegatedSession(session?: Pick<AgentSessionMeta, 'parentSessionId' | 'sourceDelegationId' | 'delegationDepth'>): boolean {
  return Boolean(session?.parentSessionId || session?.sourceDelegationId || (session?.delegationDepth ?? 0) > 0)
}

// Model-specific reasoning profiles and level normalization live in reasoning-profile.ts.

/** ChatGPT Codex Fast 模型按官方速度表逐项列出，不从系列名推断，也不请求 Ultrafast。 */
export const CODEX_FAST_MODE_MODEL_IDS = [
  'gpt-5.4',
  'gpt-5.5',
  'gpt-5.6-sol',
  'gpt-5.6-terra',
  'gpt-5.6-luna',
  'gpt-6-astra',
  'gpt-6-sol',
  'gpt-6-luna',
  'gpt-6.1-sol',
  'gpt-6.1-terra',
  'gpt-6.2-astra',
  'gpt-6.2-sol',
  'gpt-6.3-astra',
] as const

/** 模型 ID 是否可通过 ChatGPT Codex OAuth 使用 Fast Mode。 */
export function isCodexFastModeSupportedModel(modelId: string | undefined): boolean {
  return modelId !== undefined && (CODEX_FAST_MODE_MODEL_IDS as readonly string[]).includes(modelId.toLowerCase())
}

/**
 * 自定义子代理定义
 *
 * 通过 SDK 的 agents 选项注册可被 Agent 工具调用的自定义子代理。
 */
export interface AgentDefinition {
  /** 自然语言描述，说明何时使用该代理 */
  description: string
  /** 允许使用的工具名称列表，省略则继承父级所有工具 */
  tools?: string[]
  /** 明确禁止使用的工具名称列表 */
  disallowedTools?: string[]
  /** 自定义系统提示词 */
  prompt?: string
  /** 使用的模型（覆盖父级） */
  model?: string
  /** 最大轮次（覆盖父级） */
  maxTurns?: number
}

/**
 * SDK 会话信息（listSessions 返回）
 *
 * SDK 0.2.53 新增，用于发现和列出历史会话。
 */
export interface SDKSessionInfo {
  /** 会话 ID */
  sessionId: string
  /** 项目路径 */
  projectPath?: string
  /** 会话标题（从 transcript 提取） */
  title?: string
  /** 创建时间 ISO 字符串 */
  createdAt?: string
  /** 最后更新时间 ISO 字符串 */
  lastUpdatedAt?: string
  /** 消息计数概要 */
  messageCount?: number
}

/**
 * SDK 会话消息（getSessionMessages 返回）
 *
 * SDK 0.2.59 新增，用于读取会话的完整对话历史。
 */
export interface SDKSessionMessage {
  /** 消息类型（SDK 原始类型标识） */
  type: string
  /** 消息角色 */
  role?: 'user' | 'assistant'
  /** 消息内容 */
  content?: unknown
  /** 时间戳 */
  timestamp?: string
}

/**
 * JSON Schema 输出格式
 *
 * 用于指定结构化输出，Agent 将返回符合 Schema 的 JSON 数据。
 */
export interface JsonSchemaOutputFormat {
  type: 'json_schema'
  /** JSON Schema 定义 */
  schema: Record<string, unknown>
  /** Schema 名称（可选） */
  name?: string
  /** Schema 描述（可选） */
  description?: string
}

// ===== SDK 消息类型（直接透传，不再翻译） =====

/** 主窗口内可见的会话集合。兼容旧版只上报单个会话或空值的入口。 */
export type VisibleAgentStreamSessions = string[] | string | null

/** SDK 文本内容块 */
export interface SDKTextBlock {
  type: 'text'
  text: string
}

/** SDK 工具调用内容块 */
export interface SDKToolUseBlock {
  type: 'tool_use'
  id: string
  name: string
  input: Record<string, unknown>
}

/** SDK 思考内容块 */
export interface SDKThinkingBlock {
  type: 'thinking'
  thinking: string
}

/** SDK 内容块联合类型 */
export type SDKContentBlock =
  | SDKTextBlock
  | SDKToolUseBlock
  | SDKThinkingBlock
  | { type: string; [key: string]: unknown }

/** SDK tool_result 内容块（在 user 消息中） */
export interface SDKToolResultBlock {
  type: 'tool_result'
  tool_use_id: string
  content?: unknown
  is_error?: boolean
}

/** SDK user 消息内容块联合类型 */
export type SDKUserContentBlock =
  | SDKToolResultBlock
  | SDKTextBlock
  | { type: string; [key: string]: unknown }

/** SDK assistant 消息 */
export interface SDKAssistantMessage {
  type: 'assistant'
  /** 首个输出增量到流结束的实测时长；旧消息可能没有。 */
  _generationDurationMs?: number
  message: {
    content: SDKContentBlock[]
    usage?: {
      input_tokens: number
      output_tokens?: number
      cache_read_input_tokens?: number
      cache_creation_input_tokens?: number
    }
    model?: string
    stop_reason?: string
  }
  parent_tool_use_id: string | null
  session_id?: string
  /** SDK 消息唯一标识，用于 forkSession / resumeSessionAt */
  uuid?: string
  error?: { message: string; errorType?: string }
  isReplay?: boolean
  /** 渠道配置的模型 ID，持久化/流式期间注入，用于正确匹配模型显示名 */
  _channelModelId?: string
  /** 渠道 provider，用于按 Agent SDK 实际运行窗口计算压缩阈值 */
  _channelProvider?: ProviderType
}

/** SDK user 消息 */
export interface SDKUserMessage {
  type: 'user'
  message?: {
    content?: SDKUserContentBlock[]
  }
  parent_tool_use_id: string | null
  session_id?: string
  /** SDK 消息唯一标识 */
  uuid?: string
  tool_use_result?: unknown
  isReplay?: boolean
  /** SDK 合成的消息（如 Skill 展开 prompt），非人类用户输入 */
  isSynthetic?: boolean
  /** Skills successfully loaded for this specific user input. */
  skill_activations?: SkillActivation[]
}

/** Skill successfully loaded during an Agent turn. */
export type SkillActivationSource = 'explicit' | 'read'

/** 一次会话里按模型拆分的 token 用量 */
export interface SessionTokenUsageByModel {
  modelId: string
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  runs: number
  contextWindow?: number
  /** 四类 Token 之和 */
  used?: number
}

export interface SessionTokenUsageCounts {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/** 右上角用量面板读取的会话视图 */
export interface SessionTokenUsageView {
  /** 主会话包含其协作子会话，各子会话单独打开时显示自身用量。 */
  total: SessionTokenUsageCounts
  ownTotal: SessionTokenUsageCounts
  children: Array<{ sessionId: string; title: string; total: number }>
  /** 本会话有记录归属到同一组的其他会话，不能直接使用渲染层未去重的累计值。 */
  ownHasSharedHistory: boolean
  byModel: SessionTokenUsageByModel[]
  runs: number
  contextWindow?: number
  updatedAt?: number
  /** 是否已有可读取的会话用量记录。 */
  hasData: boolean
}

/** 设置页「Token 用量」中单个会话的汇总行 */
export interface TokenUsageOverviewSession {
  sessionId: string
  title: string
  /** 四类 token 之和 */
  total: number
  runs: number
  updatedAt: number
  /** 该会话用量最多的模型 */
  topModelId?: string
}

/** 设置页「Token 用量」读取的全局汇总视图 */
export interface TokenUsageOverview {
  total: { input: number; output: number; cacheRead: number; cacheWrite: number }
  /** 跨会话合并后的按模型排名，按四类之和降序 */
  byModel: SessionTokenUsageByModel[]
  /** 用量最高的会话，按总量降序（已截断） */
  sessions: TokenUsageOverviewSession[]
  /** 有用量记录的会话总数 */
  sessionCount: number
  runs: number
}

/** 目标模式下会话目标的阶段 */
export type SessionGoalStatus = 'active' | 'complete' | 'blocked'

/** 会话级目标状态（目标模式专用，持久化在 AgentSessionMeta.goal） */
export interface SessionGoal {
  /** 目标原文 */
  objective: string
  status: SessionGoalStatus
  /** 已计入的目标轮数 */
  roundsStarted: number
  /** 轮次上限；到达后自动转 blocked */
  maxRounds: number
  /** status 为 blocked 时必填的原因 */
  blockerReason?: string
  createdAt: number
  updatedAt: number
}

/** Skill 调用排行榜的一条记录 */
export interface SkillUsageEntry {
  /** 从 1 开始的名次 */
  rank: number
  /** Skill 目录 slug */
  slug: string
  /** 累计调用次数 */
  count: number
  /** 占全部已统计调用的比例，0–100 */
  sharePercent: number
}

export interface SkillActivation {
  /** Skill directory slug, stable across display-name changes. */
  slug: string
  /** Frontmatter name when available; otherwise the slug. */
  name: string
  /** `SKILL.md` path used to load the Skill; retained as a compatibility fallback. */
  filePath?: string
  /** Stable Mirage workspace locator for a managed Skill. */
  workspaceSlug?: string
  /** Path relative to the managed workspace Skills directory, such as `my-skill/SKILL.md`. */
  workspaceSkillPath?: string
  /** Ways this turn loaded the Skill. */
  sources: SkillActivationSource[]
}

/** 独立复核请求的实际回执，不计入当前主模型的上下文窗口。 */
export interface TabReviewerUsage {
  id: string
  timestamp: number
  modelId: string
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/** 已真正开始的自动接续，仅保留复核类别。 */
export type TabContinuationReason = 'json' | 'file' | 'code' | 'conflict' | 'testing' | 'page' | 'image' | 'integration'
  | 'inspect' | 'refine' | 'explore' | 'compare'

/** 主入口实际回读或截图的匹配结果。仅记录类别，不持久化复核样本。 */
export type TabReviewEntry = 'original' | 'candidate' | 'recalculated' | 'unverified'

/** 本轮自动复核结束的本地依据。只记录可复核的计数和类别，不留样本、文件名或模型原话。 */
export interface TabReviewReport {
  stop: 'entry' | 'limit' | 'noProgress' | 'pending' | 'scope' | 'waiting' | 'reviewed'
    | 'unverified' | 'changed' | 'interrupted' | 'capacity' | 'notComparable' | 'issues'
  /** 仅模型明确选定时记录，指总复核上限，可能还含非 Tab 的任务验收。 */
  limit?: number
  /** 只跟踪最初登记的同一组交付文件，逐轮记录仍待回读的份数。 */
  remainingFiles?: number[]
  preference?: 'original' | 'candidate'
  comparison?: TabReviewComparison
}

export interface TabReviewComparison {
  /** 多表核对只记份数，不持久化文件名或来源内容。 */
  tableCount?: number
  entryReads?: number
  metric: 'net' | 'columns' | 'repetition' | 'titleRange' | 'views' | 'characters' | 'lines'
  before: number
  after?: number
  /** 表格按全部记录计数，净额另记可逐条复算的记录数。 */
  records?: number
  nextRecords?: number
  checked?: number
  nextChecked?: number
  /** 从原入口重新读到的实测差错数。审阅偏好或候选稿数值不能代填。 */
  atEntry?: number
  /** 行数、来源字段或核对覆盖有变，不从数字减少推导改善。 */
  differentScope?: true
}

/** SDK result 消息（查询结束时返回） */
export interface SDKResultMessage {
  /** 兼容旧会话。新回执在收到时单独写入 tab_review_usage。 */
  _tabReviewUsage?: TabReviewerUsage[]
  _tabContinuations?: TabContinuationReason[]
  _tabReviewEntry?: TabReviewEntry
  _tabReviewReport?: TabReviewReport
  type: 'result'
  subtype: 'success' | 'error' | 'error_max_turns' | 'error_max_budget_usd' | 'error_during_execution' | (string & {})
  usage: {
    input_tokens: number
    output_tokens: number
    cache_read_input_tokens?: number
    cache_creation_input_tokens?: number
  }
  total_cost_usd?: number
  modelUsage?: Record<string, { contextWindow?: number }>
  errors?: string[]
  terminal_reason?: string
  /** Pi 手动压缩用于收束流的内部 result，不代表真实模型 usage */
  isSyntheticCompactionResult?: boolean
  background_tasks?: SDKBackgroundTaskSummary[]
  session_crons?: SDKSessionCronSummary[]
  session_id?: string
  /** Skills successfully loaded during this result's turn. */
  skill_activations?: SkillActivation[]
  /** 渠道配置的模型 ID，用于缺失 modelUsage.contextWindow 时按 Agent SDK 运行窗口兜底 */
  _channelModelId?: string
  /** 渠道 provider，用于按 Agent SDK 实际运行窗口计算压缩阈值 */
  _channelProvider?: ProviderType
}

/** SDK system 消息（init / compact_boundary / permission_denied / task_started / task_progress / task_notification） */
export interface SDKSystemMessage {
  type: 'system'
  subtype?: string
  /** tab_review_usage 仅存于本机 JSONL，读取会话正文和回填上下文时排除。 */
  _tabReviewUsage?: TabReviewerUsage[]
  session_id?: string
  /** init: 确认的模型 */
  model?: string
  /** task 相关字段 */
  task_id?: string
  description?: string
  task_type?: string
  tool_use_id?: string
  status?: string
  /** SDK status: 上下文压缩结果 */
  compact_result?: 'success' | 'failed' | 'noop'
  /** SDK status: 上下文压缩失败原因 */
  compact_error?: string
  /** Pi 手动压缩后的上下文 token 预估值 */
  compactionEstimatedTokensAfter?: number
  /** 本次压缩是否紧随一个无需续跑的成功主 Agent turn。 */
  afterCompletedTurn?: boolean
  summary?: string
  output_file?: string
  last_tool_name?: string
  /** permission_denied 相关字段 */
  tool_name?: string
  message?: string
  decision_reason_type?: string
  decision_reason?: string
  usage?: { total_tokens?: number; tool_uses?: number; duration_ms?: number }
  [key: string]: unknown
}

/** SDK thinking token 估算消息（Claude Agent SDK 0.3.156+） */
export interface SDKThinkingTokensMessage {
  type: 'system'
  subtype: 'thinking_tokens'
  estimated_tokens: number
  estimated_tokens_delta: number
  uuid?: string
  session_id?: string
}

/** SDK 后台任务摘要（result / hook 中可能出现） */
export interface SDKBackgroundTaskSummary {
  id: string
  type: string
  status: string
  description: string
  command?: string
  agent_type?: string
  server?: string
  tool?: string
  name?: string
}

/** SDK 会话级定时任务摘要（result / hook 中可能出现） */
export interface SDKSessionCronSummary {
  id: string
  schedule: string
  recurring: boolean
  prompt: string
}

/** SDK tool_progress 消息（工具执行心跳） */
export interface SDKToolProgressMessage {
  type: 'tool_progress'
  tool_use_id: string
  tool_name: string
  parent_tool_use_id: string | null
  elapsed_time_seconds?: number
  /** 所属 SDK 子任务 / SubAgent 任务 ID */
  task_id?: string
  session_id?: string
}

/** 只给正在编辑的输入框。文件仅保留经过筛选的末级名称，不进模型摘要和聊天历史。 */
export interface TabSuggestionEvidence {
  source: 'local' | 'summary' | 'excerpt' | 'frames'
  kind: 'conversation' | 'file' | 'read' | 'test' | 'view' | 'duplicate' | 'columns' | 'net' | 'json' | 'conflict' | 'checklist'
  /** 同类问题涉及多份文件时，最多列三份可安全区分的本地依据。 */
  batch?: { total: number; items: { file: string; line?: number }[] }
  file?: string
  line?: number
  relatedLine?: number
  /** 实际完整回读或复算的记录数、实际观察到的不同画面数。 */
  count?: number
  /** 同一批记录中，列数或净额不符的条数。 */
  mismatches?: number
}

/** SDK prompt_suggestion 消息 */
export interface SDKPromptSuggestionMessage {
  type: 'prompt_suggestion'
  runStartedAt?: number
  runGeneration?: number
  suggestion?: string
  evidence?: TabSuggestionEvidence
  session_id?: string
}

/** SDK tool_use_summary 消息 */
export interface SDKToolUseSummaryMessage {
  type: 'tool_use_summary'
  summary?: string
  preceding_tool_use_ids?: string[]
  session_id?: string
}

/** SDK 消息联合类型（v1 query + includePartialMessages: false 返回的完整 JSON 对象） */
export type SDKMessage =
  | SDKAssistantMessage
  | SDKUserMessage
  | SDKResultMessage
  | SDKThinkingTokensMessage
  | SDKSystemMessage
  | SDKToolProgressMessage
  | SDKPromptSuggestionMessage
  | SDKToolUseSummaryMessage
  | { type: string; session_id?: string; parent_tool_use_id?: string | null; [key: string]: unknown }

// ===== Agent 事件类型 =====

/** 错误代码 */
export type ErrorCode =
  | 'invalid_api_key'
  | 'invalid_credentials'
  | 'response_too_large'
  | 'expired_oauth_token'
  | 'token_expired'
  | 'rate_limited'
  | 'service_error'
  | 'service_unavailable'
  | 'network_error'
  | 'mcp_auth_required'
  | 'mcp_unreachable'
  | 'billing_error'
  | 'model_no_tool_support'
  | 'invalid_model'
  | 'data_policy_error'
  | 'invalid_request'
  | 'image_too_large'
  | 'prompt_too_long'
  | 'thinking_signature_invalid'
  | 'provider_error'
  // 环境 / 配置类错误（本地可修复）
  | 'windows_shell_missing'
  | 'channel_not_found'
  | 'channel_disabled'
  | 'agent_provider_not_supported'
  | 'agent_model_unavailable'
  | 'api_key_decrypt_failed'
  | 'agent_runtime_not_found'
  | 'workspace_not_found'
  | 'local_project_root_unavailable'
  | 'session_busy'
  | 'unknown_error'

/** 恢复操作 */
export interface RecoveryAction {
  /** 操作键（用于快捷键） */
  key: string
  /** 操作标签 */
  label: string
  /** 操作类型 */
  action:
    | 'settings'
    | 'retry'
    | 'cancel'
    | 'compact'
    | 'open_environment_check'
    | 'open_channel_settings'
    | 'select_model'
    | 'open_external'
    | (string & {})
  /** 操作附带的载荷，例如 open_external 的 URL */
  payload?: string
}

/** 类型化错误 */
export interface TypedError {
  /** 错误代码，用于程序化处理 */
  code: ErrorCode
  /** 用户友好的标题 */
  title: string
  /** 详细的错误消息 */
  message: string
  /** 建议的恢复操作 */
  actions: RecoveryAction[]
  /** 是否可以自动重试 */
  canRetry: boolean
  /** 重试延迟（毫秒） */
  retryDelayMs?: number
  /** 诊断详情（用于调试） */
  details?: string[]
  /** 原始错误消息（用于调试） */
  originalError?: string
}

/** Agent 事件 Usage 信息 */
export interface AgentEventUsage {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheCreationTokens?: number
  costUsd?: number
  contextWindow?: number
}

/** SDK 子任务 / SubAgent 用量统计 */
export interface TaskUsage {
  /** 总 Token 数 */
  totalTokens: number
  /** 工具调用次数 */
  toolUses: number
  /** 运行耗时（毫秒） */
  durationMs: number
}

/**
 * 重试尝试记录
 *
 * 记录每次重试尝试的详细信息，用于错误诊断和 UI 展示。
 */
export interface RetryAttempt {
  /** 第几次 retry（1-based；不含初始请求） */
  attempt: number
  /** 顶层 Agent run 内累计已调度的 retry 次数（可选以兼容旧 runtime）。 */
  totalAttempt?: number
  /** 顶层 Agent run 的总 retry 预算（可选以兼容旧 runtime）。 */
  maxTotalAttempts?: number
  /** 时间戳 */
  timestamp: number
  /** 错误原因（简短描述，如"SDK 响应超时"） */
  reason: string
  /** 完整错误消息 */
  errorMessage: string
  /** stderr 输出（可选） */
  stderr?: string
  /** 堆栈跟踪（可选） */
  stack?: string
  /** 运行环境信息（可选） */
  environment?: {
    /** 运行时，如 "Bun 1.0.0" */
    runtime: string
    /** 平台，如 "darwin arm64" */
    platform: string
    /** 模型，如 "claude-sonnet-4-5-20250929" */
    model: string
    /** 工作区名称 */
    workspace?: string
    /** 工作目录 */
    cwd?: string
  }
  /** 延迟秒数 */
  delaySeconds: number
}

/**
 * Agent 事件类型
 *
/** MCP 工具结果中的图片附件 */
export interface AgentToolResultImage {
  localPath: string
  filename: string
  mediaType: string
}

/** 计划阶段状态变化来源 */
export type AgentPlanModeChangeSource = 'initial' | 'tool' | 'permission'

/**
 * Agent 事件流类型
 *
 * 从 SDK 消息转换而来的扁平事件流，用于驱动 UI 渲染。
 */
export type AgentEvent =
  | AgentRuntimeFeedbackEvent
  // 文本流式输出
  | { type: 'text_delta'; text: string; turnId?: string; parentToolUseId?: string }
  | { type: 'text_complete'; text: string; isIntermediate: boolean; turnId?: string; parentToolUseId?: string }
  // 工具执行
  | { type: 'tool_start'; toolName: string; toolUseId: string; input: Record<string, unknown>; intent?: string; displayName?: string; turnId?: string; parentToolUseId?: string }
  | { type: 'tool_result'; toolUseId: string; toolName?: string; result: string; isError: boolean; input?: Record<string, unknown>; turnId?: string; parentToolUseId?: string; imageAttachments?: AgentToolResultImage[] }
  // 后台任务
  | { type: 'task_backgrounded'; toolUseId: string; taskId: string; intent?: string; turnId?: string }
  | { type: 'task_started'; taskId: string; toolUseId?: string; description: string; taskType?: string; turnId?: string }
  | { type: 'task_progress'; toolUseId: string; elapsedSeconds?: number; turnId?: string; taskId?: string; description?: string; lastToolName?: string; usage?: TaskUsage }
  | { type: 'task_notification'; taskId: string; toolUseId?: string; status: 'completed' | 'failed' | 'stopped'; summary: string; outputFile?: string; usage?: TaskUsage; turnId?: string }
  | { type: 'thinking_tokens'; estimatedTokens: number; estimatedTokensDelta: number }
  | { type: 'shell_backgrounded'; toolUseId: string; shellId: string; intent?: string; command?: string; turnId?: string }
  | { type: 'shell_killed'; shellId: string; turnId?: string }
  // 工具使用摘要
  | { type: 'tool_use_summary'; summary: string; precedingToolUseIds: string[] }
  // 控制流
  | { type: 'complete'; stopReason?: string; usage?: AgentEventUsage }
  | { type: 'run_resumed' }
  | { type: 'error'; message: string }
  | { type: 'typed_error'; error: TypedError }
  // 重试机制
  // `retrying` 表示已安排 retry（仍可能正在 backoff），`retry_attempt` 才表示实际开始请求。
  | { type: 'retrying'; attempt: number; maxAttempts: number; delaySeconds: number; reason: string; scheduledAt?: number; runStartedAt?: number; totalAttempt?: number; maxTotalAttempts?: number }
  | { type: 'retry_attempt'; attemptData: RetryAttempt; runStartedAt?: number; maxAttempts?: number; totalAttempt?: number; maxTotalAttempts?: number }
  | { type: 'retry_cleared'; runStartedAt?: number; attempt?: number; maxAttempts?: number; totalAttempt?: number; maxTotalAttempts?: number }
  | { type: 'retry_failed'; finalAttempt: RetryAttempt; runStartedAt?: number; maxAttempts?: number; totalAttempt?: number; maxTotalAttempts?: number }
  | { type: 'retry_cancelled'; runStartedAt?: number; attempt: number; maxAttempts: number; totalAttempt?: number; maxTotalAttempts?: number; reason?: string }
  // Usage 更新
  | { type: 'usage_update'; usage: AgentEventUsage }
  // 上下文压缩
  | { type: 'compacting'; afterCompletedTurn?: boolean }
  | {
    type: 'compact_complete'
    status: 'success' | 'noop' | 'failed'
    summary?: string
    message?: string
    estimatedTokensAfter?: number
  }
  // 权限请求
  | { type: 'permission_request'; request: PermissionRequest }
  | { type: 'permission_resolved'; requestId: string; behavior: 'allow' | 'deny' }
  // AskUserQuestion 交互式问答
  | { type: 'ask_user_request'; request: AskUserRequest }
  | { type: 'ask_user_resolved'; requestId: string }
  // ExitPlanMode 计划审批
  | { type: 'exit_plan_mode_request'; request: ExitPlanModeRequest }
  | { type: 'exit_plan_mode_resolved'; requestId: string }
  // EnterPlanMode 进入计划模式
  | { type: 'enter_plan_mode'; sessionId: string }
  // 当前是否处于计划阶段（与用户选择的权限模式分离）
  | { type: 'plan_mode_changed'; active: boolean; source: AgentPlanModeChangeSource }
  // 提示建议
  | { type: 'prompt_suggestion'; suggestion: string; evidence?: TabSuggestionEvidence }
  // 模型确认（SDK 确认实际使用的模型）
  | { type: 'model_resolved'; model: string }
  // 权限模式变更（Plan → bypassPermissions 等）
  | { type: 'permission_mode_changed'; mode: PromaPermissionMode; chatMode?: PromaChatMode }

// ===== Mirage 内部事件（SDK 不覆盖的场景） =====

/** Mirage 内部事件类型 */
export type PromaEvent =
  | AgentRuntimeFeedbackEvent
  | { type: 'permission_request'; request: PermissionRequest }
  | { type: 'permission_resolved'; requestId: string; behavior: 'allow' | 'deny' }
  | { type: 'ask_user_request'; request: AskUserRequest }
  | { type: 'ask_user_resolved'; requestId: string }
  | { type: 'exit_plan_mode_request'; request: ExitPlanModeRequest }
  | { type: 'exit_plan_mode_resolved'; requestId: string }
  | { type: 'enter_plan_mode'; sessionId: string }
  | { type: 'plan_mode_changed'; sessionId: string; active: boolean; source: AgentPlanModeChangeSource }
  | { type: 'retry'; status: 'starting' | 'attempt' | 'cleared' | 'failed' | 'cancelled'; attempt?: number; maxAttempts?: number; delaySeconds?: number; reason?: string; attemptData?: RetryAttempt; runStartedAt?: number; scheduledAt?: number; totalAttempt?: number; maxTotalAttempts?: number; error?: TypedError }
  | { type: 'model_resolved'; model: string }
  | { type: 'context_window'; contextWindow: number }
  | { type: 'permission_mode_changed'; mode: PromaPermissionMode; chatMode?: PromaChatMode }
  | { type: 'title_updated'; title: string }
  | { type: 'external_run_started'; source: AgentExternalRunSource; sessionId: string; title?: string; workspaceId?: string; modelId?: string; startedAt: number; runGeneration?: number; session?: AgentSessionMeta; userMessage?: string; userMessageUuid?: string }
  /** 普通桌面会话已开始执行；startedAt 用于展示，runGeneration 是主进程单调递增的可靠代际。 */
  | { type: 'run_started'; startedAt: number; runGeneration?: number }
  /** 普通桌面会话已结束；供已显式配置的外部通知通道发送摘要。 */
  | { type: 'run_completed'; source: AgentExternalRunSource | 'desktop'; stoppedByUser: boolean; startedAt?: number; runGeneration?: number }
  | { type: 'run_resumed'; sessionId: string }
  /** 用户主动停止当前执行；startedAt 防止旧运行的终态覆盖新一轮执行。 */
  | { type: 'run_stopped'; startedAt?: number; runGeneration?: number }
  // 协作子会话阻塞事件上浮
  | { type: 'delegation_blocked'; delegationId: string; blockedEvent: unknown }
  /** 子会话真正落盘后的终态；父会话无需在等待途中轮询所有会话。 */
  | { type: 'delegation_settled'; delegationId: string; childSessionId: string; run: AgentDelegationRun; updatedAt: number }
  // 自动任务会话被用户接管（毕业）
  | { type: 'automation_graduated' }

/** 外部入口触发 Agent 运行的来源 */
export type AgentExternalRunSource = 'feishu' | 'dingtalk' | 'wechat' | 'slack' | 'bridge' | 'delegation'

/** Pi AssistantMessageEvent 的可序列化增量；不携带累计 partial，避免跨进程复制整段输出。 */
export type AgentAssistantDelta =
  | { type: 'start' }
  | { type: 'text_start'; contentIndex: number }
  | { type: 'text_delta'; contentIndex: number; delta: string }
  | { type: 'text_end'; contentIndex: number; content: string }
  | { type: 'thinking_start'; contentIndex: number }
  | { type: 'thinking_delta'; contentIndex: number; delta: string }
  | { type: 'thinking_end'; contentIndex: number; content: string }
  | { type: 'toolcall_start'; contentIndex: number; toolCall?: AgentToolCallDelta }
  | { type: 'toolcall_delta'; contentIndex: number; delta: string; toolCall?: AgentToolCallDelta }
  | { type: 'toolcall_end'; contentIndex: number; toolCall: AgentToolCallDelta }

export interface AgentToolCallDelta {
  id: string
  name: string
  arguments?: Record<string, unknown>
}

export interface AgentAssistantDeltaPayload {
  uuid: string
  deltas: AgentAssistantDelta[]
  session_id?: string
  /** 产生该 Delta 的 Agent run 起始时间；仅存在于运行时 payload，不写入 JSONL。 */
  runStartedAt?: number
  /** 主进程为本次运行分配的单调代际，优先于时间戳用于拒绝迟到事件。 */
  runGeneration?: number
  _channelModelId?: string
}

/** SDK 消息与 AgentAssistantDeltaPayload 分离，Delta 只存在于运行时，不写入 JSONL。 */
export type AgentStreamPayload =
  | { kind: 'sdk_message'; message: SDKMessage }
  | { kind: 'sdk_delta'; delta: AgentAssistantDeltaPayload }
  | { kind: 'proma_event'; event: PromaEvent }

// ===== Agent 会话管理 =====

/**
 * Agent 执行时使用的文件根。
 *
 * 未持久化该字段的历史会话必须按 session 解释，避免升级后将历史 SDK 相对路径
 * 错误应用到新的共享项目根。
 */
export type AgentCwdMode = 'session' | 'project'

/** 会话私有工作台的文件布局。缺失字段兼容旧版 `.context/` 子目录。 */
export type SessionWorkbenchLayout = 'legacy-context' | 'root'

/** 经主进程校验后持久化的 Agent 会话活动 worktree。 */
export interface AgentActiveWorktree {
  /** linked worktree 的绝对路径 */
  path: string
  /** worktree 所属主仓库根目录 */
  mainRepoRoot: string
  /** 选择时 Git 报告的分支名 */
  branch: string
  /** 用户明确选择的时间戳 */
  selectedAt: number
}

/** 更新 Agent 会话活动 worktree 的输入；null 表示回到默认 cwd。 */
export interface SetAgentSessionActiveWorktreeInput {
  sessionId: string
  worktreePath: string | null
}

/**
 * Agent 会话轻量索引项
 *
 * 存储在 ~/.proma/agent-sessions.json 中，
 * 类似 ConversationMeta，独立存储。
 */
export interface AgentSessionMeta {
  /** 会话唯一标识 */
  id: string
  /** 会话标题 */
  title: string
  /** 标题请求暂未成功，侧栏先用对话原文；手动改名或收到模型标题后清除。 */
  autoTitlePending?: true
  /** 使用的渠道 ID */
  channelId?: string
  /** 使用的模型 ID（自动任务子会话恢复输入框模型选择时使用） */
  modelId?: string
  /** SDK 内部会话 ID（用于 resume 衔接上下文） */
  sdkSessionId?: string
  /** Pi session JSONL 的精确路径；避免仅按 session ID 子串定位 artifact。 */
  piSessionFile?: string
  /** Mirage assistant UI UUID 到 Pi 树状 session entry ID 的持久映射。 */
  piEntryBindings?: Record<string, string>
  /** 已退役 Claude runtime 的只读 transcript；必须新建 Pi 会话才能继续。 */
  legacyTranscript?: {
    sourceRuntime: 'claude'
    continuationRequired: true
  }
  /** ChatGPT Codex Fast Mode 开关；仅 Pi + ChatGPT OAuth 的受支持模型实际生效。 */
  codexFastMode?: boolean
  /** Ultra 模式：运行时使用当前模型最高思考档，并在系统提示词追加 Ultra 段落；关闭后下一轮即不再出现。 */
  ultraMode?: boolean
  /** 持久模式与 Ultra 互斥，沿用最高可用档和单层协作，并在本轮跟进未完成的工作。 */
  persistentMode?: boolean
  /** Fusion 模式下子 Agent 默认使用的模型（可跨渠道）；未设置时沿用主模型。 */
  fusionWorker?: AgentModelRef
  /** 本会话的推理深度；未设置时兼容旧版全局思考设置。 */
  reasoningLevel?: AgentThinkingLevel
  /** @deprecated 使用 reasoningLevel；保留以读取历史会话数据。 */
  openAIThinkingLevel?: AgentThinkingLevel
  /** 所属工作区 ID */
  workspaceId?: string
  /**
   * Agent 执行 cwd 的持久化语义。新会话使用 project；缺失字段兼容升级前的
   * session workbench cwd。
   */
  agentCwdMode?: AgentCwdMode
  /**
   * 当前会话显式激活的 linked worktree。缺失时保持 agentCwdMode 定义的默认 cwd；
   * worktree 失效时主进程会主动清除，不会猜测切换到其它分支。
   */
  activeWorktree?: AgentActiveWorktree
  /**
   * 会话私有工作台的文件布局。新会话在 workbench 根目录直接存放计划、handoff
   * 等私有资料；缺失字段的历史会话保留 `.context/` 路径以兼容工具历史。
   */
  sessionWorkbenchLayout?: SessionWorkbenchLayout
  /** 是否置顶 */
  pinned?: boolean
  /** 是否已星标（仅用于侧栏快速识别，不影响排序或置顶） */
  starred?: boolean
  /** 是否已归档 */
  archived?: boolean
  /**
   * 尚未发送首条消息的临时输入会话。该标记须持久化，避免应用重启后在侧栏中冒出空会话。
   */
  isDraft?: boolean
  /** 附加的外部目录路径列表（绝对路径，作为 SDK additionalDirectories 传递） */
  attachedDirectories?: string[]
  /** 附加的外部文件路径列表（绝对路径，发送时以父目录作为 SDK additionalDirectories） */
  attachedFiles?: string[]
  /** 分叉来源：源会话的 Mirage 工作目录（SDK session 文件在此目录的项目空间中，首次 resume 后清除） */
  forkSourceDir?: string
  /** Pi `/tree` 探索分支所属的主线会话；仅探索分支设置，普通 fork 保持 undefined。 */
  explorationParentSessionId?: string
  /** Pi `/tree` 探索分支的 assistant 分叉锚点。 */
  explorationSourceMessageId?: string
  /** 用户可读的分叉来源，用于重新打开探索分支时恢复上下文提示。 */
  explorationSourceLabel?: string
  /** 探索分支的首条新增用户消息已触发过一次标题初始化，防止后续对话覆盖该名称。 */
  explorationTitleInitializedAt?: number
  /** 历史兼容字段：旧版手动保留状态 */
  manualWorking?: boolean
  /** Agent 执行完成但用户尚未清除完成状态 */
  completedButUnconfirmed?: boolean
  /** 最后一次流式执行是否被用户主动中断 */
  stoppedByUser?: boolean
  /** 该会话当前的权限模式（持久化到磁盘，重启后恢复）。未设置时新会话默认 auto */
  permissionMode?: PromaPermissionMode
  /**
   * 该会话的对话模式（持久化到磁盘，重启后恢复）。未设置时按 Build 处理。
   * 权限模式不再是独立的用户选项，由它派生（见 permissionModeForChatMode）。
   */
  chatMode?: PromaChatMode
  /** 目标模式下钉住的会话目标；未设置表示当前没有目标 */
  goal?: SessionGoal
  /** 来源定时任务 ID（该会话由定时任务自动创建/复用时标记，用于侧栏显示钟表图标 + 跳转设置） */
  sourceAutomationId?: string
  /**
   * 自动任务会话是否已被用户手动接管而"毕业"：true 时该会话回到普通项目会话列表，
   * 且调度器不再复用它注入新的定时运行（避免污染用户已接管的会话）。默认 undefined/false。
   */
  automationGraduated?: boolean
  /** 父 Agent 会话 ID（该会话由父 Agent 委派创建时标记） */
  parentSessionId?: string
  /** 根 Agent 会话 ID（多层委派时用于追溯；当前仅允许一层，预留字段） */
  rootSessionId?: string
  /** 来源委派任务 ID（由 collaboration 工具生成，用于父子会话关联） */
  sourceDelegationId?: string
  /** 委派角色，用于 UI 和后续统计 */
  delegationRole?: AgentDelegationRole
  /** 委派任务当前状态 */
  delegationStatus?: AgentDelegationStatus
  /** 最近一次首派或续跑的用户消息 UUID，恢复时只回传这轮的公开答复。 */
  delegationUserMessageUuid?: string
  /** 首派与最近的续跑记录。工具调用 ID 与当前消息绑定，避免新一轮改写旧轮的耗时。 */
  delegationRuns?: AgentDelegationRun[]
  /** 委派深度；手动会话为 undefined，首层子会话为 1 */
  delegationDepth?: number
  /** 委派目标摘要，便于 UI 展示和追溯 */
  delegationGoal?: string
  /** 创建时间戳 */
  createdAt: number
  /** 更新时间戳 */
  updatedAt: number
}

/** Agent 委派子会话的任务角色 */
export type AgentDelegationRole = 'explore' | 'research' | 'implement' | 'review' | 'custom'

/** Agent 委派子会话的运行状态（interrupted：应用退出时仍在运行，重启后无法续跑） */
export type AgentDelegationStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

export interface AgentDelegationRun {
  toolUseId: string
  /** 老会话首次启用精确计时时可能已经是续跑。 */
  followUp?: true
  userMessageUuid: string
  startedAt: number
  completedAt?: number
  status: AgentDelegationStatus
}

/**
 * Agent 持久化消息
 *
 * 存储在 ~/.proma/agent-sessions/{id}.jsonl 中。
 */
export interface AgentMessage {
  /** 消息唯一标识 */
  id: string
  /** 角色 */
  role: 'user' | 'assistant' | 'tool' | 'status'
  /** 消息内容 */
  content: string
  /** 创建时间戳 */
  createdAt: number
  /** 使用的模型 ID（assistant 消息） */
  model?: string
  /** 工具活动数据（agent 事件列表，用于回放工具调用） */
  events?: AgentEvent[]
  /** 错误代码（status 消息，role='status' 时使用） */
  errorCode?: ErrorCode
  /** 错误标题（status 消息） */
  errorTitle?: string
  /** 错误详细信息（status 消息） */
  errorDetails?: string[]
  /** 原始错误消息（status 消息） */
  errorOriginal?: string
  /** 是否可以重试（status 消息） */
  errorCanRetry?: boolean
  /** 错误恢复操作（status 消息） */
  errorActions?: RecoveryAction[]
  /** 耗时（毫秒），assistant 消息从流式开始到完成的时间 */
  durationMs?: number
  /** Token 用量明细（assistant 消息完成时记录） */
  usage?: AgentEventUsage
}

// ===== Agent 消息搜索 =====

/**
 * Agent 会话消息搜索结果
 */
export interface AgentMessageSearchResult {
  /** 会话 ID */
  sessionId: string
  /** 会话标题 */
  sessionTitle: string
  /** 消息 ID */
  messageId: string
  /** 消息角色 */
  role: 'user' | 'assistant' | 'tool' | 'status'
  /** 匹配上下文片段（约 80 字符） */
  snippet: string
  /** snippet 内匹配起始位置 */
  matchStart: number
  /** 匹配长度 */
  matchLength: number
  /** 是否已归档 */
  archived?: boolean
}

/**
 * Agent 会话引用搜索输入
 */
export interface AgentSessionReferenceSearchInput {
  /** 可选工作区 ID；省略时搜索全部工作区中的会话。 */
  workspaceId?: string
  /** 搜索关键词，匹配标题或消息内容 */
  query?: string
  /** 排除当前会话，避免引用自己 */
  excludeSessionId?: string
  /** 最大返回数量 */
  limit?: number
}

/**
 * Agent 会话引用搜索结果
 */
export interface AgentSessionReferenceSearchResult {
  /** 会话 ID */
  sessionId: string
  /** 会话标题 */
  title: string
  /** 来源工作区的显示名称；遗留或已删除的工作区可为空 */
  workspaceName?: string
  /** 来源工作区的 URL-safe slug；用于同名工作区消歧 */
  workspaceSlug?: string
  /** 更新时间戳 */
  updatedAt: number
  /** 命中消息片段；标题命中时可为空 */
  snippet?: string
  /** 命中来源 */
  matchSource: 'title' | 'message' | 'recent'
}

// ===== Agent 标题生成输入 =====

/** Agent 标题生成输入 */
export interface AgentGenerateTitleInput {
  /** 用户第一条消息内容 */
  userMessage: string
  /** 渠道 ID（用于获取 API Key） */
  channelId: string
  /** 模型 ID */
  modelId: string
}

// ===== MCP 服务器配置 =====

/** MCP 传输类型；Mirage 将 Streamable HTTP 规范化存储为 http */
export type McpTransportType = 'stdio' | 'http' | 'sse'

/** 外部配置中常见的 Streamable HTTP 别名 */
export type McpTransportTypeAlias = 'streamableHttp' | 'streamable-http' | 'streamable_http'

/** MCP 传输类型输入；保存和运行前会规范化为 McpTransportType */
export type McpTransportTypeInput = McpTransportType | McpTransportTypeAlias

/**
 * MCP 的非敏感 OAuth 客户端元数据。
 *
 * Agent 可依据官方文档写入这些公开参数；access token、refresh token、client secret
 * 等敏感值只能通过用户显式的授权流程保存到系统 Keychain。
 */
export interface McpOAuthConfiguration {
  /** 可选的展示/诊断标识，不参与密钥存储。 */
  provider?: string
  /** OAuth authorization endpoint。未提供时尝试从 MCP protected-resource metadata 发现。 */
  authorizationEndpoint?: string
  /** OAuth token endpoint。未提供时尝试从 MCP protected-resource metadata 发现。 */
  tokenEndpoint?: string
  /** 支持 Dynamic Client Registration 的 registration endpoint。 */
  registrationEndpoint?: string
  /** 已公开注册的 OAuth client ID；没有 DCR 时必须提供。 */
  clientId?: string
  /** 授权码交换是否要求用户通过安全 UI 保存 OAuth client secret。 */
  clientSecretRequired?: boolean
  /** 请求授权时使用的 scope；为空时使用 MCP 声明的 scopes_supported。 */
  scopes?: string[]
}

/** MCP 服务器条目 */
export interface McpServerEntry {
  type: McpTransportType
  /** stdio: 可执行命令 */
  command?: string
  /** stdio: 命令参数 */
  args?: string[]
  /** stdio: 环境变量 */
  env?: Record<string, string>
  /** http/sse: 服务端 URL */
  url?: string
  /** http/sse: 请求头 */
  headers?: Record<string, string>
  /** 启动超时（秒），仅 stdio 类型有效，默认 30 */
  timeout?: number
  /** 是否启用 */
  enabled: boolean
  /** 非敏感 OAuth 客户端元数据；token 只保存在 Keychain。 */
  oauth?: McpOAuthConfiguration
  /** 是否为内置 MCP（不可删除，仅可配置 env） */
  isBuiltin?: boolean
  /** 最后一次测试结果 */
  lastTestResult?: {
    success: boolean
    message: string
    timestamp: number
  }
}

/** MCP 工具摘要，用于前端只读展示 */
export interface McpToolSummary {
  name: string
  description: string
  readOnly?: boolean
}

/** Mirage 内置 MCP 分类 */
export type BuiltinMcpCategory = 'system' | 'automation' | 'collaboration' | 'memory' | 'media' | 'browser'

/** Mirage 内置 MCP 摘要，不写入工作区 mcp.json */
export interface BuiltinMcpServerSummary {
  id: string
  name: string
  displayName: string
  description: string
  category: BuiltinMcpCategory
  enabled: boolean
  available: boolean
  availabilityReason?: string
  tools: McpToolSummary[]
}

/** 工作区 MCP 配置文件 */
/** 配置来源档位：内置 / 全局 / 项目 / 工作区 */
export type SkillSourceScope = 'global' | 'project' | 'workspace'

/** 旧工作区仅供只读查看；新建记忆只允许全局和当前绑定项目。 */
export type KnowledgeScope = 'global' | 'project' | 'legacy'
export interface ScopedKnowledgeFile {
  kind: 'agents' | 'memory'
  relativePath: string
  name: string
  exists: boolean
  size: number
}
export interface ScopedKnowledgeGroup {
  scope: KnowledgeScope
  files: ScopedKnowledgeFile[]
}

export interface WorkspaceMcpConfig {
  servers: Record<string, McpServerEntry>
}

/** Result of an atomic main-process MCP enable/install and validation operation. */
export interface McpConnectionMutationResult {
  config: WorkspaceMcpConfig
  verification: {
    success: boolean
    message: string
  }
}

export interface McpInstallMutationResult extends McpConnectionMutationResult {
  installed: boolean
}

/** OAuth provider display/credential namespace. Agent-configured MCP 可使用任意稳定字符串。 */
export type McpOAuthProvider = string

/** Renderer-to-main request for a remote MCP authorization-code + PKCE flow. */
export interface StartMcpOAuthInput {
  workspaceSlug: string
  serverName: string
  provider: McpOAuthProvider
  serverUrl: string
  /** Agent 或目录提供的非敏感 OAuth 客户端元数据。 */
  oauth?: McpOAuthConfiguration
}

/** Renderer-to-main request to store an OAuth client secret in Keychain; never exposed to Agent/tool results. */
export interface SaveMcpOAuthClientSecretInput {
  workspaceSlug: string
  serverName: string
  serverUrl: string
  clientSecret: string
}

/** OAuth connection result that deliberately excludes all secret material. */
export interface McpOAuthStartResult {
  provider: McpOAuthProvider
  serverName: string
  expiresAt?: number
}

export interface SaveWorkspaceMcpConfigOptions {
  /** Names explicitly disabled by a user action; cancels any in-flight validation. */
  explicitlyDisabledServerNames?: string[]
}

/** Store a static MCP token in Keychain-backed safeStorage; never persisted in mcp.json. */
export interface SaveMcpApiKeyInput {
  workspaceSlug: string
  serverName: string
  serverUrl: string
  headerName: string
  value: string
  /** stdio MCP 环境变量凭据；远程 HTTP/SSE 凭据留空。 */
  envName?: string
  /** stdio MCP 凭据绑定的启动命令；注入前与当前配置比对，防止同名配置被改后泄露密钥。 */
  stdioBinding?: { command: string; args: string[] }
}

/** Non-sensitive status for a CLI integration. Secret values are never returned to the renderer. */
export interface CliIntegrationStatus {
  id: string
  /** Whether the third-party CLI reports an authenticated account. */
  connected: boolean
  /** Whether Mirage is permitted to use this CLI in the current workspace. */
  enabled: boolean
}

// ===== Skill 元数据 =====

/** 从其他工作区导入的 Skill 来源元数据 */
export interface SkillImportSource {
  sourceWorkspaceSlug: string
  sourceWorkspaceName: string
  importedAt: string        // ISO 8601
  sourceVersion: string     // 导入时源 Skill 的 version，无则 '0.0.0'
}

/** 工作区 Skill 元数据 */
export interface SkillMeta {
  slug: string
  name: string
  description?: string
  /** UI 分组名，用于把 Mirage 内嵌 Skills 收拢到同一组 */
  group?: string
  icon?: string
  version?: string
  enabled: boolean
  /** 该 Skill 来自哪一档；未设置表示按工作区处理 */
  scope?: SkillSourceScope
  /** 该 Skill 被更高优先级档的同名项覆盖，本轮不会生效 */
  shadowedBy?: SkillSourceScope
  /** 如果此 Skill 是从其他工作区导入的，则携带来源信息 */
  importSource?: SkillImportSource
  /** 是否有可用更新（源 Skill 版本 > importSource.sourceVersion） */
  hasUpdate?: boolean
}

/** 一键引入的输入；projectRoot 省略时由主进程按 workspaceSlug 解析 */
export interface ImportGlobalConfigInput {
  workspaceSlug?: string
  projectRoot?: string
  /** 省略表示引入全局目录下的全部 Skill */
  skillSlugs?: string[]
  replaceExisting?: boolean
}

/** 一键引入全局配置到项目的结果 */
export interface ImportGlobalConfigResult {
  /** 写入目标：&lt;项目根&gt;/.proma */
  projectConfigDir: string
  copiedSkills: string[]
  /** 项目里已有同名项、按规则未覆盖的项 */
  skippedSkills: string[]
  mcpCopied: boolean
  agentsMdCopied: boolean
  /** 项目已有 AGENTS.md 时，全局内容会被写到 .proma/AGENTS.md 而不是覆盖仓库根那份 */
  agentsMdTargetPath: string
  gitignoreUpdated: boolean
  /** 需要让用户知道的跳过与改写原因 */
  notes: string[]
}

/** 一档 Skills 的扫描结果，供配置管理页分档展示 */
export interface SkillScopeGroup {
  scope: SkillSourceScope
  dir: string
  skills: SkillMeta[]
  /** 项目档兼容字段：当前工作区绑定的项目自动参与。 */
  authorized?: boolean
  /** 当前工作区绑定的真实项目根 */
  projectRoot?: string
}

/** 一档 MCP 配置的来源清单，供 MCP 管理页显示「Mirage 内置 / 全局 / 项目」 */
export interface McpLayerGroup {
  scope: SkillSourceScope
  /** 该档的配置文件位置 */
  file: string
  servers: Array<{ key: string; type?: string; shadowedBy?: SkillSourceScope }>
  /** 项目档兼容字段：当前工作区绑定的项目自动参与 */
  authorized?: boolean
}

export interface LayeredMcpResult {
  /** Mirage 内置 MCP：随应用分发，不写入任何 mcp.json */
  builtin: Array<{ key: string; name: string }>
  layers: McpLayerGroup[]
  /** server key → 实际生效的那一档 */
  effective: Record<string, SkillSourceScope>
}

/** 其他工作区 Skill 分组（导入对话框用） */
export interface OtherWorkspaceSkillsGroup {
  workspaceName: string
  workspaceSlug: string
  skills: SkillMeta[]
}

// ===== Skill 批量导入 =====

/** 批量导入单个 Skill 的结果状态 */
export type BulkImportSkillStatus = 'imported' | 'skipped' | 'failed'

/** 批量导入单个 Skill 的条目结果 */
export interface BulkImportSkillItemResult {
  /** Skill 目录名 / slug（与源目录名保持一致） */
  slug: string
  /** SKILL.md 中的名称；解析失败时回退为 slug */
  name: string
  status: BulkImportSkillStatus
  /** skipped / failed 时的原因说明 */
  reason?: string
}

/** 批量导入 Skill 汇总结果（供 UI 展示 成功/跳过/失败 汇总） */
export interface BulkImportSkillsResult {
  imported: number
  skipped: number
  failed: number
  items: BulkImportSkillItemResult[]
}

/** 从其他工作区批量导入的选中项 */
export interface BulkImportWorkspaceSelection {
  sourceSlug: string
  skillSlug: string
}

/** Skill 目录下的文件/子目录节点（递归树） */
export interface SkillFileNode {
  /** 相对于 Skill 根目录的相对路径，使用 POSIX 分隔符 */
  relativePath: string
  /** 末段名字（用于显示） */
  name: string
  /** 类型：文件 / 目录 */
  type: 'file' | 'directory'
  /** 文件大小（字节）；目录为 undefined */
  size?: number
  /** 最近修改时间（Unix milliseconds）；目录为 undefined */
  modifiedAt?: number
  /** 是否为文本文件（可在内置编辑器中打开）；目录为 undefined */
  isText?: boolean
  /** 子节点（仅 type=directory 有值，已按目录优先 + 名称排序） */
  children?: SkillFileNode[]
}

/** 读取 Skill 子文件的响应 */
export interface SkillFileContent {
  relativePath: string
  /** 文本内容（仅 isText=true 时存在） */
  content?: string
  /** 是否为文本文件 */
  isText: boolean
  /** 文件大小（字节） */
  size: number
}

/** 当前 Memory 页面订阅到的单个文件更新；仅携带受限的局部文本 diff。 */
export interface WorkspaceMemoryFileChange {
  relativePath: string
  kind: 'created' | 'modified' | 'deleted'
  changedAt: number
  /** 超大或二进制文件仍会通知更新，但不传内容或 diff。 */
  diffAvailable: boolean
  preview?: string
  diff?: {
    context: string[]
    removed: string[]
    added: string[]
    truncated: boolean
  }
}

/** 工作区记忆文件摘要 */
export interface WorkspaceMemoryFileSummary {
  /** 文件是否存在 */
  exists: boolean
  /** 绝对路径 */
  path: string
  /** 文件大小（字节） */
  size: number
  /** 最近修改时间戳 */
  updatedAt?: number
}

/** 工作区记忆摘要 */
export interface WorkspaceMemorySummary {
  /** 工作区级 AGENTS.md */
  agentsMd: WorkspaceMemoryFileSummary
  /** 迁移时发现内容不同的 legacy CLAUDE.md；必须由用户手动合并。 */
  instructionConflict?: {
    legacyPath: string
    agentsPath: string
  }
  /** 旧 `.claude/memory/` 迁移未完成时的状态；Mirage 不会覆盖或删除旧内容。 */
  legacyAutoMemory?: {
    directory: string
    /** 与新的 memory/ 同名、因此未自动移动的顶层条目。 */
    conflictingPaths: string[]
    /** 自动迁移被安全中止的原因；存在时应提示用户处理旧目录。 */
    migrationIssue?: 'legacy_path_invalid' | 'target_path_invalid' | 'contains_symbolic_link' | 'migration_failed'
    /** 检测到的旧目录内符号链接相对路径。 */
    symbolicLinkPath?: string
  }
  /** Mirage 工作区长期记忆目录。 */
  autoMemory: {
    /** 绝对目录路径 */
    directory: string
    /** MEMORY.md 是否存在 */
    memoryMdExists: boolean
    /** 文本文件数量 */
    fileCount: number
    /** 总大小（字节） */
    totalSize: number
    /** 最近修改时间戳 */
    updatedAt?: number
  }
}

/** 工作区能力摘要（MCP + Skill 计数） */
export interface WorkspaceCapabilities {
  /** Only non-sensitive validation evidence required for UI state and # MCP filtering. */
  mcpServers: Array<{
    name: string
    enabled: boolean
    type: McpTransportType
    lastTestResult?: {
      success: boolean
      timestamp: number
    }
  }>
  builtinMcpServers: BuiltinMcpServerSummary[]
  skills: SkillMeta[]
  memory: WorkspaceMemorySummary
}

// ===== Agent 发送输入 =====

/**
 * Agent 发送消息的输入参数
 */
export interface AgentSendInput {
  /** 会话 ID */
  sessionId: string
  /** 用户消息内容（传给 Agent 的 SDK 文本；@file 引用路径已解码为真实路径） */
  userMessage: string
  /** 仅用于持久化/展示的原始用户输入（保留 @file 编码原文，省略时回退到 userMessage） */
  rawUserMessage?: string
  /** 预分配的用户消息 UUID，用于将主进程持久化消息与渲染端乐观消息去重。 */
  userMessageUuid?: string
  /** 渠道 ID（用于获取 API Key） */
  channelId: string
  /** 模型 ID */
  modelId?: string
  /** 工作区 ID（用于确定 cwd） */
  workspaceId?: string
  /** 附加的外部目录（绝对路径，传递给 SDK additionalDirectories） */
  additionalDirectories?: string[]
  /** 强制覆盖权限模式（飞书等无 UI 交互场景下强制 'bypassPermissions'） */
  permissionModeOverride?: PromaPermissionMode
  /** 用户通过 /skill:xxx 引用的 Skill slug 列表 */
  mentionedSkills?: string[]
  /** 用户通过 #mcp:xxx 引用的 MCP 服务器名称列表 */
  mentionedMcpServers?: string[]
  /** 用户通过会话引用 mention 指定的 Agent 会话 ID 列表 */
  mentionedSessionIds?: string[]
  /** 用户通过 Todo 引用 mention 指定的 Todo ID 列表 */
  mentionedTodoIds?: string[]
  /** 用户通过日程引用 mention 指定的日程 ID 列表 */
  mentionedCalendarEventIds?: string[]
  /** 渲染进程生成的流式开始时间戳，主进程原样回传到 STREAM_COMPLETE，确保竞态保护比较的是同一个值 */
  startedAt?: number
  /** 用户点击错误消息的重试时，指向本轮开始前应删除的错误 UUID。 */
  retryOfErrorUuid?: string
  /** 触发来源：用户手动、定时任务、父 Agent 委派或外部 Bridge（用于权限与 UI 区分）。 */
  triggeredBy?: 'user' | 'automation' | 'delegation' | 'external'
  /** 定时任务执行上下文（注入到系统提示词，用户不可见） */
  automationContext?: string
}

// ===== Agent 队列消息 =====

/** 等待当前 run 结束后由主进程启动的消息。 */
export interface AgentDeferredQueueMessageInput extends AgentSendInput {
  queueMessageId: string
}

/**
 * 消息提交意图。由主进程基于实时运行状态原子决定注入活跃 Agent 或保留到 deferred queue，
 * 不能依赖 renderer 的 streaming 快照。
 */
export interface AgentSubmitOrEnqueueInput extends AgentDeferredQueueMessageInput {
  /** after_current：本轮结束后发送；now：尽量立即注入，通道已结束时自动降级为 deferred queue。 */
  dispatch: 'after_current' | 'now'
  /** dispatch=now 时，是否软中断当前 turn。 */
  interrupt?: boolean
}

export interface AgentSubmitOrEnqueueResult {
  /** injected：已注入当前活跃 Agent；started：主进程已启动下一轮；queued：仍在等待。 */
  disposition: 'injected' | 'started' | 'queued'
}

/** 流式追加消息的输入参数（Agent 流式中发送新消息） */
export interface AgentQueueMessageInput {
  /** 会话 ID */
  sessionId: string
  /** 用户消息内容 */
  userMessage: string
  /** 仅用于持久化/重放的原始用户输入；省略时回退到 userMessage */
  rawUserMessage?: string
  /** 前端预生成的 UUID（用于乐观更新去重） */
  uuid?: string
  /**
   * 软中断当前 Agent turn 后再追加消息。
   * true：先调用 SDK query.interrupt() 立即打断正在输出的 turn，再注入消息。
   * false / undefined：排队追加（默认行为，turn 结束后才会被消费）。
   */
  interrupt?: boolean
  /** 用户通过 /skill:xxx 引用的 Skill slug 列表 */
  mentionedSkills?: string[]
  /** 用户通过 #mcp:xxx 引用的 MCP 服务器名称列表 */
  mentionedMcpServers?: string[]
  /** 用户通过 &session:xxx 引用的 Agent 会话 ID 列表 */
  mentionedSessionIds?: string[]
  /** 用户通过 &todo:xxx 引用的 Todo ID 列表 */
  mentionedTodoIds?: string[]
  /** 用户通过 &calendar_event:xxx 引用的日程 ID 列表 */
  mentionedCalendarEventIds?: string[]
}

export interface AgentQueuedMessageControlInput {
  sessionId: string
  messageId: string
}

export interface AgentMoveQueuedMessageInput {
  sessionId: string
  sourceId: string
  targetId: string
  placement: 'before' | 'after'
}

export interface AgentQueuedMessageStatus {
  sessionId: string
  messageId: string
  status: 'started'
  userMessage: string
  rawUserMessage?: string
  startedAt: number
  runGeneration?: number
}

/** 主进程 deferred queue 的可恢复展示快照。输入保持原样，以便 renderer 重载后继续取消、移动或显示。 */
export interface AgentQueuedMessageSnapshot {
  input: AgentDeferredQueueMessageInput
  queuedAt: number
}

// ===== 会话迁移输入 =====

/**
 * 迁移会话到另一个工作区的输入参数
 */
export interface MoveSessionToWorkspaceInput {
  /** 要迁移的会话 ID */
  sessionId: string
  /** 目标工作区 ID */
  targetWorkspaceId: string
}

/** Fork（分叉）会话输入 */
export interface ForkSessionInput {
  /** Mirage 会话 ID */
  sessionId: string
  /** SDK 消息 uuid（截断点，inclusive）。省略时复制全部历史 */
  upToMessageUuid?: string
  /** 目标模型 ID。省略时继承源会话模型；传入时必须属于源会话同一渠道且已启用 */
  modelId?: string
  /** 标记为 Pi `/tree` 探索分支，并持久化其在主线中的来源，供关闭后重新打开。 */
  explorationSourceLabel?: string
}

/** 快照回退输入（同一会话内回退到指定点） */
export interface RewindSessionInput {
  /** Mirage 会话 ID */
  sessionId: string
  /** 回退到哪条 assistant message（inclusive，截断该消息之后的一切） */
  assistantMessageUuid: string
}

/** 快照回退结果 */
export interface RewindSessionResult {
  /** 截断后剩余的消息数 */
  remainingMessages: number
  /** 文件恢复结果（enableFileCheckpointing 启用时可用） */
  fileRewind?: {
    canRewind: boolean
    error?: string
    filesChanged?: string[]
    insertions?: number
    deletions?: number
  }
}

// ===== Agent 流式事件载荷 =====

/**
 * Agent 流式事件（主进程 → 渲染进程推送）
 */
export interface AgentStreamEvent {
  /** 会话 ID */
  sessionId: string
  /** 事件数据（新格式） */
  payload: AgentStreamPayload
  /** @deprecated 兼容旧格式，Phase 2 后移除 */
  event?: AgentEvent
}

export interface AgentActiveSessionSnapshot {
  sessionId: string
  /** 对应当前运行实例的启动时间，用于拒绝陈旧的 renderer 恢复快照。 */
  startedAt: number
  /** 主进程按 session 单调递增的 run 代际；避免 startedAt 同毫秒碰撞。 */
  runGeneration?: number
}

/** Agent 流式错误事件载荷；运行身份用于拒绝迟到错误污染新一轮 UI。 */
export interface AgentStreamErrorPayload {
  sessionId: string
  error: string
  runGeneration?: number
}

/**
 * Agent 流式完成事件载荷（主进程 → 渲染进程）
 * 包含已持久化的消息列表，避免异步重新加载的竞态窗口。
 */
export interface AgentStreamCompletePayload {
  sessionId: string
  /** 触发来源：用于区分顶层会话与父 Agent 委派的子会话完成 */
  triggeredBy?: AgentSendInput['triggeredBy']
  /** 已持久化的完整消息列表 */
  messages?: AgentMessage[]
  /** 是否由用户手动中止 */
  stoppedByUser?: boolean
  /** 本轮流式开始时间戳（用于展示与旧协议兼容）。 */
  startedAt?: number
  /** 主进程按 session 单调递增的 run 代际；完成事件仅能结束同一代运行。 */
  runGeneration?: number
  /** SDK result 消息的 subtype（success / error_max_turns / error_max_budget_usd / error_during_execution 等） */
  resultSubtype?: string
  /** SDK result 消息携带的错误详情（error_during_execution 等场景下的真实错误原因，用于展示具体错误） */
  resultErrors?: string[]
  /** 本轮主体结束但仍有后台任务/定时任务在飞行：UI 进入"空闲可输入"态，等待任务完成自动唤醒 */
  backgroundTasksPending?: boolean
  /** 完成时的最新会话元数据，供 renderer 增量更新列表，避免重新传输全量会话索引。 */
  session?: AgentSessionMeta
}

// ===== 文件浏览器 =====

/** 文件/目录条目（用于文件浏览器树形视图） */
export interface FileEntry {
  /** 文件/目录名称 */
  name: string
  /** 完整路径 */
  path: string
  /** 是否为目录 */
  isDirectory: boolean
  /** 文件大小（字节）。目录为空 */
  size?: number
  /** 子条目（懒加载，仅目录展开时填充） */
  children?: FileEntry[]
}

/** 文件索引条目（用于 @ 引用搜索） */
export interface FileIndexEntry {
  /** 文件/目录名称 */
  name: string
  /** 相对于工作区的路径 */
  path: string
  /** 条目类型 */
  type: 'file' | 'dir'
  /** 来源：会话文件或工作区文件 */
  source: 'session' | 'workspace'
}

/** 文件搜索结果 */
export interface FileSearchResult {
  entries: FileIndexEntry[]
  total: number
  /** 会话文件条目（来自 session 工作目录） */
  sessionEntries: FileIndexEntry[]
  /** 工作区文件条目（来自 workspace files + 附加目录） */
  workspaceEntries: FileIndexEntry[]
}

// ===== Agent 附件 =====

/** Agent 待发送文件（UI 侧暂存） */
export interface AgentPendingFile {
  id: string
  filename: string
  size: number
  mediaType: string
  /** 图片预览 URL（blob/data URL） */
  previewUrl?: string
  /** 文件原始路径（从侧面板添加时设置，发送时跳过复制直接引用） */
  sourcePath?: string
  /**
   * 标记 sourcePath 指向的是剪贴板临时预览文件（os.tmpdir）。
   * 这类文件可能被系统清理，发送时需读取其最新内容拷贝进 session 目录，
   * 而非像侧面板真实文件那样原地引用。
   */
  isClipboardDraft?: boolean
}

/** Agent 文件保存到 session 的输入 */
export interface AgentSaveFilesInput {
  workspaceSlug: string
  sessionId: string
  files: Array<{ filename: string; data: string }>
}

/** Agent 已保存文件信息 */
export interface AgentSavedFile {
  filename: string
  targetPath: string
}

/** Agent 文件保存到工作区文件目录的输入 */
export interface AgentSaveWorkspaceFilesInput {
  workspaceSlug: string
  files: Array<{ filename: string; data: string }>
}

/** 附加/分离目录的输入参数 */
export interface AgentAttachDirectoryInput {
  /** 会话 ID */
  sessionId: string
  /** 目录的绝对路径 */
  directoryPath: string
}

/** 附加/分离文件的输入参数 */
export interface AgentAttachFileInput {
  /** 会话 ID */
  sessionId: string
  /** 文件的绝对路径 */
  filePath: string
}

/** 工作区级附加/分离目录的输入参数 */
export interface WorkspaceAttachDirectoryInput {
  /** 工作区 slug */
  workspaceSlug: string
  /** 目录的绝对路径 */
  directoryPath: string
}

/** 工作区级附加/分离文件的输入参数 */
export interface WorkspaceAttachFileInput {
  /** 工作区 slug */
  workspaceSlug: string
  /** 文件的绝对路径 */
  filePath: string
}

/** Worktree 仓库配置 */
export interface WorkspaceWorktreeRepo {
  /** 显示名称 */
  name: string
  /** 主仓库绝对路径 */
  repoPath: string
  /** Worktree 存放目录绝对路径 */
  worktreesPath: string
  /** 优先级（数字越小越优先） */
  priority?: number
}

// ===== AskUserQuestion 交互式问答类型 =====

/** AskUserQuestion 工具的选项定义 */
export interface AskUserQuestionOption {
  /** 选项显示文本 */
  label: string
  /** 选项说明 */
  description?: string
  /** 选项预览内容（聚焦时展示，支持 Markdown） */
  preview?: string
}

/** AskUserQuestion 工具的问题定义 */
export interface AskUserQuestion {
  /** 问题内容 */
  question: string
  /** 短标签（chip 显示） */
  header?: string
  /** 可选项列表 */
  options: AskUserQuestionOption[]
  /** 是否支持多选 */
  multiSelect?: boolean
}

/** AskUser 请求（主进程 → 渲染进程） */
export interface AskUserRequest {
  /** 请求唯一 ID */
  requestId: string
  /** 会话 ID */
  sessionId: string
  /** 问题列表 */
  questions: AskUserQuestion[]
  /** 工具原始输入（用于构建 updatedInput） */
  toolInput: Record<string, unknown>
}

/** AskUser 响应（渲染进程 → 主进程） */
export interface AskUserResponse {
  /** 请求 ID */
  requestId: string
  /** 用户答案（问题文本 → 答案文本，与 SDK 约定一致） */
  answers: Record<string, string>
}

// ===== ExitPlanMode 计划审批类型 =====

/** ExitPlanMode SDK 工具输入中的 allowedPrompts 项 */
export interface ExitPlanAllowedPrompt {
  /** 工具名称（目前仅 "Bash"） */
  tool: 'Bash'
  /** 语义化的操作描述（如 "run tests"、"install dependencies"） */
  prompt: string
}

/** 经主进程校验的计划 Markdown 工件，用于审批时的只读预览。 */
export interface ExitPlanDocument {
  /** 计划文件的规范化绝对路径；必须位于当前会话的 plan/ 目录。 */
  filePath: string
  /** 供右侧预览 Tab 展示的文件名。 */
  displayName: string
  /** 提交审批时的内容哈希；批准前若文件变化则要求重新提交。 */
  contentHash: string
}

/** ExitPlanMode 请求（主进程 → 渲染进程） */
export interface ExitPlanModeRequest {
  /** 请求唯一 ID */
  requestId: string
  /** 会话 ID */
  sessionId: string
  /** SDK 工具原始输入 */
  toolInput: Record<string, unknown>
  /** 解析后的 allowedPrompts 列表 */
  allowedPrompts: ExitPlanAllowedPrompt[]
  /** 本次待审批的计划文档；未提供或校验失败时省略。 */
  planDocument?: ExitPlanDocument
}

/** ExitPlanMode 用户选择行为 */
export type ExitPlanModeAction = 'approve_bypass' | 'deny' | 'feedback'

/** ExitPlanMode 响应（渲染进程 → 主进程） */
export interface ExitPlanModeResponse {
  /** 请求 ID */
  requestId: string
  /** 用户选择的行为 */
  action: ExitPlanModeAction
  /** 用户反馈内容（action 为 feedback 时有值） */
  feedback?: string
}

// ===== 权限系统类型 =====

/** 当前 Mirage 支持的权限模式，值直接映射 SDK 原生 permissionMode */
export const PROMA_PERMISSION_MODES = ['bypassPermissions', 'plan'] as const

export type PromaPermissionMode = typeof PROMA_PERMISSION_MODES[number]

export const PROMA_DEFAULT_PERMISSION_MODE: PromaPermissionMode = 'bypassPermissions'

export interface PromaPermissionModeConfig {
  /** 对应 Claude Agent SDK 的 permissionMode */
  sdkMode: PromaPermissionMode
  label: string
  description: string
}

/** Mirage 权限模式的单一配置来源 */
export const PROMA_PERMISSION_MODE_CONFIG = {
  bypassPermissions: {
    sdkMode: 'bypassPermissions',
    label: '完全自动',
    description: '所有工具调用自动允许',
  },
  plan: {
    sdkMode: 'plan',
    label: '计划模式',
    description: '仅规划不执行，查看工具使用计划',
  },
} as const satisfies Record<PromaPermissionMode, PromaPermissionModeConfig>

/** 权限模式定义顺序（用于循环切换） */
export const PROMA_PERMISSION_MODE_ORDER: readonly PromaPermissionMode[] = PROMA_PERMISSION_MODES

export function isPromaPermissionMode(mode: string): mode is PromaPermissionMode {
  return (PROMA_PERMISSION_MODES as readonly string[]).includes(mode)
}

/** 规范化权限模式：历史 auto 或其它非法值统一回到默认完全自动模式 */
export function migratePermissionMode(mode: string): PromaPermissionMode {
  if (isPromaPermissionMode(mode)) return mode
  return PROMA_DEFAULT_PERMISSION_MODE
}

// ===== 对话模式（Build / 计划模式 / 目标模式） =====

/**
 * 对话模式：决定注入哪些模式专属指令，并派生出权限模式。
 * 界面文案固定为 Build / 计划模式 / 目标模式，不出现 Plan / Goal 字样。
 */
export const PROMA_CHAT_MODES = ['build', 'plan', 'goal', 'fusion'] as const

export type PromaChatMode = typeof PROMA_CHAT_MODES[number]

export const PROMA_DEFAULT_CHAT_MODE: PromaChatMode = 'build'

export interface PromaChatModeConfig {
  /** 分段控件与 Tooltip 主标题 */
  label: string
  /** Tooltip 说明 */
  description: string
  /** 该模式派生出的权限模式 */
  permissionMode: PromaPermissionMode
}

/** 对话模式的单一配置来源 */
export const PROMA_CHAT_MODE_CONFIG = {
  build: {
    label: 'Build',
    description: '默认模式，不注入额外模式指令',
    permissionMode: 'bypassPermissions',
  },
  plan: {
    label: '计划模式',
    description: '只调研和规划，产出计划文件，批准后才动手',
    permissionMode: 'plan',
  },
  goal: {
    label: '目标模式',
    description: '围绕钉住的目标持续推进，超出轮次或连续无进展时停下问你',
    permissionMode: 'bypassPermissions',
  },
  fusion: {
    label: 'Fusion',
    description: '主模型理解需求并与你沟通，具体工作派给子 Agent，收齐后用自己的话汇报',
    permissionMode: 'bypassPermissions',
  },
} as const satisfies Record<PromaChatMode, PromaChatModeConfig>

/** 分段控件的固定展示顺序 */
export const PROMA_CHAT_MODE_ORDER: readonly PromaChatMode[] = PROMA_CHAT_MODES

export function isPromaChatMode(mode: string): mode is PromaChatMode {
  return (PROMA_CHAT_MODES as readonly string[]).includes(mode)
}

/**
 * 规范化磁盘上的对话模式
 *
 * 第二参是旧版循环按钮留下的 `permissionMode`：改版前没有 chatMode 字段，
 * 停在计划模式的旧会话只有 `permissionMode: 'plan'` 这一条证据。不看它就会把
 * 用户留在计划模式里的会话悄悄变成 Build，下一条消息直接开始改文件。
 * 目标模式是本次新增的，旧数据里不存在对应状态，因此只回看 plan。
 */
export function migrateChatMode(
  mode: string | undefined,
  legacyPermissionMode?: string,
): PromaChatMode {
  if (mode && isPromaChatMode(mode)) return mode
  return legacyPermissionMode === 'plan' ? 'plan' : PROMA_DEFAULT_CHAT_MODE
}

/** 对话模式 → 权限模式 */
export function permissionModeForChatMode(mode: PromaChatMode): PromaPermissionMode {
  return PROMA_CHAT_MODE_CONFIG[mode].permissionMode
}

/** 危险等级 */
export type DangerLevel = 'safe' | 'normal' | 'dangerous'

/** 权限请求（主进程 → 渲染进程） */
export interface PermissionRequest {
  /** 请求唯一 ID */
  requestId: string
  /** 会话 ID */
  sessionId: string
  /** 工具名称 */
  toolName: string
  /** 工具输入参数 */
  toolInput: Record<string, unknown>
  /** 操作描述（人类可读，Mirage 生成） */
  description: string
  /** 具体命令（Bash 工具时有值��� */
  command?: string
  /** 危险等级 */
  dangerLevel: DangerLevel
  /** 是否允许用户把批准记为当前会话白名单；破坏性操作必须逐次确认。 */
  allowAlways?: boolean
  /** SDK 提供的原因说明 */
  decisionReason?: string
  /** SDK 提供的原因分类，如 classifier / safetyCheck / rule */
  decisionReasonType?: string
  /** SDK auto safety check 是否允许交给 classifier 审批 */
  classifierApprovable?: boolean
  /** SDK 提供的工具显示名称，如 "Write" */
  sdkDisplayName?: string
  /** SDK 提供的操作标题，如 "Write to /path/to/file.ts" */
  sdkTitle?: string
  /** SDK 提供的详细描述，如 "Claude wants to write 200 lines to /path/to/file.ts" */
  sdkDescription?: string
}

/** 权限响应（渲染进程 → 主进程） */
export interface PermissionResponse {
  requestId: string
  behavior: 'allow' | 'deny'
  /** 是否记住选择（加入会话白名单） */
  alwaysAllow: boolean
}

// ===== IPC 通道常量 =====

/**
 * Agent 相关 IPC 通道常量
 */
export const AGENT_IPC_CHANNELS = {
  // 会话管理
  /** 获取会话列表 */
  LIST_SESSIONS: 'agent:list-sessions',
  /** 获取未归档会话列表，供左侧 active 视图使用 */
  LIST_ACTIVE_SESSIONS: 'agent:list-active-sessions',
  /** 获取归档会话列表，进入归档视图时按需调用 */
  LIST_ARCHIVED_SESSIONS: 'agent:list-archived-sessions',
  /** 获取归档会话数量，不返回归档元数据 */
  COUNT_ARCHIVED_SESSIONS: 'agent:count-archived-sessions',
  /** 创建会话 */
  CREATE_SESSION: 'agent:create-session',
  /** 获取当前主进程仍在执行的 Agent 会话快照 */
  ACTIVE_SESSIONS_SNAPSHOT: 'agent:active-sessions-snapshot',
  /** 获取指定会话中仍由主进程持有的 deferred queue 快照。 */
  GET_QUEUED_MESSAGES: 'agent:get-queued-messages',
  /** 获取会话 SDKMessage（Phase 4 新格式） */
  GET_SDK_MESSAGES: 'agent:get-sdk-messages',
  /** 更新会话标题 */
  UPDATE_TITLE: 'agent:update-title',
  /** 更新会话模型选择 */
  UPDATE_SESSION_MODEL: 'agent:update-session-model',
  /** 选择或清除当前会话的活动 worktree */
  SET_ACTIVE_WORKTREE: 'agent:set-active-worktree',
  /** 主进程通知 Renderer：Agent 主动切换了会话的活动 worktree */
  ACTIVE_WORKTREE_UPDATED: 'agent:active-worktree-updated',
  /** 删除会话 */
  DELETE_SESSION: 'agent:delete-session',
  /** 迁移 Chat 对话记录到 Agent 会话 */
  MIGRATE_CHAT_TO_AGENT: 'agent:migrate-chat-to-agent',
  /** 切换会话置顶状态 */
  TOGGLE_PIN: 'agent:toggle-pin',
  /** 切换会话星标状态 */
  TOGGLE_STAR: 'agent:toggle-star',
  /** 清除会话完成状态（兼容清除旧版 manualWorking）。channel 值保留旧名以兼容已缓存的 preload */
  CLEAR_COMPLETION_STATE: 'agent:confirm-working-done',
  /** 切换会话归档状态 */
  TOGGLE_ARCHIVE: 'agent:toggle-archive',
  /** 搜索会话消息内容 */
  SEARCH_MESSAGES: 'agent:search-messages',
  /** 搜索当前工作区可引用的 Agent 会话 */
  SEARCH_SESSION_REFERENCES: 'agent:search-session-references',
  /** 迁移会话到另一个工作区 */
  MOVE_SESSION_TO_WORKSPACE: 'agent:move-session-to-workspace',
  /** 分叉会话（从指定消息处创建新会话） */
  FORK_SESSION: 'agent:fork-session',
  /** 快照回退（同一会话内回退到指定点，恢复文件 + 截断对话） */
  REWIND_SESSION: 'agent:rewind-session',

  // 工作区管理
  /** 获取工作区列表 */
  LIST_WORKSPACES: 'agent:list-workspaces',
  /** 创建工作区 */
  CREATE_WORKSPACE: 'agent:create-workspace',
  /** 创建项目及其首个 Agent 会话 */
  CREATE_PROJECT: 'agent:create-project',
  /** 更新工作区 */
  UPDATE_WORKSPACE: 'agent:update-workspace',
  SET_WORKSPACE_EXTERNAL_CONFIG_DISABLED: 'agent:set-workspace-external-config-disabled',
  /** 为本地项目重新选择已有项目根目录 */
  RELINK_WORKSPACE_PROJECT_ROOT: 'agent:relink-workspace-project-root',
  /** 在丢失的本地项目原路径重新创建空目录 */
  RESTORE_WORKSPACE_PROJECT_ROOT: 'agent:restore-workspace-project-root',
  /** 删除工作区 */
  DELETE_WORKSPACE: 'agent:delete-workspace',
  /** 重排工作区顺序 */
  REORDER_WORKSPACES: 'agent:reorder-workspaces',

  // 标题生成
  /** 生成 Agent 会话标题 */
  GENERATE_TITLE: 'agent:generate-title',

  // 消息发送
  /** 发送消息（触发 Agent 流式响应） */
  SEND_MESSAGE: 'agent:send-message',
  /** 中止 Agent 执行 */
  STOP_AGENT: 'agent:stop',

  // Pi 受管浏览器（网页内容与 CDP 仅驻留主进程）
  OPEN_BROWSER: 'agent:open-browser',
  OPEN_BROWSER_PREVIEW: 'agent:open-browser-preview',
  LIST_BROWSER_TABS: 'agent:list-browser-tabs',
  CREATE_BROWSER_TAB: 'agent:create-browser-tab',
  SELECT_BROWSER_TAB: 'agent:select-browser-tab',
  CLOSE_BROWSER_TAB: 'agent:close-browser-tab',
  GET_BROWSER_STATE: 'agent:get-browser-state',
  SET_BROWSER_LAYOUT: 'agent:set-browser-layout',
  MINIMIZE_BROWSER: 'agent:minimize-browser',
  NAVIGATE_BROWSER: 'agent:navigate-browser',
  GO_BACK_BROWSER: 'agent:go-back-browser',
  GO_FORWARD_BROWSER: 'agent:go-forward-browser',
  RELOAD_BROWSER: 'agent:reload-browser',
  FIND_IN_BROWSER_PAGE: 'agent:find-in-browser-page',
  CHANGE_BROWSER_PAGE_ZOOM: 'agent:change-browser-page-zoom',
  COPY_BROWSER_PAGE_SCREENSHOT: 'agent:copy-browser-page-screenshot',
  CAPTURE_BROWSER_REVIEW: 'agent:capture-browser-review',
  REVEAL_BROWSER_REVIEW: 'agent:reveal-browser-review',
  SET_BROWSER_ELEMENT_PICK: 'agent:set-browser-element-pick',
  BROWSER_ELEMENT_PICK_CHANGED: 'agent:browser-element-pick-changed',
  CLOSE_BROWSER: 'agent:close-browser',
  BROWSER_STATE_CHANGED: 'agent:browser-state-changed',
  BROWSER_TAB_FOCUSED: 'agent:browser-tab-focused',

  // 工作区能力（MCP + Skill）
  /** 获取工作区能力摘要 */
  GET_CAPABILITIES: 'agent:get-capabilities',
  /** 获取工作区 MCP 配置 */
  GET_MCP_CONFIG: 'agent:get-mcp-config',
  /** 保存工作区 MCP 配置 */
  SAVE_MCP_CONFIG: 'agent:save-mcp-config',
  /** 原子删除单个 MCP，保留其他条目的当前状态。 */
  DELETE_MCP: 'agent:delete-mcp',
  /** 刷新并持久化工作区 MCP 真实连接状态 */
  REFRESH_MCP_CONNECTIONS: 'agent:refresh-mcp-connections',
  /** 原子切换 MCP 启用状态，并在启用时条件持久化真实验证结果。 */
  SET_MCP_ENABLED_AND_VALIDATE: 'agent:set-mcp-enabled-and-validate',
  /** 原子新增 MCP，并在初始启用时条件持久化真实验证结果。 */
  INSTALL_MCP_AND_VALIDATE: 'agent:install-mcp-and-validate',
  /** 启动远程 MCP 的 OAuth PKCE 授权 */
  START_MCP_OAUTH: 'agent:start-mcp-oauth',
  /** 将 OAuth client secret 加密保存到系统 Keychain。 */
  SAVE_MCP_OAUTH_CLIENT_SECRET: 'agent:save-mcp-oauth-client-secret',
  /** 安全保存远程 MCP 的静态 API Key / Token */
  SAVE_MCP_API_KEY: 'agent:save-mcp-api-key',
  /** 删除工作区 MCP 对应的系统安全凭据，不返回任何凭据。 */
  DELETE_MCP_CREDENTIAL: 'agent:delete-mcp-credential',
  /** 查询本机 CLI 集成是否已完成官方配置，不返回任何凭据。 */
  GET_CLI_INTEGRATION_STATUSES: 'agent:get-cli-integration-statuses',
  /** 更新 Mirage 对工作区 CLI 集成的启用状态；绝不调用第三方 CLI 登出或撤销授权。 */
  SET_CLI_INTEGRATION_ENABLED: 'agent:set-cli-integration-enabled',
  /** 测试 MCP 服务器连接 */
  TEST_MCP_SERVER: 'agent:test-mcp-server',
  /** 获取工作区 Skill 列表 */
  GET_SKILLS: 'agent:get-skills',
  /** 获取工作区 Skills 目录绝对路径 */
  GET_SKILLS_DIR: 'agent:get-skills-dir',
  /** 使用系统文件管理器打开指定工作区 Skill 的实际目录 */
  OPEN_SKILL_FOLDER: 'agent:open-skill-folder',
  /** 删除工作区 Skill */
  DELETE_SKILL: 'agent:delete-skill',
  /** 切换工作区 Skill 启用/禁用 */
  TOGGLE_SKILL: 'agent:toggle-skill',
  /** 获取其他工作区的 Skill 列表 */
  GET_OTHER_WORKSPACE_SKILLS: 'agent:get-other-workspace-skills',
  /** 获取默认 Skills 的 slug 列表（来自 ~/.proma/default-skills/） */
  GET_DEFAULT_SKILL_SLUGS: 'agent:get-default-skill-slugs',
  /** 从其他工作区导入 Skill 到当前工作区 */
  IMPORT_SKILL_FROM_WORKSPACE: 'agent:import-skill-from-workspace',
  /** 从其他工作区批量导入多个 Skill 到当前工作区 */
  BATCH_IMPORT_SKILLS_FROM_WORKSPACES: 'agent:batch-import-skills-from-workspaces',
  /** 从源工作区同步更新已导入的 Skill */
  UPDATE_SKILL_FROM_SOURCE: 'agent:update-skill-from-source',
  /** 读取 SKILL.md 全文内容 */
  READ_SKILL_CONTENT: 'agent:read-skill-content',
  /** 写入 SKILL.md 全文内容 */
  WRITE_SKILL_CONTENT: 'agent:write-skill-content',
  /** 列出 Skill 目录下的子文件树（不含 SKILL.md） */
  LIST_SKILL_FILES: 'agent:list-skill-files',
  /** 读取 Skill 目录下的子文件内容 */
  READ_SKILL_FILE: 'agent:read-skill-file',
  /** 写入 Skill 目录下的子文件内容 */
  WRITE_SKILL_FILE: 'agent:write-skill-file',
  /** 在 Skill 目录下创建文件或目录 */
  CREATE_SKILL_ENTRY: 'agent:create-skill-entry',
  /** 删除 Skill 目录下的文件或目录 */
  DELETE_SKILL_ENTRY: 'agent:delete-skill-entry',
  /** 重命名/移动 Skill 目录下的文件或目录 */
  RENAME_SKILL_ENTRY: 'agent:rename-skill-entry',
  /** 获取工作区记忆摘要 */
  GET_WORKSPACE_MEMORY_SUMMARY: 'agent:get-workspace-memory-summary',
  /** 读取工作区 AGENTS.md */
  READ_WORKSPACE_AGENTS_MD: 'agent:read-workspace-agents-md',
  /** 写入工作区 AGENTS.md */
  WRITE_WORKSPACE_AGENTS_MD: 'agent:write-workspace-agents-md',
  /** 列出工作区长期记忆文件树 */
  LIST_WORKSPACE_AUTO_MEMORY_FILES: 'agent:list-workspace-auto-memory-files',
  /** 读取工作区长期记忆文件 */
  READ_WORKSPACE_AUTO_MEMORY_FILE: 'agent:read-workspace-auto-memory-file',
  /** 写入工作区长期记忆文件 */
  WRITE_WORKSPACE_AUTO_MEMORY_FILE: 'agent:write-workspace-auto-memory-file',
  /** 打开或聚焦当前 workspace 的独立 Memory 编辑窗口。 */
  OPEN_WORKSPACE_MEMORY_WINDOW: 'agent:open-workspace-memory-window',
  /** 主进程要求已打开的独立 Memory 窗口定位到指定文件。 */
  WORKSPACE_MEMORY_WINDOW_OPEN_FILE: 'agent:workspace-memory-window-open-file',
  /** 独立记忆窗口请求 renderer 决定是否关闭未保存编辑。 */
  WORKSPACE_MEMORY_WINDOW_CLOSE_REQUESTED: 'agent:workspace-memory-window-close-requested',
  /** renderer 已确认可丢弃或保存后关闭独立记忆窗口。 */
  CONFIRM_WORKSPACE_MEMORY_WINDOW_CLOSE: 'agent:confirm-workspace-memory-window-close',
  /** 独立记忆窗口 renderer 已完成 close 协调初始化。 */
  WORKSPACE_MEMORY_WINDOW_READY: 'agent:workspace-memory-window-ready',
  /** 开始/结束当前 renderer 对 workspace memory/ 的本地文件变化订阅。 */
  START_WORKSPACE_MEMORY_WATCH: 'agent:start-workspace-memory-watch',
  STOP_WORKSPACE_MEMORY_WATCH: 'agent:stop-workspace-memory-watch',
  /** 当前 workspace memory/ 文件发生变化。 */
  WORKSPACE_MEMORY_FILE_CHANGED: 'agent:workspace-memory-file-changed',
  APPROVE_WORKSPACE_PROJECT_KNOWLEDGE_MAINTENANCE: 'agent:approve-workspace-project-knowledge-maintenance',

  // 流式事件（主进程 → 渲染进程推送）
  /** Agent 流式事件 */
  STREAM_EVENT: 'agent:stream:event',
  /** Agent 流式完成 */
  STREAM_COMPLETE: 'agent:stream:complete',
  /** Agent 流式错误 */
  STREAM_ERROR: 'agent:stream:error',
  /** renderer 报告主窗口内全部可见 Agent 会话，用于流式优先级。 */
  SET_VISIBLE_STREAM_SESSION: 'agent:set-visible-stream-session',

  // 附件
  /** 保存文件到 Agent session 工作目录 */
  SAVE_FILES_TO_SESSION: 'agent:save-files-to-session',
  /** 保存文件到工作区文件目录 */
  SAVE_FILES_TO_WORKSPACE: 'agent:save-files-to-workspace',
  /** 获取工作区文件目录路径 */
  GET_WORKSPACE_FILES_PATH: 'agent:get-workspace-files-path',
  /** 打开文件夹选择对话框 */
  OPEN_FOLDER_DIALOG: 'agent:open-folder-dialog',
  /** 打开支持文件与文件夹混合选择的 Composer 对话框 */
  OPEN_FILE_OR_FOLDER_DIALOG: 'agent:open-file-or-folder-dialog',
  /** 附加外部目录到 Agent 会话 */
  ATTACH_DIRECTORY: 'agent:attach-directory',
  /** 移除会话的附加目录 */
  DETACH_DIRECTORY: 'agent:detach-directory',
  /** 附加外部文件到 Agent 会话 */
  ATTACH_FILE: 'agent:attach-file',
  /** 移除会话的附加文件 */
  DETACH_FILE: 'agent:detach-file',
  /** 附加外部目录到工作区（所有会话共享） */
  ATTACH_WORKSPACE_DIRECTORY: 'agent:attach-workspace-directory',
  /** 移除工作区的附加目录 */
  DETACH_WORKSPACE_DIRECTORY: 'agent:detach-workspace-directory',
  /** 附加外部文件到工作区（所有会话共享） */
  ATTACH_WORKSPACE_FILE: 'agent:attach-workspace-file',
  /** 移除工作区的附加文件 */
  DETACH_WORKSPACE_FILE: 'agent:detach-workspace-file',
  /** 获取工作区附加目录列表 */
  GET_WORKSPACE_DIRECTORIES: 'agent:get-workspace-directories',
  /** 获取工作区附加文件列表 */
  GET_WORKSPACE_ATTACHED_FILES: 'agent:get-workspace-attached-files',
  /** 获取工作区 worktree 仓库配置列表 */
  GET_WORKTREE_REPOS: 'agent:get-worktree-repos',
  /** 添加 worktree 仓库到工作区配置 */
  ADD_WORKTREE_REPO: 'agent:add-worktree-repo',
  /** 从工作区配置移除 worktree 仓库 */
  REMOVE_WORKTREE_REPO: 'agent:remove-worktree-repo',

  // 文件系统操作
  /** 获取 session 工作路径 */
  GET_SESSION_PATH: 'agent:get-session-path',
  /** 列出目录内容 */
  LIST_DIRECTORY: 'agent:list-directory',
  /** 删除文件/空目录 */
  DELETE_FILE: 'agent:delete-file',
  /** 用系统默认应用打开文件 */
  OPEN_FILE: 'agent:open-file',
  /** 在系统文件管理器中显示文件 */
  SHOW_IN_FOLDER: 'agent:show-in-folder',
  /** 使用系统终端打开文件夹 */
  OPEN_FOLDER_IN_TERMINAL: 'agent:open-folder-in-terminal',
  /** 重命名文件/目录 */
  RENAME_FILE: 'agent:rename-file',
  /** 移动文件/目录到目标目录 */
  MOVE_FILE: 'agent:move-file',
  /** 列出附加目录内容（无工作区路径限制） */
  LIST_ATTACHED_DIRECTORY: 'agent:list-attached-directory',
  /** 在文件管理器中显示附加目录文件（无工作区路径限制） */
  SHOW_ATTACHED_IN_FOLDER: 'agent:show-attached-in-folder',
  /** 重命名附加目录文件/目录（无工作区路径限制） */
  RENAME_ATTACHED_FILE: 'agent:rename-attached-file',
  /** 移动附加目录文件/目录（无工作区路径限制） */
  MOVE_ATTACHED_FILE: 'agent:move-attached-file',
  /** 检查路径类型（文件 or 目录），用于拖拽检测 */
  CHECK_PATHS_TYPE: 'agent:check-paths-type',
  /** 读取附加目录文件内容为 base64（限制在已附加目录范围内，用于侧面板添加到聊天） */
  READ_ATTACHED_FILE: 'agent:read-attached-file',
  /** 搜索工作区文件（用于 @ 引用） */
  SEARCH_WORKSPACE_FILES: 'agent:search-workspace-files',
  /** 将文本内容写入临时预览文件并返回绝对路径 */
  WRITE_CLIPBOARD_PREVIEW: 'agent:write-clipboard-preview',

  // 标题自动生成通知（主进程 → 渲染进程推送）
  /** 标题已更新（首次对话完成后自动生成） */
  TITLE_UPDATED: 'agent:title-updated',

  // 工作区配置变化通知（主进程 → 渲染进程推送）
  /** 工作区能力变化（MCP/Skills 文件监听触发） */
  CAPABILITIES_CHANGED: 'agent:capabilities-changed',
  /** 工作区文件变化（session 目录文件监听触发，用于文件浏览器刷新） */
  WORKSPACE_FILES_CHANGED: 'agent:workspace-files-changed',

  // 权限系统
  /** 权限响应（渲染进程 → 主进程） */
  PERMISSION_RESPOND: 'agent:permission:respond',
  /** 热切换指定会话的权限模式（运行中生效，不广播到其他会话） */
  UPDATE_SESSION_PERMISSION_MODE: 'agent:update-session-permission-mode',
  /** 热切换指定会话的对话模式（Build / 计划模式 / 目标模式） */
  UPDATE_SESSION_CHAT_MODE: 'agent:update-session-chat-mode',
  /** 读取 Skill 调用次数排行榜 */
  GET_SKILL_USAGE_RANKING: 'agent:get-skill-usage-ranking',
  /** 用户手动变更会话目标状态（横幅上的完成 / 清除按钮） */
  UPDATE_SESSION_GOAL: 'agent:update-session-goal',
  /** 读取单个会话的累计 token 用量 */
  GET_SESSION_TOKEN_USAGE: 'agent:get-session-token-usage',
  GET_TOKEN_USAGE_OVERVIEW: 'agent:get-token-usage-overview',
  GET_TOKEN_USAGE_REPORT: 'agent:get-token-usage-report',
  SET_TOKEN_MODEL_PRICE: 'agent:set-token-model-price',
  /** 读取分档（全局 / 项目 / 工作区）的 Skills 清单 */
  GET_LAYERED_SKILLS: 'agent:get-layered-skills',
  SET_LAYERED_SKILL_ENABLED: 'agent:set-layered-skill-enabled',
  LIST_SCOPED_KNOWLEDGE: 'agent:list-scoped-knowledge',
  READ_SCOPED_KNOWLEDGE: 'agent:read-scoped-knowledge',
  WRITE_SCOPED_KNOWLEDGE: 'agent:write-scoped-knowledge',
  /** 仅按主进程确认的全局或当前项目来源读取 SKILL.md，详情页只读 */
  READ_LAYERED_SKILL_CONTENT: 'agent:read-layered-skill-content',
  LIST_LAYERED_SKILL_FILES: 'agent:list-layered-skill-files',
  READ_LAYERED_SKILL_FILE: 'agent:read-layered-skill-file',
  OPEN_LAYERED_SKILL_FOLDER: 'agent:open-layered-skill-folder',
  REVEAL_SCOPED_KNOWLEDGE: 'agent:reveal-scoped-knowledge',
  /** 读取分档（Mirage 内置 / 全局 / 项目 / 工作区）的 MCP 来源清单 */
  GET_LAYERED_MCP: 'agent:get-layered-mcp',
  /** 授权或撤销读取某个项目根下的 .proma 配置（打开新项目时的单次确认） */
  SET_PROJECT_CONFIG_AUTHORIZATION: 'agent:set-project-config-authorization',
  /** 一键引入：把全局配置复制进指定项目 */
  IMPORT_GLOBAL_CONFIG_TO_PROJECT: 'agent:import-global-config-to-project',
  /** 切换指定会话的 Agent runtime（下一轮生效，跨 runtime 时清空 SDK resume ID） */
  /** 切换指定会话的 ChatGPT Codex Fast Mode（下一轮 Pi 请求生效） */
  UPDATE_SESSION_CODEX_FAST_MODE: 'agent:update-session-codex-fast-mode',
  UPDATE_SESSION_ULTRA_MODE: 'agent:update-session-ultra-mode',
  UPDATE_SESSION_THINKING_SELECTION: 'agent:update-session-thinking-selection',
  UPDATE_SESSION_FUSION_WORKER: 'agent:update-session-fusion-worker',
  /** 查询 Pi catalog 或专属 profile 支持的会话级推理档位 */
  GET_PI_REASONING_CAPABILITY: 'agent:get-pi-reasoning-capability',
  /** 更新指定会话的推理深度（下一轮 Pi 请求生效） */
  UPDATE_SESSION_REASONING_LEVEL: 'agent:update-session-reasoning-level',

  // AskUserQuestion 交互式问答
  /** AskUser 响应（渲染进程 → 主进程） */
  ASK_USER_RESPOND: 'agent:ask-user:respond',

  // ExitPlanMode 计划审批
  /** ExitPlanMode 响应（渲染进程 → 主进程） */
  EXIT_PLAN_MODE_RESPOND: 'agent:exit-plan-mode:respond',

  // 队列消息（Agent 运行中排队发送）
  /** 流式追加发送消息 */
  QUEUE_MESSAGE: 'agent:queue-message',
  /** 原子提交消息：注入当前运行或交由主进程 deferred queue。 */
  SUBMIT_OR_ENQUEUE_MESSAGE: 'agent:submit-or-enqueue-message',
  /** 排队发送消息（兼容旧调用；主进程 deferred queue） */
  ENQUEUE_QUEUED_MESSAGE: 'agent:enqueue-queued-message',
  /** 取消队列消息 */
  CANCEL_QUEUED_MESSAGE: 'agent:cancel-queued-message',
  /** 调整队列顺序 */
  MOVE_QUEUED_MESSAGE: 'agent:move-queued-message',
  /** 提升队列消息为立即发送 */
  PROMOTE_QUEUED_MESSAGE: 'agent:promote-queued-message',
  /** 队列消息状态变更通知（主进程 → 渲染进程推送） */
  QUEUED_MESSAGE_STATUS: 'agent:queued-message-status',

  // 待处理请求恢复（渲染进程重载后查询主进程状态）
  /** 获取所有待处理的交互请求快照 */
  GET_PENDING_REQUESTS: 'agent:get-pending-requests',
} as const

/**
 * 待处理交互请求快照（用于渲染进程重载后恢复状态）
 */
export interface PendingRequestsSnapshot {
  /** 待处理的权限请求 */
  permissions: PermissionRequest[]
  /** 待处理的 AskUser 请求 */
  askUsers: AskUserRequest[]
  /** 待处理的 ExitPlanMode 请求 */
  exitPlans: ExitPlanModeRequest[]
}
