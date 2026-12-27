/**
 * 目标模式的会话目标工具（本地改版）
 *
 * 只有 chatMode === 'goal' 才注入这三个工具；其它模式下它们根本不出现在 Agent
 * 的工具集里，因此不会污染 Build / 计划模式的提示词。
 *
 * 状态是会话级持久化的，重启会话后仍能看到同一个目标。但"什么时候继续跑下一轮"
 * 不由这里决定 —— 本模块没有任何自动续跑能力。
 */

import type { PiToolFactory } from './pi-tool-definition'
import { Type } from 'typebox'
import type { ToolDefinition } from '@earendil-works/pi-coding-agent'
import type { AgentToolResult } from '@earendil-works/pi-agent-core'
import type { PromaChatMode } from '@proma/shared'
import {
  createSessionGoal,
  getSessionGoal,
  updateSessionGoalStatus,
} from '../session-goal-service'

/** 与 pi-builtin-tools.ts 同一形状；那边是局部类型，这里同样就地声明 */

export interface PiGoalToolsContext {
  sessionId: string
  chatMode?: PromaChatMode
  triggeredBy?: 'user' | 'automation' | 'delegation' | 'external'
}

function jsonResult(payload: unknown): AgentToolResult<unknown> {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    details: payload,
  }
}

function assertNonBlank(value: string | undefined, field: string): string {
  const trimmed = value?.trim()
  if (!trimmed) throw new Error(`${field} 不能为空`)
  return trimmed
}

export function buildSessionGoalTools(sdk: PiToolFactory, ctx: PiGoalToolsContext): ToolDefinition[] {
  if (ctx.chatMode !== 'goal' || ctx.triggeredBy === 'delegation') return []

  return [
    sdk.defineTool({
      name: 'proma_goal_get',
      label: '读取目标',
      description: '读取当前会话钉住的目标、阶段、已用轮次与轮次上限。仅目标模式可用。',
      parameters: Type.Object({}),
      async execute() {
        return jsonResult({ goal: getSessionGoal(ctx.sessionId) ?? null })
      },
    }),
    sdk.defineTool({
      name: 'proma_goal_create',
      label: '创建目标',
      description: '在当前会话钉住一个目标，作为后续多轮工作的唯一准绳。已有未完成目标时会失败，需先完成或清除。仅目标模式可用。',
      promptSnippet: '当用户给出一个需要多轮推进才完成的诉求时，先把目标钉下来再动手；objective 要写清可判定的成功标准，不要写成一句待办。',
      parameters: Type.Object({
        objective: Type.String({ description: '目标原文，包含可判定的成功标准' }),
        maxRounds: Type.Optional(Type.Number({ description: '轮次上限，默认 24，允许 1–200' })),
      }),
      async execute(_id: string, params: unknown) {
        const { objective, maxRounds } = params as { objective?: string; maxRounds?: number }
        return jsonResult({ goal: createSessionGoal(ctx.sessionId, assertNonBlank(objective, 'objective'), maxRounds) })
      },
    }),
    sdk.defineTool({
      name: 'proma_goal_update',
      label: '变更目标状态',
      description: '把当前目标标记为完成或受阻。连续几轮没有实质推进时必须标受阻并说明原因，不要猜着继续跑。仅目标模式可用。',
      promptSnippet: '完成时用 complete；被信息缺失、权限、外部条件或反复无进展卡住时用 blocked 并给出 blockerReason。',
      parameters: Type.Object({
        status: Type.Union([Type.Literal('complete'), Type.Literal('blocked')]),
        blockerReason: Type.Optional(Type.String({ description: 'status 为 blocked 时必填的原因' })),
      }),
      async execute(_id: string, params: unknown) {
        const { status, blockerReason } = params as { status?: 'complete' | 'blocked'; blockerReason?: string }
        if (status !== 'complete' && status !== 'blocked') throw new Error('status 只能是 complete 或 blocked')
        return jsonResult({ goal: updateSessionGoalStatus(ctx.sessionId, status, blockerReason) })
      },
    }),
  ]
}
