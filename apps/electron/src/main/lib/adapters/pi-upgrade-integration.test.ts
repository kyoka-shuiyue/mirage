import { expect, test } from 'bun:test'
import { join } from 'node:path'

// 其他测试会 mock Pi SDK；真实 SDK 会话必须在独立进程验证。
test('给定真实 Pi，隔离验证 Mirage 工具循环、会话恢复、压缩、指令和 Codex 请求', async () => {
  const child = Bun.spawn([process.execPath, 'test', join(import.meta.dir, 'pi-upgrade.integration.ts')], { stdout: 'pipe', stderr: 'pipe' })
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  if (code !== 0) throw new Error(stdout + stderr)
  expect(stdout + stderr).toContain('2 pass')
  expect(stdout + stderr).toContain('0 fail')
}, 60_000)
