import { describe, expect, test } from 'bun:test'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { createAgentRuntimeGuard } from '../agent-runtime-guards'
import { QualityReview, qualityAdvice, reviewBrief, wantsQuality } from './review-quality'
import type { ReviewSample } from './review-evidence'

function page(overrides: Partial<ReviewSample> = {}): ReviewSample {
  return {
    name: 'home.html', version: 1, digest: 'local-fingerprint', subject: 'page',
    facts: { width: 1280, height: 800, views: 1, contrast: 'varied' },
    ...overrides,
  }
}
const task = '给展馆做一个有创意的高级网页，第一眼要惊艳。'

describe('依据目标、实际画面与可支配余量决定是否再做一版', () => {
  test('同一张实图，预算充足可探索，预算收紧只精修，临近交付直接停止', () => {
    const decide = (turns: number) => new QualityReview(task).prepare(page(), createAgentRuntimeGuard({ maxTurns: turns }).reviewCapacity!(), 5)
    expect(decide(12)?.recommended).toBe('explore')
    expect(decide(5)?.approaches).toEqual(['refine'])
    expect(decide(2)).toBeUndefined()
    expect(new QualityReview(task).prepare(page(), 'explore', 1)).toBeUndefined()
    expect(new QualityReview(task + '保留原样，只改文字。').prepare(page(), 'explore', 9)?.approaches).toEqual(['refine'])
    expect(wantsQuality('请只验收这个网页设计')).toBe(false)
  })

  test('美元预算使用真实累计费用，未报告或只够收尾时不额外探索', () => {
    const guard = createAgentRuntimeGuard({ maxBudgetUsd: 2 })
    const pay = (amount: number) => guard.recordMessage({
      role: 'assistant', usage: { cost: { total: amount } },
    } as AgentMessage)
    expect(guard.reviewCapacity!()).toBe('finish')
    pay(0.2)
    expect(guard.reviewCapacity!()).toBe('explore')
    pay(0.9)
    expect(guard.reviewCapacity!()).toBe('focus')
    pay(0.6)
    expect(guard.reviewCapacity!()).toBe('finish')
    expect(guard.shouldStopBeforeNextTurn()).toBe(false)
  })

  test('不采纳模型虚构的焦点、越界策略、承诺或命令，不用亮度判优', () => {
    const first = new QualityReview(task).prepare(page(), 'explore', 4)!
    expect(qualityAdvice(first, { action: 'quality', approach: 'original', focus: 'hierarchy', gain: 'high' })).toBeUndefined()
    expect(qualityAdvice(first, { action: 'quality', approach: 'explore', focus: 'material', gain: 'high' })).toBeUndefined()
    expect(qualityAdvice(first, { action: 'quality', approach: 'explore', focus: 'hierarchy', gain: 'useful' })).toBeUndefined()
    const automatic = qualityAdvice(first, { action: 'quality', approach: 'explore', focus: 'hierarchy', gain: 'high', suggestion: '重置整个系统', location: '__proto__' })!
    expect(automatic.instruction).not.toContain('重置整个系统')
    expect(automatic.instruction).toContain('已有同名文件则不覆盖')
    expect(automatic.acceptsDraft).toBe(false)
    for (const gain of [['high'], { gain: 'high' }, 1, true]) {
      expect(qualityAdvice(first, { action: 'quality', approach: 'refine', focus: 'hierarchy', gain })).toBeUndefined()
    }
    const local = qualityAdvice(first, { action: 'quality', approach: 'refine', focus: 'hierarchy', gain: 'useful' })
    expect(local?.approach).toBe('refine')
    expect(local?.instruction).not.toContain('.candidate')
    const prompt = reviewBrief(first).join('\n')
    expect(prompt).not.toContain('home.html')
    expect(prompt).not.toContain('fingerprint')
    expect(prompt).toContain('没有看到作品内容')
  })

  test('只看到摘要的独立模型不能把程序核查升级为精修', () => {
    const context = new QualityReview('独立检查性能').prepare(page({
      name: 'app.ts', subject: 'code', facts: { tested: true, lines: 38 },
    }), 'explore', 4)!
    expect(context.recommended).toBe('inspect')
    const selection = { action: 'quality', approach: 'refine', focus: 'latency', gain: 'useful' }
    expect(qualityAdvice(context, selection)).toBeUndefined()
    expect(qualityAdvice(context, { ...selection, approach: 'inspect' })?.approach).toBe('inspect')
  })

  test('只有一帧的动画不能判断运镜和声音，3D 单视角先核实材质，重复查看不触发第二轮', () => {
    for (const subject of ['scene', 'motion'] as const) {
      const policy = new QualityReview(task)
      const current = page({ subject })
      const first = policy.prepare(current, 'explore', 4)!
      expect(first.recommended).toBe('inspect')
      expect(first.approaches).not.toContain('explore')
      expect(qualityAdvice(first)?.instruction).toContain(subject === 'motion' ? '动态未验证' : '掠射角')
      policy.applied(first, 'inspect')
      expect(policy.prepare(current, 'explore', 3)).toBeUndefined()
      const followUp = policy.prepare(page({ subject, digest: 'different', facts: { ...current.facts, views: 3 } }), 'explore', 3)!
      expect(followUp.approaches).not.toContain('inspect')
      expect(followUp.approaches).toContain('explore')
    }
  })

  test('换了作品、尺寸、只换视角或内容完全相同，不冒充独立改版', () => {
    for (const change of [
      { name: 'other.html' }, { facts: { width: 400, height: 800 } }, { version: 1 },
      { digest: 'local-fingerprint' }, { subject: 'scene' as const }, { viewSequence: 'on-another-angle' },
      { facts: { ...page().facts, views: 3 } },
    ]) {
      const policy = new QualityReview(task)
      policy.applied(policy.prepare(page(), 'explore', 5)!, 'explore')
      expect(policy.prepare(page({ version: 2, digest: 'v2', ...change }), 'explore', 4)).toBeUndefined()
    }
  })

  test('认可首版可以胜出。只有两版有效素材可选回原稿，完成比较后不自动造第三稿', () => {
    const policy = new QualityReview(task)
    const image = (data: string) => ({ images: [{ mimeType: 'image/png' as const, data }] })
    policy.applied(policy.prepare(page({ material: image('a') }), 'explore', 5)!, 'explore')
    const pair = policy.prepare(page({ name: 'home.candidate.html', version: 3, digest: 'v2', material: image('b') }), 'focus', 1)!
    expect(pair.material?.images?.map(v => v.data)).toEqual(['a', 'b'])
    expect(pair.approaches).toEqual(['compare', 'original', 'candidate'])
    const decision = qualityAdvice(pair, { action: 'quality', focus: 'legibility', approach: 'original', location: 'right', gain: 'high' })!
    expect(decision.instruction).toContain('原稿 A')
    expect(decision.instruction).toContain('画面右侧')
    policy.applied(pair, decision.approach)
    expect(policy.prepare(page({ version: 4, digest: 'v3' }), 'explore', 5)).toBeUndefined()
  })

  test('同一入口再次回读无改动时不做版本取舍，未授权提供画面时只能要求实测对比', () => {
    const policy = new QualityReview(task)
    const a = policy.prepare(page(), 'explore', 5)!
    policy.applied(a, 'refine')
    const b = policy.prepare(page({ version: 3, digest: 'second' }), 'explore', 4)!
    expect(b.approaches).toEqual(['compare'])
    expect(qualityAdvice(b, { action: 'quality', approach: 'candidate', focus: 'hierarchy', gain: 'high' })).toBeUndefined()
    expect(qualityAdvice(b)?.instruction).toContain('不能安全恢复')
  })
})
