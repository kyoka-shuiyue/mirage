import { expect, test } from 'bun:test'
import { join } from 'node:path'

// SDK 与 Electron 的 mock 留在独立进程，避免与其他主进程测试的 module mock 串线。
test('Given 真实 Pi OAuth When 验证授权回传与取消边界 Then 全部隔离 BDD 回归通过', async () => {
  const child = Bun.spawn([
    process.execPath, 'test', join(import.meta.dir, 'codex-oauth-service.integration.ts'),
  ], { stdout: 'pipe', stderr: 'pipe' })
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  const output = `${stdout}${stderr}`
  if (exitCode !== 0) throw new Error(output)
  expect(output).toContain('10 pass')
  expect(output).toContain('0 fail')
}, 30_000)
