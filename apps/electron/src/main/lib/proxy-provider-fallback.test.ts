import { expect, test } from 'bun:test'
import { join } from 'node:path'

// 配置路径与系统代理检测的 mock 只在独立进程生效，避免污染其他测试。
test('ChatGPT 订阅在 Mirage 代理关闭时回退系统代理，其他渠道不变', async () => {
  const child = Bun.spawn([
    process.execPath, 'test', join(import.meta.dir, 'proxy-provider-fallback.integration.ts'),
  ], { stdout: 'pipe', stderr: 'pipe' })
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  const output = `${stdout}${stderr}`
  if (exitCode !== 0) throw new Error(output)
  expect(output).toContain('3 pass')
  expect(output).toContain('0 fail')
}, 45_000)
