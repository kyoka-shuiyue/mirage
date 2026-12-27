import { expect, test } from 'bun:test'
import { join } from 'node:path'

// 其他测试会模拟 Pi SDK。通过本地 SSE 服务验证真实 SDK 的场景都在独立进程运行。
test.each([
  ['pi-feedback.integration.ts', 21],
  ['pi-creative-review.integration.ts', 33],
  ['pi-tab-review.integration.ts', 14],
] as const)('使用真实 Pi 隔离验证 %s 的反馈、停止与恢复', async (file, minimum) => {
  const child = Bun.spawn([process.execPath, 'test', join(import.meta.dir, file)], {
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  if (code !== 0) throw new Error(stdout + stderr)
  const summary = stdout + stderr
  // 匹配完整统计行，避免 “14 pass” 被误读为 “4 pass”。
  expect(Number(summary.match(/^\s*(\d+) pass\s*$/m)?.[1])).toBeGreaterThanOrEqual(minimum)
  expect(summary).toMatch(/^\s*0 fail\s*$/m)
}, 240_000)
