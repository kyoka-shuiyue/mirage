import { expect, test } from 'bun:test'
import { join } from 'node:path'

// 生图服务与视觉助手的 mock 只在独立进程生效，避免污染其他测试。
test('给定 mock 的生图与视觉服务，GenerateImage 自检闭环与重生上限均通过', async () => {
  const child = Bun.spawn([
    process.execPath, 'test', join(import.meta.dir, 'pi-image-generation-tools.integration.ts'),
  ], { stdout: 'pipe', stderr: 'pipe' })
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  const output = `${stdout}${stderr}`
  if (exitCode !== 0) throw new Error(output)
  expect(output).toContain('7 pass')
  expect(output).toContain('0 fail')
}, 45_000)
