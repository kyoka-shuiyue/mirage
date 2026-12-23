import { describe, expect, test } from 'bun:test'
import type { TabItem } from '@/atoms/tab-atoms'
import { resolveModeSession } from './mode-session'

const active = { id: 'chat-1', title: '当前对话' }
const draft = { id: 'chat-2', title: '草稿', isDraft: true }
const archive = { id: 'chat-3', title: '归档', archived: true }
const tabs: TabItem[] = [
  { type: 'agent', sessionId: 'agent', id: 'agent', title: '工作' },
  { type: 'chat', sessionId: draft.id, id: draft.id, title: draft.title },
]
const drafts = new Set([draft.id])

describe('从侧栏切换会话模式', () => {
  test('当前可恢复时直接返回原对话，列表排序不影响选择', () => {
    expect(resolveModeSession('chat', [draft, active], active.id, tabs, drafts)).toBe(active)
  })

  test('之前的对话已归档时优先保留仍在打开的草稿', () => {
    expect(resolveModeSession('chat', [archive, active, draft], archive.id, tabs, drafts)).toBe(draft)
  })

  test('未打开的草稿和已归档内容不作为兜底', () => {
    expect(resolveModeSession('chat', [archive, draft, active], null, [], drafts)).toBe(active)
    expect(resolveModeSession('chat', [archive, { ...draft, isDraft: false }], null, [], drafts)).toBeUndefined()
  })

  test('切换目标没有有效记录时要求创建空输入，不能让另一个模式的输入框继续响应', () => {
    expect(resolveModeSession('chat', [], null, tabs, drafts)).toBeUndefined()
    expect(resolveModeSession('agent', [archive], archive.id, tabs, drafts)).toBeUndefined()
  })
})
