/** Windows 桌面是共享前台资源；按一次 Agent 运行独占，禁止后台任务调用。 */
export const DESKTOP_SERVER_NAME = 'windows-desktop'
export const DESKTOP_TOOL_NAMES = new Set(['App', 'Snapshot', 'Screenshot', 'Click', 'Type', 'Scroll', 'Move', 'Shortcut', 'Wait', 'WaitFor', 'DisplayInventory'])

export function isDesktopTool(name: string): boolean {
  return name.startsWith('mcp__windows_desktop__')
}

export function desktopControlAllowed(platform: string, triggeredBy?: string, automationContext?: string): boolean {
  return platform === 'win32' && !triggeredBy && !automationContext
}

/** 可单独测试的互斥器；动作被中断时不假定 Python 已停止，保守封锁至应用重启。 */
export class DesktopControlCoordinator {
  private owner?: symbol
  private uncertain = false

  acquire(owner: symbol): void {
    if (this.uncertain) throw new Error('上次桌面动作被中断，无法确认系统操作是否结束。请检查桌面并重启 Mirage 后再使用桌面控制。')
    if (this.owner && this.owner !== owner) throw new Error('另一个对话正在使用 Windows 桌面，请等待它结束后重试。')
    this.owner = owner
  }

  markUncertain(): void { this.uncertain = true }
  release(owner: symbol): void { if (this.owner === owner) this.owner = undefined }
}

const coordinator = new DesktopControlCoordinator()

export class DesktopControlRun {
  private readonly owner = Symbol('desktop-run')
  private running = false
  private closed = false
  private cleanup?: () => Promise<void>
  private closing?: Promise<void>

  constructor(readonly allowed: boolean, private readonly control = coordinator) {}

  setCleanup(cleanup: () => Promise<void>): void { this.cleanup = cleanup }

  async execute<T>(action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!this.allowed || this.closed) throw new Error('桌面控制仅用于当前用户对话，后台任务不可调用。')
    if (signal?.aborted) throw new Error('桌面操作已取消')
    this.control.acquire(this.owner)
    if (this.running) throw new Error('桌面操作必须按顺序执行，请等待当前动作完成。')
    this.running = true
    const cancel = (): void => {
      this.control.markUncertain()
      void this.close().catch(() => { /* 已保守封锁，禁止后续动作。 */ })
    }
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      const result = await action()
      if (signal?.aborted) throw new Error('桌面操作已取消；已经发送给 Windows 的输入无法撤回。')
      return result
    } catch (error) {
      // 超时/断开时，不自动重试有副作用的桌面动作。
      this.control.markUncertain()
      await this.close()
      throw error
    } finally {
      signal?.removeEventListener('abort', cancel)
      this.running = false
    }
  }

  close(): Promise<void> {
    if (this.closing) return this.closing
    this.closed = true
    if (this.running) this.control.markUncertain()
    this.closing = (async () => {
      try { await this.cleanup?.() }
      finally { this.control.release(this.owner) }
    })()
    return this.closing
  }
}
