import type { SDKAssistantMessage, SDKMessage } from '@proma/shared'

/** 预览最多保留的字符数；活动视图里最多显示 4 行，480 字足够填满。 */
export const ACTIVITY_REPLY_PREVIEW_LIMIT = 480

/** 先截取原文再去 Markdown，避免超长回复在每次流式刷新时整篇跑正则；留出 5 倍余量给符号噪声。 */
const RAW_REPLY_LIMIT = ACTIVITY_REPLY_PREVIEW_LIMIT * 5

/** 行内代码先换成占位符，防止 `src/**` 之类内容被当成强调符号误删。 */
const CODE_SPAN_MARK = '\u0000'
const CODE_SPAN_RESTORE = new RegExp(`${CODE_SPAN_MARK}(\\d+)${CODE_SPAN_MARK}`, 'g')

/** 逐行去掉块级标记：围栏、分隔线、标题、引用、列表、表格。返回 null 表示整行丢弃。 */
function stripBlockMarkers(line: string): string | null {
  // 围栏行只去标记（含语言标签），代码正文保留，避免只有代码的回复变成空预览。
  if (/^\s{0,3}(`{3,}|~{3,})/.test(line)) return null
  // 分隔线与表格分隔行没有信息量。
  if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) return null
  if (line.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)) return null

  const heading = line.match(/^\s{0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/)
  let text = heading ? heading[1] ?? '' : line
  text = text.replace(/^\s*(?:>\s?)+/, '')
  text = text.replace(/^\s*(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/, '')
  // 以 | 开头才按表格行处理，普通文字里的管道符保持原样。
  if (/^\s*\|/.test(text)) text = text.split('|').map(cell => cell.trim()).filter(Boolean).join(' · ')
  return text
}

/**
 * 把 Markdown 回复压成适合预览的纯文字：
 * 去掉标题、引用、列表、表格、围栏，以及链接、强调和行内代码的符号，保留文字本身。
 * 纯函数，输出为单行（连续空白折叠成一个空格）。
 */
export function stripMarkdownForPreview(markdown: string): string {
  const lines: string[] = []
  // 原文若自带占位字符，会和行内代码的还原冲突，先剔除。
  for (const line of markdown.replaceAll(CODE_SPAN_MARK, '').split(/\r?\n/)) {
    const stripped = stripBlockMarkers(line)
    if (stripped !== null) lines.push(stripped)
  }

  const codeSpans: string[] = []
  const text = lines.join('\n')
    .replace(/(`{1,2})([^`\n]+?)\1/g, (_match, _ticks: string, code: string) => {
      codeSpans.push(code.trim())
      return `${CODE_SPAN_MARK}${codeSpans.length - 1}${CODE_SPAN_MARK}`
    })
    .replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, '$1')
    .replace(/\[([^\]\n]+)\]\[[^\]\n]*\]/g, '$1')
    .replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, '$1')
    .replace(/\*\*(?=\S)((?:[^*\n]|\*(?!\*))+?)(?<=\S)\*\*/g, '$1')
    .replace(/~~(?=\S)([^~\n]+?)(?<=\S)~~/g, '$1')
    // 下划线强调只在词边界匹配；纯标识符（如 __init__）保持原样。
    .replace(/(?<!\w)__(?=\S)([^\n]+?)(?<=\S)__(?!\w)/g, (match, inner: string) => (/^\w+$/.test(inner) ? match : inner))
    .replace(/(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![\w*])/g, '$1')
    .replace(/(?<!\w)_(?=[^\s_])([^_\n]+?)(?<=[^\s_])_(?!\w)/g, '$1')

  return text
    .replace(CODE_SPAN_RESTORE, (_match, index: string) => codeSpans[Number(index)] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 只提取主 Agent 公开回复，工具参数、思考和错误消息不作为预览。 */
export function latestAssistantReply(messages: readonly SDKMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.type !== 'assistant' || message.parent_tool_use_id || message.error) continue
    const assistant = message as SDKAssistantMessage
    if (!Array.isArray(assistant.message?.content)) continue
    const raw = assistant.message.content
      .filter(block => block.type === 'text')
      .map(block => 'text' in block && typeof block.text === 'string' ? block.text : '')
      .join('\n')
    const text = stripMarkdownForPreview(raw.slice(0, RAW_REPLY_LIMIT))
    if (text) return Array.from(text).slice(0, ACTIVITY_REPLY_PREVIEW_LIMIT).join('')
  }
  return ''
}

// 只保留短预览；可见行共享请求，读取完整 JSONL 的并发上限为 2。
const previews = new Map<string, Promise<string>>()
const readers: Promise<void>[] = [Promise.resolve(), Promise.resolve()]
let reader = 0
export function loadActivityReply(id: string, updatedAt: number): Promise<string> {
  const key = `${id}:${updatedAt}`
  const cached = previews.get(key)
  if (cached) return cached
  const slot = reader++ % readers.length
  const request = readers[slot]!.then(async () => latestAssistantReply(await window.electronAPI.getAgentSessionSDKMessages(id)))
  readers[slot] = request.then(() => undefined, () => { previews.delete(key) })
  previews.set(key, request)
  if (previews.size > 60) previews.delete(previews.keys().next().value!)
  return request
}
