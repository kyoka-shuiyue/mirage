import { expect, test } from 'bun:test'
import { join } from 'node:path'

// 单独进程替换磁盘和渠道服务，避免与其他测试的模块缓存互相污染。
test('在隔离进程中验证协作工具的真实参数、回调、阻塞和续跑', async () => {
  const child = Bun.spawn([process.execPath, 'test', join(import.meta.dir, 'agent-collaboration-tools.integration.ts')], {
    stdout: 'pipe', stderr: 'pipe',
  })
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  if (code !== 0) throw new Error(stdout + stderr)
  expect(stdout + stderr).toContain('0 fail')
}, 30_000)
