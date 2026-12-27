import type { SDKContentBlock, SDKToolUseBlock } from '@proma/shared'
import { toolFailed, type ToolResults } from './command-runs'
import { TASK_TOOL_NAMES } from './task-progress'
import { extractFilePath, getToolDisplayName } from './tool-utils'

/** 只使用已知工具的固定短语。工具输入、返回正文和自定义工具名都不能进入概述。 */
function actionForTool(name: string): string {
  switch (name) {
    case 'Read':
    case 'Glob':
    case 'Grep':
    case 'LS':
    case 'Skill':
    case 'WebSearch':
    case 'WebFetch':
    case 'GenerateImage':
    case 'generate_image':
    case 'ConnectMcp':
      return getToolDisplayName(name)
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return '更新文件'
    case 'Bash':
    case 'PowerShell':
    case 'REPL':
      return '运行命令'
    case 'TerminalExecute': return '向终端发送命令'
    case 'BrowserPreviewOpen': return '打开本地网页预览'
    case 'BrowserNavigate': return '打开网页'
    case 'BrowserObserve': return '读取页面结构'
    case 'BrowserScreenshot': return '获取页面截图'
    case 'BrowserFind': return '查找网页元素'
    case 'BrowserExtract': return '提取网页内容'
    case 'VisionRelay': return '查看图片'
    case 'AskUserQuestion': return '等待你的回复'
    case 'Agent':
    case 'Task':
    case 'mcp__collaboration__delegate_agent':
    case 'mcp__collaboration__delegate_agents':
      return '分派子任务'
    case 'mcp__collaboration__wait_for_delegations': return '等待子任务返回'
    case 'mcp__collaboration__get_delegation_results': return '获取子任务结果'
    default:
      if (name.startsWith('Browser')) return '操作浏览器'
      if (name.startsWith('Terminal')) return '操作终端'
      if (name.startsWith('mcp__')) return '调用 MCP 工具'
      return '调用工具'
  }
}

// 只用固定参数辨认画布手势。不能据派发回执推断相机已经转动或缩放成功。
function canvasAction(block: SDKToolUseBlock): string | undefined {
  const input = block.input
  if (block.name === 'BrowserDrag' && typeof input?.canvasDirection === 'string'
    && ['left', 'right', 'up', 'down'].includes(input.canvasDirection)) return '向画布发送拖动手势'
  if (block.name === 'BrowserScroll' && input?.canvasWheel === true && typeof input.deltaY === 'number'
    && Number.isFinite(input.deltaY) && input.deltaY !== 0) return '向画布发送滚轮操作'
}

// 前后连续的预览、读取与截图归为同一次查看。点击、填写等操作单列，不推断页面通过了验收。
function purposeForTool(name: string, action: string): string {
  if (['Read', 'Glob', 'Grep', 'LS'].includes(name)) return '查看文件信息'
  if (['BrowserPreviewOpen', 'BrowserNavigate', 'BrowserObserve', 'BrowserScreenshot', 'BrowserFind', 'BrowserExtract'].includes(name)) return '查看网页'
  return action
}

interface Stage {
  index: number
  purpose: string
  action: string
  file?: string
  explained: boolean
  failed: boolean
  pending: boolean
  preparing: boolean
}

interface ProcessNoteOptions {
  isStreaming?: boolean
  stoppedByUser?: boolean
  preparingTools?: ReadonlySet<SDKContentBlock>
}

/** 路径只做严格比较，不拼进概述。两次调用必须有各自的成功回执。 */
function updatedAndReadFile(
  write: SDKContentBlock | undefined,
  read: SDKContentBlock | undefined,
  results: ToolResults,
  options: ProcessNoteOptions,
): string | undefined {
  if (write?.type !== 'tool_use' || (write.name !== 'Write' && write.name !== 'Edit' && write.name !== 'MultiEdit')
    || read?.type !== 'tool_use' || read.name !== 'Read' || options.stoppedByUser
    || options.preparingTools?.has(write) || options.preparingTools?.has(read)
    || typeof write.id !== 'string' || !write.id || typeof read.id !== 'string' || !read.id || write.id === read.id
    || toolFailed(results, write) !== false || toolFailed(results, read) !== false) return undefined
  const path = extractFilePath((write as SDKToolUseBlock).input ?? {})
  return path?.trim() && path === extractFilePath((read as SDKToolUseBlock).input ?? {}) ? path : undefined
}

function describeStage(stage: Stage, options: ProcessNoteOptions): string {
  const { action, failed, pending, preparing } = stage
  if (pending || preparing) {
    if (options.stoppedByUser) return failed ? '有操作失败，本轮已按要求停止。' : '本轮已按要求停止，结果尚未确认。'
    if (!options.isStreaming) return failed ? '有操作失败，其余结果尚未确认。' : `未收到“${action}”的完整结果。`
    if (failed) return '有操作失败，正在等待其余结果。'
    if (pending) return `正在${action}。`
    return action.startsWith('等待') ? '正在准备工具调用。' : `正在准备${action}。`
  }
  if (failed) return `${action}时遇到错误。`
  // 工具返回只表示这次调用结束，不能推断测试通过、子任务完成或用户目标已达成。
  switch (action) {
    case '运行命令': return '命令已返回结果。'
    case '等待你的回复': return '本次提问已结束。'
    case '等待子任务返回': return '本次等待已结束。'
    case '调用工具':
    case '调用 MCP 工具': return '工具已返回结果。'
    case '操作浏览器': return '浏览器已返回结果。'
    case '操作终端': return '终端已返回结果。'
    default: return `已${action}。`
  }
}

/**
 * 按原始可见行索引给缺少公开说明的阶段补一句。只生成视图文字，不能作为模型
 * 消息参与复制、快照去重、历史引用或最终回答切分。工具回执到达时更新原位置。
 */
export function buildProcessNotes(
  blocks: readonly SDKContentBlock[],
  results: ToolResults,
  options: ProcessNoteOptions = {},
): Map<number, string> {
  const notes = new Map<number, string>()
  const recent: Stage[] = []
  let stage: Stage | undefined
  let explained = false
  const finish = (followingText?: string): void => {
    if (!stage || stage.explained) return
    // 长任务常交替执行两步。只收起成功后重复出现的界面概述，错误和正在执行的步骤始终可见。
    if (stage.failed || stage.pending || stage.preparing || stage.file || stage.action === '等待你的回复') {
      recent.length = 0
    } else {
      recent.push(stage)
      if (recent.length === 4) {
        const first = recent.shift()!
        if (first.action === recent[1]!.action && recent[0]!.action === stage.action) {
          notes.delete(recent[1]!.index)
          return
        }
      }
    }
    const note = describeStage(stage, options)
    // 有的模型在操作之后才公开说明，随后还会接上新动作。只撤掉重复的界面概述。
    if (!followingText?.trimStart().startsWith(note.slice(0, -1))) notes.set(stage.index, note)
  }

  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index]!
    if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
      finish(block.text)
      recent.length = 0
      stage = undefined
      explained = true
      continue
    }
    if (block.type !== 'tool_use' || typeof block.name !== 'string' || !block.name
      || typeof block.id !== 'string' || !block.id) continue
    if (TASK_TOOL_NAMES.has(block.name)) {
      // 任务浮层里的成功进度更新，不分隔同一文件的两轮已完成写读。
      if (block.name !== 'TaskUpdate' || toolFailed(results, block) !== false || options.preparingTools?.has(block)) {
        finish()
        stage = undefined
        recent.length = 0
      }
      continue
    }

    const file = updatedAndReadFile(block, blocks[index + 1], results, options)
    if (file) {
      if (stage?.file !== file) {
        finish()
        // 工具行仍逐一保留。并行调用也不推断已读到新版本或校验通过。
        const action = '更新并读取同一文件'
        stage = { index, purpose: action, action, file, explained, failed: false, pending: false, preparing: false }
        explained = false
      }
      index += 1
      continue
    }

    const gesture = canvasAction(block as SDKToolUseBlock)
    const capture = block.name === 'BrowserScreenshot' && stage?.purpose === '操作画布'
    const action = gesture ?? actionForTool(block.name)
    const purpose = gesture || capture ? '操作画布' : purposeForTool(block.name, action)
    if (!stage || stage.purpose !== purpose) {
      finish()
      stage = { index, purpose, action, explained, failed: false, pending: false, preparing: false }
      explained = false
    } else if (capture) {
      stage.action = '操作画布并截图'
    } else if (stage.action !== action && stage.action !== '操作画布并截图') {
      stage.action = purpose
    }
    const failed = toolFailed(results, block)
    if (failed === true) stage.failed = true
    else if (failed === undefined) {
      if (options.preparingTools?.has(block)) stage.preparing = true
      else stage.pending = true
    }
  }
  finish()
  return notes
}
