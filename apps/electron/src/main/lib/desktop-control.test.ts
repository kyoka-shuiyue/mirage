import { describe, expect, test } from 'bun:test'
import { DesktopControlCoordinator, DesktopControlRun, desktopControlAllowed, isDesktopTool } from './desktop-control'

describe('Windows 桌面控制运行边界', () => {
  test('Given 各种发起来源 When 判断桌面权限 Then 仅本机用户对话可用', () => {
    expect(desktopControlAllowed('win32')).toBe(true)
    for (const source of ['automation', 'collaboration', 'external']) expect(desktopControlAllowed('win32', source)).toBe(false)
    expect(desktopControlAllowed('win32', undefined, 'scheduled run')).toBe(false)
    expect(desktopControlAllowed('darwin')).toBe(false)
    expect(isDesktopTool('mcp__windows_desktop__Click')).toBe(true)
    expect(isDesktopTool('mcp__other__Click')).toBe(false)
  })
  test('Given 两个并行对话 When 第一个操作桌面 Then 第二个直到整轮结束才可操作', async () => {
    const gate = new DesktopControlCoordinator()
    const first = new DesktopControlRun(true, gate), second = new DesktopControlRun(true, gate)
    expect(await first.execute(async () => 'done')).toBe('done')
    await expect(second.execute(async () => 'must not run')).rejects.toThrow('另一个对话')
    await first.close()
    expect(await second.execute(async () => 'next')).toBe('next')
    await second.close()
  })
  test('Given 同一对话并行调用 When 当前动作未结束 Then 后续动作不交错', async () => {
    const run = new DesktopControlRun(true, new DesktopControlCoordinator())
    let complete!: () => void
    const pending = run.execute(() => new Promise<void>((resolve) => { complete = resolve }))
    await expect(run.execute(async () => undefined)).rejects.toThrow('按顺序')
    complete()
    await pending
    await run.close()
  })
  test('Given 动作已取消 When 用户稍后调用 Then 关闭后端且不假定已发输入被撤回', async () => {
    const gate = new DesktopControlCoordinator(), controller = new AbortController()
    const run = new DesktopControlRun(true, gate)
    let closed = 0
    run.setCleanup(async () => { closed++ })
    let finish!: () => void
    const pending = run.execute(() => new Promise<void>((resolve) => { finish = resolve }), controller.signal)
    controller.abort()
    finish()
    await expect(pending).rejects.toThrow('取消')
    await run.close()
    expect(closed).toBe(1)
    await expect(new DesktopControlRun(true, gate).execute(async () => undefined)).rejects.toThrow('重启 Mirage')
  })
  test('Given 已中止或后台任务 When 调用 Then 后端不会执行', async () => {
    let called = false
    const action = async () => { called = true }
    await expect(new DesktopControlRun(false).execute(action)).rejects.toThrow('后台')
    const signal = AbortSignal.abort()
    await expect(new DesktopControlRun(true).execute(action, signal)).rejects.toThrow('取消')
    expect(called).toBe(false)
  })
})
