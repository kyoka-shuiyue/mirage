import { expect, test } from 'bun:test'
import { join } from 'node:path'

// Electron 与主进程配置 mock 只在独立进程生效，避免污染其他测试。
test('给定隔离的生图 API，配置、权限、取消与图片落盘边界均通过', async () => {
  const child = Bun.spawn([
    process.execPath, 'test', join(import.meta.dir, 'image-generation-service.integration.ts'),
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
}, 45_000)
