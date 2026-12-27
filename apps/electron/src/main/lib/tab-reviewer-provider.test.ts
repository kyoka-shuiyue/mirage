import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'

// 渠道替身和网络拦截只存在于子进程内，避免污染其它 Pi 测试。
test('隔离验证 Tab 复核的真实 Pi 请求、取消和用量', async () => {
  const home = join(tmpdir(), 'review-user-' + randomUUID())
  const child = Bun.spawn([process.execPath, '--no-env-file', '--no-install', 'test', join(import.meta.dir, 'tab-reviewer-provider.integration.ts')], {
    env: {
      SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP, TMP: process.env.TMP,
      HOME: home, USERPROFILE: home, APPDATA: join(home, 'Roaming'), LOCALAPPDATA: join(home, 'Local'),
      PI_CODING_AGENT_DIR: join(home, 'pi'), PI_OFFLINE: '1', NO_PROXY: '*', BUN_TELEMETRY_DISABLE: '1',
    },
    stdout: 'pipe', stderr: 'pipe',
  })
  const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  if (code !== 0) throw new Error(out + err)
  expect(out + err).toMatch(/[1-9]\d* pass/)
  expect(out + err).toContain('0 fail')
}, 60_000)
