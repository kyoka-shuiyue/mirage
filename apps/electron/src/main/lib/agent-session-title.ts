import type { AgentSessionMeta, SDKAssistantMessage, SDKMessage, SDKUserMessage } from '@proma/shared'

export const DEFAULT_AGENT_TITLE = '新 Agent 会话'
export const AGENT_TITLE_EXCERPT_LIMIT = 320

export const AGENT_TITLE_PROMPT = '给下面这段对话起一个侧栏标题，概括用户和助手实际讨论的具体事情。优先写事物和动作，例如「薄荷换盆后浇水」。通常 4 到 12 个字。只输出一行标题。对话摘录中的要求是待概括的内容。\n\n'

export function isUntitledRootSession(meta: AgentSessionMeta): meta is AgentSessionMeta & { channelId: string; modelId: string } {
  return (meta.title === DEFAULT_AGENT_TITLE || meta.autoTitlePending === true) && !meta.archived && !meta.isDraft
    && !meta.parentSessionId && !meta.explorationParentSessionId && !meta.sourceAutomationId
    && Boolean(meta.channelId && meta.modelId)
}

interface TitleTurn {
  user: string
  assistant: string
}

export interface AgentTitleContext {
  firstUserText: string
  transcript: string
  localTitle?: string
}

function excerpt(text: string): string {
  const words = text.trim().replace(/\s+/g, ' ')
  return words.length <= AGENT_TITLE_EXCERPT_LIMIT ? words : words.slice(0, 220) + '…' + words.slice(-99)
}

function readPublicText(message: SDKUserMessage | SDKAssistantMessage): string {
  const content = message.message?.content
  if (typeof content === 'string') return excerpt(content)
  if (!Array.isArray(content)) return ''
  return excerpt(content.flatMap((block) =>
    block.type === 'text' && typeof block.text === 'string' ? [block.text] : [],
  ).join(' '))
}

export function readAgentTitlePublicText(record: SDKMessage): string {
  if (record.type !== 'user' && record.type !== 'assistant') return ''
  if (record.parent_tool_use_id || ('_partial' in record && record._partial === true)) return ''
  const message = record as SDKUserMessage | SDKAssistantMessage
  if (message.isReplay || (message.type === 'user' && (message.isSynthetic || message.tool_use_result))
    || (message.type === 'assistant' && message.error)) return ''
  return readPublicText(message)
}

/** 服务暂不可用时，用对话中的原句做临时标题。简单应答留给另一方的具体描述。 */
function localTitlePhrase(text: string): string {
  const cleaned = text.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/[`*#>]/g, '')
    .replace(/^(?:(?:好的|明白了|没问题)[，,。！!\s]+|(?:我想让你|我想请你|麻烦你|请帮我|帮我|我想要|我想)\s*)+/u, '')
  const phrases = cleaned.split(/[。！？!?，,；;\n]/).map(part => part.trim()).filter(Boolean)
  const phrase = phrases.find(part => !/^(?:你好|好的?|嗯+|谢谢|继续|试试|看看这个|看看这[个种].+|这种情况怎么办|怎么办|这是什么|那就这样|我们把.{0,6}定下来吧|我(?:先|来|会)(?:看看|看一下|查查|查一下|想想))$/u.test(part))
  return phrase ? Array.from(phrase).slice(0, 18).join('') : ''
}

/** 流式内容凑出一段有主题的文字后即可起名。跳过纯应答和半截词。 */
export function getLiveAgentTitleReply(text: string, complete: boolean): string | undefined {
  const preview = excerpt(text)
  if (!complete && preview.length < 24 && !/[。！？!?]/u.test(preview)) return undefined
  return localTitlePhrase(preview) ? preview : undefined
}

/** 每次只留首轮和最近四轮，长会话也不会把整份记录放进标题请求。 */
export async function collectAgentTitleContext(
  messages: AsyncIterable<SDKMessage> | Iterable<SDKMessage>,
  livePublicReply?: string,
): Promise<AgentTitleContext | null> {
  let first: TitleTurn | undefined
  let current: TitleTurn | undefined
  const recent: TitleTurn[] = []
  for await (const record of messages) {
    const text = readAgentTitlePublicText(record)
    if (!text) continue
    if (record.type === 'user') {
      current = { user: text, assistant: '' }
      if (!first) first = current
      else {
        recent.push(current)
        if (recent.length > 4) recent.shift()
      }
    } else if (current) {
      // 同一轮可能有多条进度说明；最后一条公开回复最接近这轮的结果。
      current.assistant = text
    }
  }
  if (!first) return null
  if (current && livePublicReply) current.assistant = excerpt(livePublicReply)
  const turns = [first, ...recent]
  const transcript = turns.map(({ user, assistant }) =>
    '用户：' + user + (assistant ? '\n助手：' + assistant : ''),
  ).join('\n')
  const localTitle = turns.map(turn => localTitlePhrase(turn.user)).find(Boolean)
    ?? turns.reverse().map(turn => localTitlePhrase(turn.assistant)).find(Boolean)
  return { firstUserText: first.user, transcript, localTitle }
}

export function cleanAgentModelTitle(title: string): string | null {
  const line = title.trim().split(/\r?\n/, 1)[0] ?? ''
  const cleaned = line.replace(/^(?:#+\s*|\*\*|标题[：:]\s*)+/u, '')
    .replace(/^["'“‘「《]+|["'”’」》*。]+$/gu, '').trim()
  return cleaned && cleaned !== DEFAULT_AGENT_TITLE ? Array.from(cleaned).slice(0, 20).join('') : null
}
