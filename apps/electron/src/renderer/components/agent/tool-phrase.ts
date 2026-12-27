/**
 * 工具语义化短语生成器
 *
 * 将工具名 + 输入参数合成为一句连贯、可读的中文短语，
 * 用于工具活动行的收起态展示和 Loading 态展示。
 */

import { computeDiffStats } from './tool-utils'
import { getGeneratedImageSummary, getViewedImagePath } from './tool-image-preview'

const INTERNAL_TOOL_INPUT_PREFIX = '_'

/** 判断工具输入是否提供了可帮助用户识别本次调用的额外上下文。 */
function hasMeaningfulToolInput(input: Record<string, unknown>): boolean {
  return Object.entries(input).some(([key, value]) => {
    if (key.startsWith(INTERNAL_TOOL_INPUT_PREFIX)) {
      return key === '_intent' && typeof value === 'string' && value.trim().length > 0
    }
    if (typeof value === 'string') return value.trim().length > 0
    if (typeof value === 'number') return Number.isFinite(value)
    if (Array.isArray(value)) return value.length > 0
    return typeof value === 'object' && value !== null
  })
}

/** 去掉常见分隔符后比较名称和描述，兼容 MCP 工具名称格式。 */
function normalizeToolLabel(label: string): string {
  return label.toLocaleLowerCase().replace(/[\s/_.·-]+/g, '')
}

/**
 * 判断工具行是否需要显示工具类型前缀。
 *
 * 没有调用上下文时，名称后的短语只是工具的泛化描述，显示名称只会造成重复。
 */
export function shouldShowToolKindLabel(
  toolName: string,
  input: Record<string, unknown>,
  kindLabel: string,
  phraseLabel: string,
): boolean {
  // MCP 工具的语义化短语已经包含完整的 "SERVER / TOOL" 名称，
  // 再叠加 toolKindLabel 前缀会形成 "名称 · 名称 + 参数" 的重复，直接隐藏前缀。
  if (toolName.startsWith('mcp__')) return false
  if (!hasMeaningfulToolInput(input)) return false
  if (!kindLabel.trim() || !phraseLabel.trim()) return false
  if (normalizeToolLabel(kindLabel) === normalizeToolLabel(phraseLabel)) return false
  return normalizeToolLabel(toolName) !== normalizeToolLabel(phraseLabel)
}

/** 工具短语 */
export interface ToolPhrase {
  /** 完成态/收起态短语，如 "读取 foo.ts 第 10-60 行" */
  label: string
  /** Loading 态短语，如 "正在读取 foo.ts..." */
  loadingLabel: string
  /** 编辑/写入的增删行数统计，独立于 label，便于 UI 单独渲染且不被路径截断 */
  diffStats?: { additions: number; deletions: number }
}

/**
 * 优先使用 Agent 为工具调用提供的短意图。
 * `_intent` 是内部展示元数据；Bash 的 `description` 兼容旧的语义化调用格式。
 */
function getExplicitToolIntent(toolName: string, input: Record<string, unknown>): string | null {
  const intent = input._intent
  if (typeof intent === 'string' && intent.trim()) return truncate(intent.trim(), 96)

  if (toolName === 'Bash' || toolName === 'PowerShell') {
    const description = input.description
    if (typeof description === 'string' && description.trim()) {
      return truncate(description.trim(), 96)
    }
  }

  return null
}

/** 从路径中提取文件名（同时兼容 POSIX `/` 与 Windows `\` 分隔符） */
function filename(path: string): string {
  return path.split(/[/\\]/).pop() || path
}

/**
 * 从 Mirage Skill 入口文件路径中提取 Skill 名称。
 *
 * Pi Agent 以普通 Read 工具加载 Skill，因此需在展示层识别
 * `<workspace>/skills/<skill-name>/SKILL.md`，避免标题只显示泛化的 SKILL.md。
 */
function skillNameFromEntryPath(path: string): string | null {
  const normalizedPath = path.replace(/\\/g, '/')
  const match = normalizedPath.match(/(?:^|\/)skills\/([^/]+)\/SKILL\.md$/i)
  return match?.[1] ?? null
}

/** 截断文本 */
function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + '…' : text
}

/**
 * 根据工具名和输入参数生成语义化短语
 *
 * 返回的 label 应读起来像一个完整动宾短语，无冗余信息。
 */
export function getToolPhrase(toolName: string, input: Record<string, unknown>): ToolPhrase {
  const collaboration = collaborationLabel(toolName, input)
  if (collaboration) return phrase(collaboration)
  const explicitIntent = getExplicitToolIntent(toolName, input)
  if (explicitIntent && toolName !== 'Edit' && toolName !== 'Write') {
    return phrase(explicitIntent)
  }

  switch (toolName) {
    case 'Read': {
      const fp = input.file_path ?? input.filePath
      if (typeof fp === 'string') {
        const skillName = skillNameFromEntryPath(fp)
        if (skillName) return phrase(`读取技能 ${skillName}`)

        const name = filename(fp)
        if (getViewedImagePath(toolName, input)) return phrase(`查看图片 ${name}`)
        const offset = typeof input.offset === 'number' ? input.offset : undefined
        const limit = typeof input.limit === 'number' ? input.limit : undefined
        if (offset !== undefined && limit !== undefined) {
          return phrase(`读取 ${name} 第 ${offset}-${offset + limit} 行`)
        }
        if (offset !== undefined) {
          return phrase(`读取 ${name} 从第 ${offset} 行`)
        }
        return phrase(`读取 ${name}`)
      }
      return phrase('读取文件')
    }

    case 'Edit': {
      const fp = input.file_path ?? input.filePath
      const name = typeof fp === 'string' ? filename(fp) : '文件'
      const diff = computeDiffStats('Edit', input)
      const explicitIntent = getExplicitToolIntent(toolName, input)
      const basePhrase = explicitIntent
        ? phrase(explicitIntent)
        : phrase(`编辑 ${name}`)
      if (diff && (diff.additions > 0 || diff.deletions > 0)) {
        return { ...basePhrase, diffStats: diff }
      }
      return basePhrase
    }

    case 'Write': {
      const fp = input.file_path ?? input.filePath
      const name = typeof fp === 'string' ? filename(fp) : '文件'
      const content = input.content
      const explicitIntent = getExplicitToolIntent(toolName, input)
      const basePhrase = explicitIntent
        ? phrase(explicitIntent)
        : phrase(`写入 ${name}`)
      if (typeof content === 'string' && content.length > 0) {
        const lines = content.split('\n').length
        return { ...basePhrase, diffStats: { additions: lines, deletions: 0 } }
      }
      return basePhrase
    }

    case 'LS': {
      const dir = input.file_path ?? input.path
      return phrase(typeof dir === 'string' && dir.trim() ? `列出 ${dir.trim()}` : '列出目录')
    }

    case 'MultiEdit': {
      const fp = input.file_path ?? input.filePath ?? input.path
      return phrase(typeof fp === 'string' ? `编辑 ${filename(fp)}` : '批量编辑文件')
    }

    case 'PowerShell':
    case 'Bash': {
      const cmd = input.command
      const intent = getExplicitToolIntent(toolName, input)
      if (intent) return phrase(intent)
      if (typeof cmd === 'string') {
        return phrase(`执行 ${truncate(cmd, 80)}`)
      }
      return phrase('执行命令')
    }

    case 'Grep': {
      const pattern = input.pattern
      if (typeof pattern === 'string') {
        const parts = [`搜索内容 /${pattern}/`]
        const path = input.path
        const glob = input.glob
        if (typeof glob === 'string') {
          parts.push(`in ${glob}`)
        } else if (typeof path === 'string') {
          parts.push(`in ${path}`)
        }
        return phrase(parts.join(' '))
      }
      return phrase('搜索内容')
    }

    case 'Glob': {
      const pattern = input.pattern
      if (typeof pattern === 'string') {
        const parts = [`搜索文件 ${pattern}`]
        const path = input.path
        if (typeof path === 'string') {
          parts.push(`in ${path}`)
        }
        return phrase(parts.join(' '))
      }
      return phrase('搜索文件')
    }

    case 'WebFetch': {
      const url = input.url
      if (typeof url === 'string') {
        return phrase(`抓取 ${truncate(url, 60)}`)
      }
      return phrase('抓取网页')
    }

    case 'WebSearch': {
      const query = input.query
      if (typeof query === 'string') {
        return phrase(`搜索 "${truncate(query, 60)}"`)
      }
      return phrase('搜索网页')
    }

    case 'Skill': {
      const skill = input.skill
      if (typeof skill === 'string') {
        return phrase(`使用技能 ${skill}`)
      }
      return phrase('使用技能')
    }

    case 'NotebookEdit': {
      const fp = input.notebook_path
      if (typeof fp === 'string') {
        return phrase(`编辑笔记本 ${filename(fp)}`)
      }
      return phrase('编辑笔记本')
    }

    case 'Task': {
      const desc = input.description ?? input.prompt
      if (typeof desc === 'string') {
        return phrase(`子任务 ${truncate(desc, 80)}`)
      }
      return phrase('子任务')
    }

    case 'Agent': {
      const name = input.name
      const desc = input.description ?? input.prompt
      if (typeof name === 'string' && typeof desc === 'string') {
        return phrase(`Agent ${name} · ${truncate(desc, 60)}`)
      }
      if (typeof desc === 'string') return phrase(`Agent ${truncate(desc, 80)}`)
      if (typeof name === 'string') return phrase(`Agent ${name}`)
      return phrase('Agent')
    }

    case 'TaskCreate': {
      const subject = input.subject
      if (typeof subject === 'string') {
        return phrase(`创建任务 ${truncate(subject, 80)}`)
      }
      return phrase('创建任务')
    }

    case 'TaskUpdate': {
      // TaskUpdate 是自描述工具，label 即完整语义
      const statusMap: Record<string, string> = {
        pending: '待处理',
        in_progress: '进行中',
        completed: '已完成',
        cancelled: '已取消',
        blocked: '已阻塞',
        error: '出错',
        deleted: '已删除',
      }
      const parts: string[] = []
      if (typeof input.taskId === 'string') parts.push(`任务 #${input.taskId}`)
      if (typeof input.status === 'string') parts.push(statusMap[input.status] ?? input.status)
      if (typeof input.subject === 'string') parts.push(truncate(input.subject, 60))
      if (parts.length > 0) return phrase(parts.join(' '))
      return phrase('更新任务')
    }

    case 'TaskGet': {
      const taskId = input.taskId
      if (typeof taskId === 'string') return phrase(`查看任务 #${taskId}`)
      return phrase('查看任务')
    }

    case 'TaskList': {
      return phrase('查看任务列表')
    }

    case 'TodoWrite': {
      const todos = input.todos
      if (Array.isArray(todos)) {
        return phrase(`更新待办 ${todos.length} 项`)
      }
      return phrase('更新待办')
    }

    case 'TodoRead': {
      return phrase('读取待办')
    }

    case 'EnterPlanMode': {
      return phrase('进入计划模式')
    }

    case 'ExitPlanMode': {
      return phrase('退出计划模式')
    }

    case 'GenerateImage': {
      const name = typeof input.filename === 'string' && input.filename.trim() ? input.filename.trim() : undefined
      const prompt = typeof input.prompt === 'string' ? truncate(input.prompt, 40) : undefined
      const verb = typeof input.retryOf === 'string' && input.retryOf.trim() ? '重新生成图片' : '生成图片'
      const subject = name ?? prompt
      return phrase(subject ? `${verb} ${subject}` : verb)
    }

    case 'VisionRelay': {
      const imagePath = getViewedImagePath(toolName, input)
      return phrase(imagePath ? `视觉助手查看 ${filename(imagePath)}` : '视觉助手查看图片')
    }

    case 'generate_image': {
      const prompt = input.prompt
      if (typeof prompt === 'string') return phrase(`生成图片 ${truncate(prompt, 60)}`)
      return phrase('生成图片')
    }

    case 'TaskOutput': {
      const taskId = input.task_id ?? input.taskId
      if (typeof taskId === 'string') return phrase(`获取任务 #${taskId} 输出`)
      return phrase('获取任务输出')
    }

    case 'TaskStop': {
      const taskId = input.task_id ?? input.taskId
      if (typeof taskId === 'string') return phrase(`停止任务 #${taskId}`)
      return phrase('停止任务')
    }

    case 'AskUserQuestion': {
      const questions = input.questions
      if (Array.isArray(questions) && questions.length > 0) {
        const first = questions[0] as Record<string, unknown>
        if (typeof first.question === 'string') {
          return phrase(`询问 ${truncate(first.question, 60)}`)
        }
      }
      return phrase('等待用户输入')
    }

    case 'REPL': {
      const description = input.description
      const code = input.code
      if (typeof description === 'string' && description.trim()) return phrase(`执行 REPL ${truncate(description, 50)}`)
      if (typeof code === 'string') return phrase(`执行 REPL ${truncate(code, 50)}`)
      return phrase('执行 REPL')
    }

    case 'Workflow': {
      const name = input.name
      const scriptPath = input.scriptPath
      if (typeof name === 'string') return phrase(`运行工作流 ${name}`)
      if (typeof scriptPath === 'string') return phrase(`运行工作流 ${filename(scriptPath)}`)
      return phrase('运行工作流')
    }

    case 'ScheduleWakeup': {
      const delaySeconds = input.delaySeconds
      const reason = input.reason
      if (typeof delaySeconds === 'number' && typeof reason === 'string') {
        return phrase(`安排 ${delaySeconds}s 后唤醒 · ${truncate(reason, 40)}`)
      }
      if (typeof delaySeconds === 'number') return phrase(`安排 ${delaySeconds}s 后唤醒`)
      return phrase('安排唤醒')
    }

    case 'Monitor': {
      const description = input.description
      if (typeof description === 'string') return phrase(`监控 ${truncate(description, 50)}`)
      return phrase('监控任务')
    }

    case 'PushNotification': {
      const message = input.message
      if (typeof message === 'string') return phrase(`发送通知 ${truncate(message, 50)}`)
      return phrase('发送通知')
    }

    case 'CronCreate': {
      const cron = input.cron
      const prompt = input.prompt
      if (typeof cron === 'string' && typeof prompt === 'string') {
        return phrase(`创建定时任务 ${cron} · ${truncate(prompt, 40)}`)
      }
      if (typeof cron === 'string') return phrase(`创建定时任务 ${cron}`)
      return phrase('创建定时任务')
    }

    case 'CronDelete': {
      const id = input.id
      if (typeof id === 'string') return phrase(`删除定时任务 ${id}`)
      return phrase('删除定时任务')
    }

    case 'CronList': {
      return phrase('列出定时任务')
    }

    case 'RemoteTrigger': {
      const action = input.action
      const triggerId = input.trigger_id
      const actionMap: Record<string, string> = {
        list: '列出',
        get: '获取',
        create: '创建',
        update: '更新',
        run: '运行',
      }
      const actionLabel = typeof action === 'string' ? (actionMap[action] ?? action) : undefined
      if (actionLabel && typeof triggerId === 'string') {
        return phrase(`${actionLabel}远程触发器 ${triggerId}`)
      }
      if (actionLabel) return phrase(`${actionLabel}远程触发器`)
      return phrase('远程触发器')
    }

    case 'EnterWorktree': {
      const name = input.name
      if (typeof name === 'string') return phrase(`进入 Worktree ${name}`)
      return phrase('进入 Worktree')
    }

    case 'ExitWorktree': {
      const action = input.action
      if (action === 'remove') return phrase('退出并删除 Worktree')
      if (action === 'keep') return phrase('退出 Worktree')
      return phrase('退出 Worktree')
    }

    case 'ReadMcpResourceTool': {
      const server = input.server
      const uri = input.uri
      if (typeof server === 'string' && typeof uri === 'string') {
        return phrase(`读取 MCP 资源 ${server} / ${truncate(uri, 40)}`)
      }
      if (typeof uri === 'string') return phrase(`读取 MCP 资源 ${truncate(uri, 60)}`)
      return phrase('读取 MCP 资源')
    }

    case 'ConnectMcp':
      return phrase(typeof input.server === 'string' ? `连接 MCP 服务「${truncate(input.server, 60)}」` : '连接 MCP 服务')

    case 'ListMcpResourcesTool': {
      const server = input.server
      if (typeof server === 'string') return phrase(`列出 ${server} 的 MCP 资源`)
      return phrase('列出 MCP 资源')
    }

    case 'SendMessage': {
      const to = input.to
      if (typeof to === 'string') return phrase(`发送消息给 ${to}`)
      return phrase('发送消息')
    }

    default: {
      // MCP 工具：mcp__serverName__toolName
      const mcpParts = toolName.split('__')
      if (mcpParts[0] === 'mcp' && mcpParts.length >= 3 && mcpParts[1]) {
        const server = mcpParts[1].toUpperCase()
        const tool = mcpParts.slice(2).join('_')
        // 尝试从 input 中提取第一个有意义的参数作为摘要
        const summary = extractFirstMeaningfulValue(input)
        if (summary) {
          return phrase(`${server} / ${tool} ${truncate(summary, 60)}`)
        }
        return phrase(`${server} / ${tool}`)
      }
      // 未知工具
      const summary = extractFirstMeaningfulValue(input)
      if (summary) {
        return phrase(`${toolName} ${truncate(summary, 60)}`)
      }
      return phrase(toolName)
    }
  }
}

/** Mirage 内置协作只概述动作，不把委派原文、模型通道或 ID 当作工具摘要。 */
function collaborationLabel(name: string, input: Record<string, unknown>): string | undefined {
  switch (name) {
    case 'mcp__collaboration__delegate_agents': {
      const count = Array.isArray(input.items) ? input.items.length : 0
      const action = count ? '分派 ' + count + ' 个子任务' : '分派子任务'
      if (input.waitForFirst === true && input.waitForCompletion !== true) return action + '，先收一项'
      if (input.waitForCompletion === true && input.waitForFirst !== true) return action + '，等待全部返回'
      return action
    }
    case 'mcp__collaboration__delegate_agent': return '分派子任务'
    case 'mcp__collaboration__continue_delegation': return '继续原来的子任务'
    case 'mcp__collaboration__wait_for_delegations':
      if (input.timeoutSeconds === 0) return '查看子任务进展'
      return input.mode === 'any' ? '等待部分结果' : '等待所选子任务返回'
    case 'mcp__collaboration__get_delegation_results': return '读取子任务结果'
    case 'mcp__collaboration__list_delegations': return '查看分工'
    case 'mcp__collaboration__list_available_agent_models': return '查看可用协作模型'
    case 'mcp__collaboration__set_delegation_thinking_level': return '调整子任务思考强度'
    case 'mcp__collaboration__stop_delegation':
    case 'mcp__collaboration__stop_delegations': return '停止所选子任务'
    case 'mcp__collaboration__answer_delegation_question': return '答复子任务提问'
    default: return undefined
  }
}

/** 构造短语对 */
function phrase(label: string): ToolPhrase {
  return {
    label,
    loadingLabel: `正在${label}...`,
  }
}

/**
 * 从工具结果提取一条不会挤占主描述的短摘要。
 * 完整结果仍由 ToolResultRenderer 展示，主行只保留用户需要快速扫读的事实。
 */
export function getToolResultSummary(toolName: string, result: string | undefined, isError = false): string | null {
  if (isError) return '失败'
  if (!result?.trim()) return null

  if (toolName === 'Read') {
    const totalLineMatch = result.match(/total\s+(\d+)\s+lines?/i) ?? result.match(/\bof\s+(\d+)\b/i)
    if (totalLineMatch?.[1]) return `${totalLineMatch[1]} 行`

    const remainingLineCount = result.match(/\[(\d+)\s+more\s+lines?\s+in\s+file/i)?.[1]
    if (remainingLineCount) return `还有 ${remainingLineCount} 行`
  }
  if (toolName === 'GenerateImage') return getGeneratedImageSummary(result)
  if (toolName === 'Grep' && /(?:no matches|没有匹配|未找到)/i.test(result)) return '无匹配'
  // 「已完成 / 已更新」没有信息量：完成态由图标与无 spinner 表达，改动量由 diffStats 表达
  return null
}

/** 步骤行的文字拆分：动词（主信息）+ 对象（文件、命令、模式等）。 */
export interface ToolRowText {
  verb: string
  target?: string
  /** 对象是代码类（命令、路径、模式），用等宽字体 */
  mono: boolean
}

/** 这些工具的对象是路径或模式，用等宽字体展示 */
const MONO_TARGET_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Glob', 'Grep', 'LS'])
/** 只拆分短动词开头的短语，避免把一句完整意图拆碎 */
const SHORT_VERB_RE = /^[\u4e00-\u9fa5]{1,6}$/

/**
 * Codex 式步骤行：一行只说「做了什么 + 对谁」，不再重复英文工具名。
 * Bash 有意图时意图做主信息、命令做等宽对象；外部 MCP 统一为「调用 server.tool」。
 */
export function getToolRowText(toolName: string, input: Record<string, unknown>, label: string): ToolRowText {
  if (collaborationLabel(toolName, input)) return { verb: label, mono: false }
  const mcpParts = toolName.split('__')
  if (mcpParts[0] === 'mcp' && mcpParts.length >= 3 && mcpParts[1]) {
    return { verb: '调用', target: `${mcpParts[1]}.${mcpParts.slice(2).join('_')}`, mono: true }
  }

  if (toolName === 'Bash' || toolName === 'PowerShell') {
    const command = typeof input.command === 'string' ? input.command.trim().replace(/\s+/g, ' ') : ''
    const intent = getExplicitToolIntent(toolName, input)
    if (intent) return { verb: intent, ...(command ? { target: command } : {}), mono: true }
    return command ? { verb: '运行', target: command, mono: true } : { verb: label, mono: false }
  }

  // Agent 提供的意图是一句完整的话，不拆
  if (getExplicitToolIntent(toolName, input) && toolName !== 'Edit' && toolName !== 'Write') {
    return { verb: label, mono: false }
  }

  const space = label.indexOf(' ')
  const head = space > 0 ? label.slice(0, space) : label
  if (space > 0 && SHORT_VERB_RE.test(head)) {
    return { verb: head, target: label.slice(space + 1), mono: MONO_TARGET_TOOLS.has(toolName) }
  }
  return { verb: label, mono: false }
}

/** 从 input 中提取第一个有意义的字符串值作为摘要 */
function extractFirstMeaningfulValue(input: Record<string, unknown>): string | null {
  // 优先检查常见的描述性字段
  const priorityKeys = ['description', 'prompt', 'query', 'command', 'name', 'subject', 'path', 'file_path', 'url']
  for (const key of priorityKeys) {
    const value = input[key]
    if (typeof value === 'string' && value.length > 0) return value
  }
  // 回退到第一个非下划线开头的字符串值
  for (const [key, value] of Object.entries(input)) {
    if (!key.startsWith('_') && typeof value === 'string' && value.length > 0 && value.length < 200) {
      return value
    }
  }
  return null
}

function isThinkingPreviewLine(line: string): boolean {
  return line.length > 0 && !line.startsWith('```')
}

/** 从文末往前找最近一行有内容的文字；只切最后几行，长思考每次流式更新也不用整段拆行。 */
function findLastThinkingLine(thinking: string): string {
  let end = thinking.length
  while (end > 0) {
    const start = thinking.lastIndexOf('\n', end - 1) + 1
    const line = thinking.slice(start, end).trim()
    if (isThinkingPreviewLine(line)) return line
    end = start - 1
  }
  return ''
}

/**
 * 思考块收起时的一行预览，去掉 Markdown 标记。
 * from='first'（默认）取第一行，用于已结束的思考；from='last' 取最新一行，用于思考中收起后跟随文字流动。
 */
export function getThinkingPreview(thinking: string, max = 90, from: 'first' | 'last' = 'first'): string {
  const pickedLine = from === 'last'
    ? findLastThinkingLine(thinking)
    : thinking
      .split('\n')
      .map((line) => line.trim())
      .find(isThinkingPreviewLine) ?? ''
  const plain = pickedLine
    .replace(/^#{1,6}\s+|^[-*>]\s+|^\d+\.\s+/, '')
    .replace(/[*_`~]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .trim()
  return truncate(plain, max)
}
