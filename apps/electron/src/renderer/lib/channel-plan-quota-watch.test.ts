import { expect, setSystemTime, test } from 'bun:test'
import type { ChannelPlanQuotaResult } from '@proma/shared'
import { fetchChannelPlanQuota, watchChannelPlanQuota } from './channel-plan-quota'

test('失败 15 秒重试，成功 60 秒刷新，可强制重试，卸载后清理定时器', async () => {
  const oldWindow = globalThis.window
  const oldSet = globalThis.setTimeout
  const oldClear = globalThis.clearTimeout
  const scheduled: { callback: () => void; delay: number }[] = []
  const cleared: unknown[] = []
  const received: ChannelPlanQuotaResult[] = []
  let calls = 0
  let stop = () => {}
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
  try {
    setSystemTime(new Date('2026-11-13T00:00:00Z'))
    globalThis.window = { electronAPI: { getChannelPlanQuota: async () => ({ supported: ++calls > 1, provider: 'openai-codex', windows: [], updatedAt: Date.now() }) } } as never
    globalThis.setTimeout = ((callback: () => void, delay: number) => {
      scheduled.push({ callback, delay })
      return scheduled.length
    }) as unknown as typeof setTimeout
    globalThis.clearTimeout = ((id: unknown) => { cleared.push(id) }) as typeof clearTimeout
    stop = watchChannelPlanQuota('watch-fixture', 1, result => received.push(result))
    await flush()
    expect(calls).toBe(1)
    expect(scheduled[0]?.delay).toBe(15_000)
    setSystemTime(new Date('2026-11-13T00:00:16Z'))
    scheduled[0]!.callback()
    await flush()
    expect(calls).toBe(2)
    expect(scheduled[1]?.delay).toBe(60_000)
    await fetchChannelPlanQuota('watch-fixture', 1)
    expect(calls).toBe(2)
    await fetchChannelPlanQuota('watch-fixture', 1, true)
    expect(calls).toBe(3)
    stop()
    expect(cleared).toContain(2)
    expect(received.map(result => result.supported)).toEqual([false, true])
  } finally {
    stop()
    globalThis.window = oldWindow
    globalThis.setTimeout = oldSet
    globalThis.clearTimeout = oldClear
    setSystemTime()
  }
})
