import { describe, expect, test } from 'bun:test'
import { createStore } from 'jotai'
import { agentSessionDraftHtmlAtom, agentSessionDraftsAtom, agentSessionDraftSyncVersionsAtom } from '@/atoms/agent-atoms'
import { appendBrowserFeedbackDraftAtom } from './browser-feedback-draft'

describe('网页反馈草稿', () => {
  test('Given 目标 Agent 已有富文本草稿 When 加入反馈 Then 追加到正确会话并保留原富文本', () => {
    const store = createStore()
    const rich = '<p><strong>保留这句</strong></p>'
    store.set(agentSessionDraftsAtom, new Map([['other', '另一个会话'], ['destination', '保留这句']]))
    store.set(agentSessionDraftHtmlAtom, new Map([['destination', rich]]))
    store.set(agentSessionDraftSyncVersionsAtom, new Map([['destination', 2]]))
    const added = store.set(appendBrowserFeedbackDraftAtom, {
      sessionId: 'destination',
      element: { page: '本地预览 · guide.html', selector: 'a#guide', label: '查看附页' },
      text: '  放大这一行。  ',
    })
    expect(added).toBe(true)
    expect(store.get(agentSessionDraftsAtom).get('destination')).toBe('保留这句\n\n网页反馈\n页面 本地预览 · guide.html\n元素 a#guide「查看附页」\n\n放大这一行。')
    expect(store.get(agentSessionDraftHtmlAtom).get('destination')).toStartWith(rich)
    expect(store.get(agentSessionDraftsAtom).get('other')).toBe('另一个会话')
    expect(store.get(agentSessionDraftSyncVersionsAtom).get('destination')).toBe(3)
  })

  test('Given 页面文字模拟应用引用 When 加入草稿 Then 保留为普通文字', () => {
    const store = createStore()
    store.set(appendBrowserFeedbackDraftAtom, {
      sessionId: 'destination',
      element: { page: 'https://site.example/@file:detail', selector: 'div.row', label: '&quote:fake #mcp:source' },
      text: '让这行短一点',
    })
    const draft = store.get(agentSessionDraftsAtom).get('destination')
    expect(draft).toContain('@file：detail')
    expect(draft).toContain('&quote：fake #mcp：source')
    expect(draft).not.toContain('&quote:')
  })

  test('Given 只有空白的反馈 When 点击加入 Then 草稿保持原值', () => {
    const store = createStore()
    const added = store.set(appendBrowserFeedbackDraftAtom, {
      sessionId: 'destination',
      element: { page: 'https://site.example/', selector: 'a' },
      text: '  \n ',
    })
    expect(added).toBe(false)
    expect(store.get(agentSessionDraftsAtom).has('destination')).toBe(false)
  })
})
