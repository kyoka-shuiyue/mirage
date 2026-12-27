import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { atom, createStore, Provider } from 'jotai'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentSessionMeta } from '@proma/shared'
import {
  agentChatModeMapAtom,
  agentPermissionModeMapAtom,
  agentPlanModeSessionsAtom,
  agentSessionChannelMapAtom,
  agentSessionModelMapAtom,
  agentSessionsAtom,
  sessionAllowsCollaborationAtom,
  sessionPersistedChatModeAtom,
} from '@/atoms/agent-atoms'
import { channelsLoadedAtom } from '@/atoms/chat-atoms'
import { AgentViewContext } from '@/contexts/workspace-pane'
import { AgentModelControls } from '@/components/agent/AgentModelControls'
import { AgentThinkingPopover } from '@/components/agent/AgentThinkingPopover'
import { ChatModeSelector } from '@/components/agent/ChatModeSelector'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  applyPermissionChange, createDefaultSettingGuard, getSessionThinkingMode,
  saveAgentModelSelection, saveChatMode, saveThinkingSelection,
} from './agent-session-settings'

function setup(extra: Partial<AgentSessionMeta> = {}) {
  const store = createStore()
  const first: AgentSessionMeta = { id: 'a', title: '甲', createdAt: 1, updatedAt: 1, reasoningLevel: 'medium', ...extra }
  const second: AgentSessionMeta = { id: 'b', title: '乙', createdAt: 2, updatedAt: 2, chatMode: 'plan', permissionMode: 'plan' }
  store.set(agentSessionsAtom, [first, second])
  const session = () => store.get(agentSessionsAtom)[0]!
  const patch = (changes: Partial<AgentSessionMeta>) => store.set(agentSessionsAtom, prev => [{ ...prev[0]!, ...changes }, ...prev.slice(1)])
  return { store, session, patch, first, second }
}

describe('主会话策略与多栏选择', () => {
  test('旧 Ultra 会话一次切到持久模式，IPC 回包只合并思考设置，保留并发修改', async () => {
    const { store, first, session, patch, second } = setup({ ultraMode: true })
    expect(getSessionThinkingMode(first)).toBe('ultra')
    const reply = Promise.withResolvers<AgentSessionMeta>()
    let calls = 0
    const request = saveThinkingSelection(store, first, { mode: 'persistent' }, () => { calls++; return reply.promise })
    expect(calls).toBe(1)
    expect(session()).toMatchObject({ ultraMode: false, persistentMode: true, reasoningLevel: 'medium' })
    patch({ title: '新标题', chatMode: 'fusion', codexFastMode: true, updatedAt: 5 })
    reply.resolve({ ...first, ultraMode: false, persistentMode: true })
    expect(await request).toBe(true)
    expect(session()).toMatchObject({ title: '新标题', chatMode: 'fusion', codexFastMode: true, updatedAt: 5 })
    expect(getSessionThinkingMode(session())).toBe('persistent')
    expect(store.get(agentSessionsAtom)[1]).toBe(second)
  })

  test('连续修改的回包逆序到达时，较旧的成功与失败都不能覆盖最新成功值', async () => {
    const { store, session, first } = setup()
    const older = Promise.withResolvers<AgentSessionMeta>()
    const middle = Promise.withResolvers<AgentSessionMeta>()
    const one = saveThinkingSelection(store, first, { mode: 'ultra' }, () => older.promise)
    const two = saveThinkingSelection(store, session(), { mode: 'persistent' }, () => middle.promise)
    const three = saveThinkingSelection(store, session(), { mode: 'standard', level: 'high' }, async () => ({ ...first, reasoningLevel: 'high' }))
    expect(await three).toBe(true)
    middle.reject(new Error('保存失败'))
    await expect(two).rejects.toThrow('保存失败')
    older.resolve({ ...first, ultraMode: true })
    expect(await one).toBe(false)
    expect(session().reasoningLevel).toBe('high')
    expect(getSessionThinkingMode(session())).toBe('standard')
  })

  test('末次修改失败时回到最近一次成功值，全部失败时恢复原值，不碰其他字段', async () => {
    for (const bothFail of [true, false]) {
      const { store, first, session, patch } = setup()
      const older = Promise.withResolvers<AgentSessionMeta>()
      const one = saveThinkingSelection(store, first, { mode: 'ultra' }, () => older.promise)
      const two = saveThinkingSelection(store, session(), { mode: 'persistent' }, async () => { throw new Error('末次失败') })
      patch({ title: '并发改名', modelId: 'other' })
      await expect(two).rejects.toThrow('末次失败')
      if (bothFail) {
        older.reject(new Error('首次失败'))
        await expect(one).rejects.toThrow('首次失败')
      } else {
        older.resolve({ ...first, ultraMode: true })
        await one
      }
      expect(getSessionThinkingMode(session())).toBe(bothFail ? 'standard' : 'ultra')
      expect(session()).toMatchObject({ title: '并发改名', modelId: 'other', reasoningLevel: 'medium' })
    }
  })

  test('分屏连续修改普通档时，较旧的成功回复不能改写已确认的新默认值', () => {
    const { store } = setup()
    const guard = createDefaultSettingGuard()
    const older = guard(store)
    const latest = guard(store)
    expect(latest()).toBe(true)
    expect(older()).toBe(false)
    expect(guard(createStore())()).toBe(true)
  })

  test('子会话只剩一项委派标记也不展示增强策略，不向主进程请求 Fusion 或持久模式', async () => {
    for (const marker of [{ parentSessionId: 'root' }, { sourceDelegationId: 'd' }, { delegationDepth: 1 }]) {
      const { store, first } = setup({ ...marker, ultraMode: true, persistentMode: true, chatMode: 'fusion' })
      const forbidden = async (): Promise<never> => { throw new Error('不应发起 IPC') }
      expect(store.get(sessionAllowsCollaborationAtom('a'))).toBe(false)
      expect(store.get(sessionAllowsCollaborationAtom('missing'))).toBe(false)
      expect(getSessionThinkingMode(first)).toBeUndefined()
      expect(await saveThinkingSelection(store, first, { mode: 'persistent' }, forbidden)).toBe(false)
      expect(await saveThinkingSelection(store, first, { mode: 'ultra' }, forbidden)).toBe(false)
      expect(await saveChatMode(store, 'a', 'fusion', forbidden)).toBe(false)
      expect(renderControls(store, first)).not.toContain('data-fusion-worker-trigger')
    }
  })

  test('主模型保存失败时恢复分栏自己的回退值，原本未指定模型的会话也不写假值', async () => {
    const { store, session, patch } = setup()
    store.set(agentSessionChannelMapAtom, new Map([['a', 'old'], ['b', 'other']]))
    store.set(agentSessionModelMapAtom, new Map([['a', 'x'], ['b', 'y']]))
    const request = saveAgentModelSelection(store, 'a', { channelId: 'new', modelId: 'z' }, async () => { throw new Error('切换失败') })
    expect(store.get(agentSessionModelMapAtom).get('a')).toBe('z')
    patch({ persistentMode: true })
    await expect(request).rejects.toThrow('切换失败')
    expect(store.get(agentSessionChannelMapAtom).get('a')).toBe('old')
    expect(store.get(agentSessionModelMapAtom).get('a')).toBe('x')
    expect(store.get(agentSessionModelMapAtom).get('b')).toBe('y')
    expect(session().modelId).toBeUndefined()
    expect(session().persistentMode).toBe(true)
  })
})

function renderControls(store: ReturnType<typeof createStore>, session: AgentSessionMeta): string {
  return renderToStaticMarkup(
    <Provider store={store}>
      <AgentViewContext.Provider value={{ sessionId: session.id, modelSelectorOpen: atom(false) }}>
        <TooltipProvider>
          <ChatModeSelector sessionId={session.id} />
          <AgentModelControls sessionId={session.id} hasSessionMeta useSharedOpenState
            externalSelectedModel={{ channelId: 'gone', modelId: 'old-main' }} onModelSelect={() => {}} />
          <AgentThinkingPopover
            capability={{ source: 'profile', mode: 'adjustable', levels: ['off', 'medium'], defaultLevel: 'medium' }}
            codexConfig={{
              mode: getSessionThinkingMode(session), thinkingLevel: 'medium', levels: ['off', 'medium'],
              onThinkingCommit: () => {}, fastMode: { enabled: true, disabled: false, onToggle: () => {} },
            }}
          />
        </TooltipProvider>
      </AgentViewContext.Provider>
    </Provider>,
  )
}

describe('对话模式、计划审批和 Fusion', () => {
  test('旧版本的计划权限在切到 Fusion 后同步更新，失败时恢复计划，保留其他栏的状态', async () => {
    const { store, patch, session, second } = setup({ permissionMode: 'plan' })
    store.set(agentPlanModeSessionsAtom, new Set(['a', 'b']))
    expect(store.get(sessionPersistedChatModeAtom('a'))).toBe('plan')
    const request = saveChatMode(store, 'a', 'fusion', async () => { throw new Error('失败') })
    expect(store.get(agentChatModeMapAtom).get('a')).toBe('fusion')
    expect(store.get(agentPermissionModeMapAtom).get('a')).toBe('bypassPermissions')
    expect(store.get(agentPlanModeSessionsAtom)).toEqual(new Set(['b']))
    patch({ persistentMode: true })
    await expect(request).rejects.toThrow('失败')
    expect(store.get(agentChatModeMapAtom).get('a')).toBe('plan')
    expect(store.get(agentPermissionModeMapAtom).get('a')).toBe('plan')
    expect(store.get(agentPlanModeSessionsAtom)).toEqual(new Set(['a', 'b']))
    expect(session().persistentMode).toBe(true)
    expect(store.get(agentSessionsAtom)[1]).toBe(second)
  })

  test('批准计划时更新模式与权限，迟到的旧切换回包不能恢复计划态', async () => {
    const { store, first, session } = setup()
    const old = Promise.withResolvers<AgentSessionMeta>()
    const request = saveChatMode(store, 'a', 'plan', () => old.promise)
    applyPermissionChange(store, 'a', 'bypassPermissions', 'build')
    old.resolve({ ...first, chatMode: 'plan', permissionMode: 'plan' })
    expect(await request).toBe(false)
    expect(session()).toMatchObject({ chatMode: 'build', permissionMode: 'bypassPermissions' })
    expect(store.get(agentChatModeMapAtom).get('a')).toBe('build')
    expect(store.get(agentPermissionModeMapAtom).get('a')).toBe('bypassPermissions')
    expect(store.get(agentPlanModeSessionsAtom).has('a')).toBe(false)
  })

  test('Fusion 临时进入计划阶段，旧版审批事件仍能保留 Fusion', () => {
    const { store, session } = setup({ chatMode: 'fusion' })
    store.set(agentPlanModeSessionsAtom, new Set(['a']))
    applyPermissionChange(store, 'a', 'bypassPermissions')
    expect(session().chatMode).toBe('fusion')
    expect(store.get(agentPlanModeSessionsAtom).has('a')).toBe(false)
  })

  test('持久模式标记只随当前会话策略出现，切回 Ultra 和普通档时移除', () => {
    const { store, first } = setup()
    const active = renderControls(store, { ...first, persistentMode: true, ultraMode: false })
    expect(active).toContain('data-thinking-mode="persistent"')
    expect(active).toContain('persistent-mark')
    expect(active).toContain('>Persistent</span>')
    for (const ultraMode of [true, false]) {
      const other = renderControls(store, { ...first, persistentMode: false, ultraMode })
      expect(other).not.toContain('persistent-mark')
      expect(other).toContain('data-fast-mode-badge')
      expect(other.includes('ultra-mark')).toBe(ultraMode)
    }
  })

  test('Fusion 的 Ultra 档同时显示名称、快速角标和子模型入口', async () => {
    const { store, first, session } = setup({ ultraMode: true, persistentMode: false })
    await saveChatMode(store, 'a', 'fusion', async () => ({ ...first, chatMode: 'fusion', permissionMode: 'bypassPermissions' }))
    const html = renderControls(store, session())
    expect(html).toContain('data-thinking-mode="ultra"')
    expect(html).toContain('class="ultra-star"')
    expect(html).toContain('class="ultra-spark"')
    expect(html).toContain('>Ultra</span>')
    expect(html).toContain('Ultra · 快速模式已开启')
    expect(html).toContain('data-fast-mode-badge')
    expect(html).toContain('data-fusion-worker-trigger')
    expect(html).not.toContain('persistent-mark')
  })

  test('持久模式与 Fusion 可并存，实际工具栏同时展示 Fast 提示和两个失效模型的重选入口', async () => {
    const { store, first, session } = setup({ persistentMode: true, fusionWorker: { channelId: 'gone', modelId: 'old-worker' } })
    store.set(channelsLoadedAtom, true)
    await saveChatMode(store, 'a', 'fusion', async () => ({ ...first, chatMode: 'fusion', permissionMode: 'bypassPermissions' }))
    const html = renderControls(store, session())
    expect(html).toContain('对话模式：Fusion')
    expect(html).toContain('主模型：old-main（模型或渠道不可用，请重新选择）')
    expect(html).toContain('data-fusion-worker-trigger="unavailable"')
    expect(html).toContain('子 Agent：old-worker')
    expect(html).toContain('Persistent · 持久模式 · 快速模式已开启')
    expect(html).toContain('data-fast-mode-badge')
  })
})
