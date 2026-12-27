import { describe, expect, test } from 'bun:test'
import { AGENT_RUNTIME_METHODS } from '@proma/shared'
import { getParentRequestTimeoutMs } from './agent-runtime-request-timeout'

describe('Agent Runtime 请求超时', () => {
  for (const action of ['wait_for_delegations', 'continue_delegation', 'delegate_agents']) {
    test(`给定 ${action}，跨进程等待遵守一小时默认、两小时上限并留出返回余量`, () => {
      const toolName = `mcp__collaboration__${action}`
      const timeout = (timeoutSeconds?: number) => getParentRequestTimeoutMs(
        AGENT_RUNTIME_METHODS.CAPABILITY_CUSTOM_TOOL, { toolName, input: { timeoutSeconds, waitForCompletion: action === 'delegate_agents' } },
      )
      expect(timeout()).toBe(3_630_000)
      expect(timeout(5400)).toBe(5_430_000)
      expect(timeout(180)).toBe(210_000)
      expect(timeout(7200)).toBe(7_230_000)
      expect(timeout(99_999)).toBe(7_230_000)
      expect(timeout(Number.NaN)).toBe(timeout())
      expect(timeout(0)).toBe(120_000)
      expect(getParentRequestTimeoutMs(AGENT_RUNTIME_METHODS.CAPABILITY_CAN_USE_TOOL, { toolName })).toBe(120_000)
      expect(getParentRequestTimeoutMs(AGENT_RUNTIME_METHODS.CAPABILITY_CUSTOM_TOOL, { toolName: action })).toBe(120_000)
    })
  }

  test('仅批量委派显式要求等齐时才延长工具请求时限', () => {
    const toolName = 'mcp__collaboration__delegate_agents'
    for (const waitForCompletion of [undefined, false, 'true', 1]) {
      expect(getParentRequestTimeoutMs(AGENT_RUNTIME_METHODS.CAPABILITY_CUSTOM_TOOL, {
        toolName, input: { waitForCompletion, timeoutSeconds: 7200 },
      })).toBe(120_000)
    }
    expect(getParentRequestTimeoutMs(AGENT_RUNTIME_METHODS.CAPABILITY_CUSTOM_TOOL, {
      toolName: 'mcp__collaboration__delegate_agent', input: { waitForCompletion: true },
    })).toBe(120_000)
    expect(getParentRequestTimeoutMs(AGENT_RUNTIME_METHODS.CAPABILITY_CAN_USE_TOOL, {
      toolName, input: { waitForCompletion: true },
    })).toBe(120_000)
  })

  test('GenerateImage customTool 等待五分钟', () => {
    expect(getParentRequestTimeoutMs(AGENT_RUNTIME_METHODS.CAPABILITY_CUSTOM_TOOL, { toolName: 'GenerateImage' })).toBe(5 * 60_000)
    expect(getParentRequestTimeoutMs(AGENT_RUNTIME_METHODS.CAPABILITY_CAN_USE_TOOL, { toolName: 'GenerateImage' })).toBe(120_000)
  })

  test('AskUserQuestion 保留原有十五分钟交互边界', () => {
    expect(getParentRequestTimeoutMs(AGENT_RUNTIME_METHODS.CAPABILITY_CAN_USE_TOOL, { toolName: 'AskUserQuestion' })).toBe(15 * 60_000)
    expect(getParentRequestTimeoutMs(AGENT_RUNTIME_METHODS.CAPABILITY_CUSTOM_TOOL, { toolName: 'AskUserQuestion' })).toBe(120_000)
  })

  test('其他能力仍使用两分钟默认超时', () => {
    expect(getParentRequestTimeoutMs(AGENT_RUNTIME_METHODS.CAPABILITY_CUSTOM_TOOL, { toolName: 'OtherTool' })).toBe(120_000)
    expect(getParentRequestTimeoutMs(AGENT_RUNTIME_METHODS.CAPABILITY_CAN_USE_TOOL, { toolName: 'Bash' })).toBe(120_000)
    expect(getParentRequestTimeoutMs(AGENT_RUNTIME_METHODS.QUERY_START, { toolName: 'GenerateImage' })).toBe(120_000)
  })
})
