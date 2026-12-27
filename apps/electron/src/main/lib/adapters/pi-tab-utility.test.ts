import { expect, test } from 'bun:test'
import { join } from 'node:path'

// 只在独立进程里替换 Pi、Electron 客户端和 parentPort，避免影响同一批次的真实 Pi 测试。
test('Tab 复核在主进程与 utility 之间只处理本轮有效请求', async () => {
  const child = Bun.spawn([process.execPath, '--no-env-file', '--no-install', 'test', join(import.meta.dir, 'pi-tab-utility.integration.ts')], {
    stdout: 'pipe', stderr: 'pipe',
  })
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  const summary = stdout + stderr
  if (code !== 0) throw new Error(summary)
  expect(Number(summary.match(/^\s*(\d+) pass\s*$/m)?.[1])).toBeGreaterThanOrEqual(14)
  expect(summary).toMatch(/^\s*0 fail\s*$/m)
}, 60_000)
