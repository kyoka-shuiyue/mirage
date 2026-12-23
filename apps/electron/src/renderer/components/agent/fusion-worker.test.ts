import { describe, expect, test } from 'bun:test'
import type { AgentSessionMeta, ModelOption } from '@proma/shared'
import {
  FUSION_WORKER_FOLLOW_LABEL,
  applyFusionWorker,
  describeFusionWorkerTrigger,
  isSameModelRef,
  normalizeFusionWorker,
  resolveFusionWorker,
  shouldShowFusionWorkerPicker,
  toFusionWorkerPayload,
  updateSessionsFusionWorker,
} from './fusion-worker'

const options: ModelOption[] = [
  { channelId: 'openai', channelName: 'OpenAI', modelId: 'gpt-6.1', modelName: 'GPT-6.1', provider: 'openai' },
  { channelId: 'deepseek', channelName: 'DeepSeek', modelId: 'deepseek-v4.1-flash', modelName: 'DeepSeek V4.1 Flash', provider: 'deepseek' },
]

function session(id: string, extra: Partial<AgentSessionMeta> = {}): AgentSessionMeta {
  return { id, title: id, createdAt: 1, updatedAt: 1, ...extra } as AgentSessionMeta
}

describe('子 Agent 选择器的显示时机', () => {
  test('只有 Fusion 模式显示', () => {
    expect(shouldShowFusionWorkerPicker('fusion')).toBe(true)
    for (const mode of ['build', 'plan', 'goal', undefined] as const) {
      expect(shouldShowFusionWorkerPicker(mode)).toBe(false)
    }
  })
})

describe('子 Agent 设置与可选模型的对应', () => {
  test('只有未设置时才跟随主模型，信息不完整的旧配置应保留重选入口', () => {
    expect(resolveFusionWorker(undefined, options)).toEqual({ kind: 'follow' })
    expect(resolveFusionWorker(null, options)).toEqual({ kind: 'follow' })
    const invalid = resolveFusionWorker({ channelId: '', modelId: 'x' }, options)
    expect(invalid.kind).toBe('unavailable')
    expect(describeFusionWorkerTrigger(invalid, '主模型').tooltip).toContain('信息不完整')
    expect(normalizeFusionWorker({ channelId: 'openai', modelId: ' ' })).toEqual({ channelId: 'openai', modelId: '' })
  })

  test('设成某个渠道的某个模型时，渠道与模型 ID 要同时匹配（不同渠道的同名模型不混淆）', () => {
    const resolved = resolveFusionWorker({ channelId: 'deepseek', modelId: 'deepseek-v4.1-flash' }, options)
    expect(resolved.kind).toBe('model')
    expect(resolved.kind === 'model' && resolved.option.channelName).toBe('DeepSeek')
    expect(resolveFusionWorker({ channelId: 'openai', modelId: 'deepseek-v4.1-flash' }, options).kind).toBe('unavailable')
  })

  test('所选模型已被停用或渠道已删除时标成不可用，并保留原引用', () => {
    const resolved = resolveFusionWorker({ channelId: 'gone', modelId: 'old-model' }, options)
    expect(resolved).toEqual({ kind: 'unavailable', ref: { channelId: 'gone', modelId: 'old-model' } })
  })

  test('isSameModelRef 对空值一律不相等', () => {
    expect(isSameModelRef(null, null)).toBe(false)
    expect(isSameModelRef({ channelId: 'a', modelId: 'b' }, { channelId: 'a', modelId: 'b' })).toBe(true)
    expect(isSameModelRef({ channelId: 'a', modelId: 'b' }, { channelId: 'a', modelId: 'c' })).toBe(false)
  })
})

describe('触发按钮上的文字', () => {
  test('跟随主模型：显示固定文案，悬停提示带上主模型名', () => {
    const text = describeFusionWorkerTrigger({ kind: 'follow' }, 'GPT-6.1')
    expect(text.label).toBe(FUSION_WORKER_FOLLOW_LABEL)
    expect(text.tooltip).toBe('子 Agent：跟随主模型（GPT-6.1）')
    expect(text.warning).toBe(false)
    expect(describeFusionWorkerTrigger({ kind: 'follow' }, undefined).tooltip).toBe('子 Agent：跟随主模型')
  })

  test('具体模型：显示模型名，悬停提示带渠道', () => {
    const text = describeFusionWorkerTrigger({ kind: 'model', option: options[1]! }, 'GPT-6.1')
    expect(text.label).toBe('DeepSeek V4.1 Flash')
    expect(text.tooltip).toBe('子 Agent：DeepSeek · DeepSeek V4.1 Flash')
  })

  test('已不可用：用警示样式，并提示重新选择', () => {
    const text = describeFusionWorkerTrigger({ kind: 'unavailable', ref: { channelId: 'gone', modelId: 'old-model' } }, 'GPT-6.1')
    expect(text.warning).toBe(true)
    expect(text.label).toBe('old-model（已停用）')
    expect(text.tooltip).toContain('old-model')
    expect(text.tooltip).toContain('重新选择')
  })
})

describe('选择后写入的内容与乐观更新', () => {
  test('选具体模型 → {channelId, modelId}；选「跟随主模型」→ null', () => {
    expect(toFusionWorkerPayload(options[0]!)).toEqual({ channelId: 'openai', modelId: 'gpt-6.1' })
    expect(toFusionWorkerPayload(null)).toBeNull()
  })

  test('只改目标会话的 fusionWorker，其他会话与字段保持不变', () => {
    const sessions = [session('a', { codexFastMode: true }), session('b', { fusionWorker: { channelId: 'x', modelId: 'y' } })]
    const next = updateSessionsFusionWorker(sessions, 'a', { channelId: 'openai', modelId: 'gpt-6.1' })
    expect(next[0]).toMatchObject({ id: 'a', codexFastMode: true, fusionWorker: { channelId: 'openai', modelId: 'gpt-6.1' } })
    expect(next[1]).toBe(sessions[1]!)
  })

  test('选「跟随主模型」会删掉字段而不是留下 undefined 键', () => {
    const cleared = applyFusionWorker(session('a', { fusionWorker: { channelId: 'x', modelId: 'y' } }), null)
    expect('fusionWorker' in cleared).toBe(false)
  })

  test('回滚子模型保留并发改名和持久模式开关', () => {
    const before = session('a', { fusionWorker: { channelId: 'x', modelId: 'y' } })
    const optimistic = updateSessionsFusionWorker([before], 'a', null)
    expect(optimistic[0]!.fusionWorker).toBeUndefined()
    const rolledBack = updateSessionsFusionWorker([{ ...optimistic[0]!, title: '新标题', persistentMode: true }], 'a', before.fusionWorker!)
    expect(rolledBack[0]).toMatchObject({ title: '新标题', persistentMode: true })
    expect(rolledBack[0]!.fusionWorker).toEqual({ channelId: 'x', modelId: 'y' })
  })

  test('会话不存在时原样返回同一个数组', () => {
    const sessions = [session('a')]
    expect(updateSessionsFusionWorker(sessions, 'zzz', null)).toBe(sessions)
  })
})
