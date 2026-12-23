import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** 源码结构检查：交互行为本身由真实 Electron 渲染验证，这里锁住「不能悄悄退回去」的几条约定。 */
const read = (file: string): string => readFileSync(join(import.meta.dir, file), 'utf-8')

const popover = read('AgentThinkingPopover.tsx')
const agentView = read('AgentView.tsx')
const modelControls = read('AgentModelControls.tsx')
const fusionSelector = read('FusionWorkerSelector.tsx')
const chatInput = read('../chat/ChatInput.tsx')

describe('Agent 模式的 IPC 边界', () => {
  test('思考档位与协作模式只走一次选择接口，聊天面板没有协作刻度', () => {
    expect(agentView).toContain('updateSessionThinkingSelection(sessionId, selection)')
    expect(agentView).not.toContain('updateSessionUltraMode(')
    expect(agentView).not.toContain('updateSessionReasoningLevel(')
    expect(read('../chat/ChatThinkingPopover.tsx')).not.toMatch(/Persistent|persistent|Ultra|ultra/)
  })

  test('桌面发送、排队、压缩和重试不再传递旧的权限覆盖值', () => {
    expect(agentView).toContain('submitOrEnqueueAgentMessage(')
    expect(agentView).toContain('sendAgentMessage(')
    expect(agentView).not.toContain('permissionModeOverride')
  })
})

describe('思考强度面板：点击打开，不再靠悬停', () => {
  test('Given 思考面板源码 When 检查 Then 没有任何 hover 开合逻辑', () => {
    expect(popover).not.toContain('onMouseEnter')
    expect(popover).not.toContain('onMouseLeave')
    expect(popover).not.toContain('hoverTimeout')
    expect(popover).not.toContain('preventHoverPopoverFocusRestore')
  })

  test('Given 思考面板源码 When 检查 Then 用受控 Popover，由触发按钮的原生点击切换', () => {
    expect(popover).toContain('<Popover open={open} onOpenChange={setOpen}>')
    expect(popover).toContain('<PopoverTrigger asChild>')
    const button = popover.slice(popover.indexOf('<Button'), popover.indexOf('</Button>'))
    // 点脑图标只开关面板；关闭 / 开启思考在面板里做（滑条的「关闭」刻度或开关）
    expect(button).not.toContain('onClick')
  })

  test('Given 思考面板源码 When 检查 Then 悬停只出 Tooltip，且面板打开时压住 Tooltip', () => {
    expect(popover).toContain('<Tooltip open={tooltipOpen}')
    expect(popover).toContain('setTooltipOpen(nextOpen && !open)')
  })

  test('Given 快速模式开启 When 渲染脑图标 Then 有 9px 闪电角标并写明「快速模式已开启」', () => {
    expect(popover).toContain('data-fast-mode-badge')
    expect(popover).toContain('!size-[9px]')
    expect(popover).toContain('FAST_MODE_ENABLED_LABEL')
  })
})

describe('输入工具栏：快速 / 标准文字按钮已移除', () => {
  test('Agent 与 Chat 始终把思考强度留在主行，附件保留在「更多」，不再提供听写', () => {
    for (const view of [agentView, chatInput]) {
      expect(view).toMatch(/key: 'thinking',\s*placement: 'pinned'/)
      expect(view).not.toMatch(/SpeechButton|key: 'speech'/)
      expect(view).toMatch(/key: 'attach(?:-content)?',\s*placement: 'menu'/)
    }
  })

  test('Given AgentView 源码 When 检查 Then 不再有 codex-fast-mode 工具栏项与「快速 / 标准」文字', () => {
    expect(agentView).not.toContain('codex-fast-mode')
    expect(agentView).not.toContain("'快速' : '标准'")
  })

  test('Given AgentView 源码 When 检查 Then 快速模式仍可在思考面板头部的闪电按钮里开关', () => {
    expect(agentView).toContain('fastMode: isCodexFastModeAvailable')
    expect(agentView).toContain('handleCodexFastModeChange')
  })
})

describe('Fusion 模式：右下角的主模型与子 Agent 选择器', () => {
  test('Given AgentView 源码 When 检查 Then 右下角由 AgentModelControls 渲染', () => {
    expect(agentView).toContain('<AgentModelControls')
    expect(agentView).not.toContain('<ModelSelector')
  })

  test('Given AgentModelControls 源码 When 检查 Then 子 Agent 选择器只在 Fusion 模式出现，主模型选择器保持原行为', () => {
    expect(modelControls).toContain('shouldShowFusionWorkerPicker(chatMode)')
    expect(modelControls).toContain('{fusion && (')
    expect(modelControls).toContain('<ModelSelector')
    expect(modelControls).toContain('useSharedOpenState={useSharedOpenState}')
  })

  test('Given 子 Agent 选择器源码 When 检查 Then 乐观更新、失败只回滚该字段并 toast', () => {
    expect(fusionSelector).toContain('updateSessionFusionWorker(sessionId, next)')
    expect(fusionSelector).toContain("saveSessionSetting(store, sessionId, 'worker'")
    expect(fusionSelector).toContain('updateSessionsFusionWorker(prev, sessionId, value)')
    expect(fusionSelector).toContain("toast.error('子 Agent 模型切换失败'")
    expect(fusionSelector).toContain('FUSION_WORKER_THINKING_HINT')
    expect(fusionSelector).toContain('FUSION_WORKER_FOLLOW_LABEL')
  })
})
