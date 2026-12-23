import { expect, test } from 'bun:test'
import { join } from 'node:path'

// 其他测试会 mock Pi SDK；feedback lifecycle 使用真实 SDK，在独立进程执行。
test('给定真实 Pi 与本地 SSE fixture，隔离验证重试、输入回执和工具停止反馈', async () => {
  const child = Bun.spawn([process.execPath, 'test', join(import.meta.dir, 'pi-feedback.integration.ts')], {
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  if (code !== 0) throw new Error(stdout + stderr)
  expect(stdout + stderr).toContain('4 pass')
  expect(stdout + stderr).toContain('0 fail')
}, 240_000)
