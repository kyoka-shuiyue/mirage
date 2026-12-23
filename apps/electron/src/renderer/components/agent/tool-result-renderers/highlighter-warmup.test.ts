import { describe, expect, test } from 'bun:test'
import { WARMUP_SAMPLES, createWarmupRunner } from './highlighter-warmup'

describe('高亮器预热', () => {
  test('每一步之前都先等一次空闲，按顺序依次执行', async () => {
    const events: string[] = []
    const runner = createWarmupRunner(
      [async () => { events.push('step-1') }, async () => { events.push('step-2') }],
      async () => { events.push('idle') },
    )
    await runner.start()
    expect(events).toEqual(['idle', 'step-1', 'idle', 'step-2'])
  })

  test('重复启动只会执行一遍', async () => {
    let runs = 0
    const runner = createWarmupRunner([async () => { runs += 1 }], async () => undefined)
    expect(runner.hasStarted()).toBe(false)
    await Promise.all([runner.start(), runner.start()])
    await runner.start()
    expect(runs).toBe(1)
    expect(runner.hasStarted()).toBe(true)
  })

  test('某一步失败不会中断后面的步骤，也不会抛出', async () => {
    const events: string[] = []
    const runner = createWarmupRunner(
      [
        async () => { throw new Error('语言加载失败') },
        async () => { events.push('after-failure') },
      ],
      async () => undefined,
    )
    await runner.start()
    expect(events).toEqual(['after-failure'])
  })

  test('预热的语言覆盖工具结果里最常见的几种', () => {
    const langs = WARMUP_SAMPLES.map((sample) => sample.lang)
    for (const expected of ['typescript', 'tsx', 'json', 'bash', 'markdown']) {
      expect(langs).toContain(expected as (typeof langs)[number])
    }
    // 示例要很短：它只用来触发语法编译，不应成为新的卡顿来源
    for (const sample of WARMUP_SAMPLES) expect(sample.code.length).toBeLessThan(200)
  })
})
