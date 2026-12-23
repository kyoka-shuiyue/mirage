import { describe, expect, test } from 'bun:test'
import type { AgentSessionMeta, SDKMessage } from '@proma/shared'
import { cleanAgentModelTitle, collectAgentTitleContext, DEFAULT_AGENT_TITLE, getLiveAgentTitleReply, isUntitledRootSession } from './agent-session-title'

function say(type: 'user' | 'assistant', text: string): SDKMessage {
  return { type, parent_tool_use_id: null, message: { content: [{ type: 'text', text }] } }
}

describe('Agent 自己概括会话', () => {
  test('用实际交流和公开回复起名，忽略思考、工具、重放、错误及子任务', async () => {
    const context = await collectAgentTitleContext([
      say('user', '看看这盆植物'),
      { ...say('assistant', '隐藏'), parent_tool_use_id: 'child' },
      { ...say('user', '隐藏'), isSynthetic: true },
      { ...say('user', '隐藏'), isReplay: true },
      { ...say('assistant', '隐藏'), _partial: true },
      { ...say('assistant', '隐藏'), error: { message: '失败' } },
      { type: 'assistant', parent_tool_use_id: null, message: { content: [
        { type: 'thinking', thinking: '隐藏' }, { type: 'tool_use', name: 'Read', input: { path: '隐藏' } },
      ] } },
      { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', content: '隐藏' }] } },
      say('assistant', '我来看看'),
      say('assistant', '这是薄荷，换盆后先浇透水。'),
    ])
    expect(context?.firstUserText).toBe('看看这盆植物')
    expect(context?.transcript).toBe('用户：看看这盆植物\n助手：这是薄荷，换盆后先浇透水。')
  })

  test('没有用户文字时保持空白；长对话保留开头与最近的具体工作', async () => {
    expect(await collectAgentTitleContext([say('assistant', '你好')])).toBeNull()
    const turns = Array.from({ length: 20 }, (_, i) => [say('user', '话题' + i + '内容'.repeat(400)), say('assistant', '回答' + i)])
    const context = await collectAgentTitleContext(turns.flat())
    expect(context?.transcript).toContain('话题0内容')
    expect(context?.transcript).not.toContain('话题10内容')
    expect(context?.transcript).toContain('回答19')
    expect(context!.transcript.length).toBeLessThan(3400)
  })

  test('后台补名只处理有渠道和模型的未命名主会话', () => {
    const meta: AgentSessionMeta = {
      id: 'root', title: DEFAULT_AGENT_TITLE, channelId: 'channel', modelId: 'model', createdAt: 1, updatedAt: 2,
    }
    expect(isUntitledRootSession(meta)).toBe(true)
    expect(isUntitledRootSession({ ...meta, title: '未完成的临时标题', autoTitlePending: true })).toBe(true)
    for (const change of [
      { title: '我的名字' }, { archived: true }, { isDraft: true }, { parentSessionId: 'parent' },
      { explorationParentSessionId: 'parent' }, { sourceAutomationId: 'schedule' }, { channelId: undefined }, { modelId: undefined },
    ]) expect(isUntitledRootSession({ ...meta, ...change })).toBe(false)
  })

  test('限流时可以从回复选取具体主题，恢复后清理模型返回的标题', async () => {
    const context = await collectAgentTitleContext([say('user', '这种情况怎么办？'), say('assistant', '薄荷换盆后需要浇透水。')])
    expect(context?.localTitle).toBe('薄荷换盆后需要浇透水')
    expect(cleanAgentModelTitle('标题：「薄荷换盆浇水」\n说明')).toBe('薄荷换盆浇水')
    expect(cleanAgentModelTitle(DEFAULT_AGENT_TITLE)).toBeNull()
  })

  test('给定还有正在输出的公开答复，生成标题时应将这一段接到当前用户消息后', async () => {
    const context = await collectAgentTitleContext([
      say('user', '这种情况怎么办？'),
    ], '薄荷换盆后，先把盆土浇透。')
    expect(context?.transcript).toBe('用户：这种情况怎么办？\n助手：薄荷换盆后，先把盆土浇透。')
    expect(context?.localTitle).toBe('薄荷换盆后')
  })

  test('给定泛指问题，第一句有主题的公开答复就可以使用', () => {
    expect(getLiveAgentTitleReply('我先看看。', true)).toBeUndefined()
    expect(getLiveAgentTitleReply('薄荷换盆', false)).toBeUndefined()
    expect(getLiveAgentTitleReply('薄荷换盆后要先浇透水。', false)).toBe('薄荷换盆后要先浇透水。')
  })
})
