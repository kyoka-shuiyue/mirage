import { expect, test } from 'bun:test'
import * as React from 'react'
import { createStore, Provider } from 'jotai'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentSessionMeta } from '@proma/shared'
import { agentSessionsAtom, agentSidePanelOpenMapAtom, currentAgentSessionIdAtom } from '@/atoms/agent-atoms'
import { AgentHeader } from './AgentHeader'

test('右侧工作区展开按钮在 token 用量入口的右边', () => {
  const store = createStore()
  const sessionId = 'header-order-test'
  store.set(agentSessionsAtom, [{ id: sessionId, title: '测试会话' } as AgentSessionMeta])
  store.set(currentAgentSessionIdAtom, sessionId)
  store.set(agentSidePanelOpenMapAtom, { [sessionId]: false })
  const markup = renderToStaticMarkup(
    <Provider store={store}><AgentHeader sessionId={sessionId} /></Provider>,
  )
  const tokenIndex = markup.indexOf('aria-label="本会话 token 用量')
  const sideIndex = markup.indexOf('aria-label="展开右侧工作区"')
  expect(tokenIndex).toBeGreaterThan(-1)
  expect(sideIndex).toBeGreaterThan(tokenIndex)
})
