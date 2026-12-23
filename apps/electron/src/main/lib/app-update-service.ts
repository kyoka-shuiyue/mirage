import type { AppUpdateAction, AppUpdateState, AppUpdateStatus } from '@proma/shared'

export interface ReleaseInfo {
  version: string
  tag?: string
  files: ReadonlyArray<{ url: string; sha512: string }>
}

interface UpdateHost {
  platform: NodeJS.Platform
  supported: boolean
  automatic: boolean
  saveAutomatic: (enabled: boolean) => void
  check: () => Promise<{ isUpdateAvailable: boolean; updateInfo: ReleaseInfo } | null>
  download: () => Promise<string[]>
  cancel: () => void
  install: () => void
  blocked: () => 'active' | 'terminal' | undefined
  publish: (state: AppUpdateState) => void
}

/** GitHub 正式发布也可能是 Mirage 自用的 -mk.N 版本。只接受同一标签下的本平台完整安装包。 */
export function isMirageRelease(info: ReleaseInfo, platform: NodeJS.Platform): boolean {
  const { version, tag, files } = info
  if (!/^\d+\.\d+\.\d+(?:-mk\.\d+)?$/.test(version) || (tag !== 'v' + version && tag !== version)) return false
  if (!Array.isArray(files) || !files.length) return false
  if (!files.every(file => file && typeof file.url === 'string' && /^[a-zA-Z0-9._ -]+$/.test(file.url)
    && typeof file.sha512 === 'string' && /^[A-Za-z0-9+/]{86}==$/.test(file.sha512))) return false
  if (platform === 'win32') return files.length === 1 && files[0]!.url.replace(/ /g, '-') === `Mirage-Setup-${version}.exe`
  if (platform !== 'darwin' && platform !== 'linux') return false
  const suffix = platform === 'darwin' ? '.zip' : '.AppImage'
  return files.some(({ url }) => url.endsWith(suffix))
    && files.every(({ url }) => /^mirage[-_]/i.test(url) && url.includes(version))
}

function checkFailure(error: unknown): AppUpdateStatus {
  const { code, statusCode, message } = (error ?? {}) as { code?: string; statusCode?: number; message?: string }
  if (statusCode === 404 || code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS'
    || (code === 'ERR_UPDATER_INVALID_RELEASE_FEED' && /\b404\b/.test(message?.split('XML:')[0] ?? ''))) {
    return { phase: 'unpublished' }
  }
  const invalid = code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' || code === 'ERR_UPDATER_INVALID_UPDATE_INFO'
    || code === 'ERR_UPDATER_INVALID_VERSION'
  return { phase: 'error', reason: invalid ? 'manifest' : 'check' }
}

/** 主进程串行管理检查、下载和重启。关闭设置页不影响进行中的请求。 */
export class AppUpdateService {
  private status: AppUpdateStatus
  private automatic: boolean

  constructor(private readonly host: UpdateHost) {
    this.automatic = host.supported && host.automatic
    this.status = { phase: host.supported ? 'idle' : 'unsupported' }
  }

  private get state(): AppUpdateState {
    return { ...this.status, automatic: this.automatic }
  }

  private set(status: AppUpdateStatus): void {
    this.status = status
    this.host.publish(this.state)
  }

  autoCheck(): void {
    if (this.automatic && this.status.phase !== 'cancelled') this.request('check')
  }

  request(action: AppUpdateAction): AppUpdateState {
    const status = this.status
    if (status.phase === 'unsupported' || action === 'status') return this.state
    switch (action) {
      case 'enable':
      case 'disable': {
        const enabled = action === 'enable'
        if (this.automatic === enabled) break
        this.host.saveAutomatic(enabled)
        this.automatic = enabled
        this.set(status)
        if (enabled) this.request('check')
        break
      }
      case 'check':
        if (status.phase === 'idle' || status.phase === 'unpublished' || status.phase === 'current'
          || status.phase === 'error' || status.phase === 'available' || status.phase === 'cancelled') void this.check()
        break
      case 'download':
        if (status.phase === 'available') void this.download(status.version)
        break
      case 'cancel':
        if (status.phase === 'downloading') {
          this.set({ phase: 'cancelling' })
          this.host.cancel()
        }
        break
      case 'install':
        if (status.phase === 'ready') {
          const blocked = this.host.blocked()
          if (blocked) this.set({ ...status, blocked })
          else {
            this.set({ phase: 'installing', version: status.version })
            try { this.host.install() } catch { this.installFailed() }
          }
        }
        break
      default: throw new Error('未知的更新操作')
    }
    return this.state
  }

  private async check(): Promise<void> {
    this.set({ phase: 'checking' })
    try {
      const result = await this.host.check()
      if (!result) return this.set({ phase: 'unsupported' })
      if (!result.isUpdateAvailable) return this.set({ phase: 'current' })
      if (!isMirageRelease(result.updateInfo, this.host.platform)) return this.set({ phase: 'error', reason: 'manifest' })
      const { version } = result.updateInfo
      if (this.automatic) await this.download(version)
      else this.set({ phase: 'available', version })
    } catch (error) {
      this.set(checkFailure(error))
    }
  }

  private async download(version: string): Promise<void> {
    this.set({ phase: 'downloading', version, percent: 0 })
    try {
      const files = await this.host.download()
      if (this.status.phase === 'cancelling') return this.set({ phase: 'cancelled' })
      if (!files.length) throw new Error('没有下载到安装包')
      this.set({ phase: 'ready', version })
    } catch {
      this.set(this.status.phase === 'cancelling' ? { phase: 'cancelled' } : { phase: 'error', reason: 'download' })
    }
  }

  progress(value: number): void {
    const percent = Math.min(99, Math.floor(value))
    if (this.status.phase === 'downloading' && Number.isFinite(value) && percent > this.status.percent) {
      this.set({ ...this.status, percent })
    }
  }

  installFailed(): void {
    if (this.status.phase === 'installing') this.set({ phase: 'error', reason: 'install' })
  }
}
