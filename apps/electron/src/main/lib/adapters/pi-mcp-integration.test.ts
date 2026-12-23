import { expect, test } from 'bun:test'
import { join } from 'node:path'

// 其他适配器测试会替换 SDK；这里验证真实 Pi 多轮工具注册、权限与取消。
test('给定本地 MCP 和模型，按需连接能在同一轮使用并隔离故障与取消', async () => {
  const child = Bun.spawn([process.execPath, 'test', join(import.meta.dir, 'pi-mcp.integration.ts')], {
    stdout: 'pipe', stderr: 'pipe',
  })
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  if (code !== 0) throw new Error(stdout + stderr)
  expect(stdout + stderr).toContain('0 fail')
}, 60_000)
