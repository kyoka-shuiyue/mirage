import { app } from 'electron'
import { APP_UPDATE_IPC_CHANNELS } from '@proma/shared'
import type { AppUpdater, CancellationToken } from 'electron-updater'
import { AppUpdateService } from './app-update-service'
import { getSettings, updateSettings } from './settings-service'
import { getMainWindow } from './main-window-store'
import { hasActiveAgentSessions } from './agent-service'
import { hasActiveChatGenerations } from './chat-service'
import { hasOpenTerminals } from './terminal-service'

/** 只走公开 GitHub provider。未公开、无正式 Release 或只有草稿时不会进入下载阶段。 */
export function createAppUpdateService(): AppUpdateService {
  const supported = app.isPackaged && (process.platform === 'win32' || process.platform === 'darwin'
    || (process.platform === 'linux' && !!process.env.APPIMAGE))
  let updater: AppUpdater | undefined
  let downloadToken: CancellationToken | undefined
  const service = new AppUpdateService({
    platform: process.platform,
    supported,
    automatic: getSettings().automaticAppUpdates !== false,
    saveAutomatic: enabled => updateSettings({ automaticAppUpdates: enabled }),
    async check() {
      if (!updater) {
        const { autoUpdater } = await import('electron-updater')
        autoUpdater.logger = null
        autoUpdater.setFeedURL({ provider: 'github', owner: 'kyoka-shuiyue', repo: 'mirage', private: false })
        // -mk.N 会被库默认当作预发布通道。始终只跟随仓库的正式 latest。
        autoUpdater.allowPrerelease = false
        autoUpdater.allowDowngrade = false
        autoUpdater.autoDownload = false
        autoUpdater.autoInstallOnAppQuit = false
        autoUpdater.disableWebInstaller = true
        autoUpdater.on('download-progress', ({ percent }) => service.progress(percent))
        // 检查和下载的错误由对应 Promise 处理，安装失败则通过事件上报。
        autoUpdater.on('error', () => service.installFailed())
        updater = autoUpdater
      }
      const result = await updater.checkForUpdates()
      downloadToken = result?.cancellationToken
      return result
    },
    download: () => updater!.downloadUpdate(downloadToken),
    cancel: () => downloadToken?.cancel(),
    install: () => updater!.quitAndInstall(false, true),
    blocked: () => {
      if (hasActiveAgentSessions() || hasActiveChatGenerations()) return 'active'
      return hasOpenTerminals() ? 'terminal' : undefined
    },
    publish: state => {
      const target = getMainWindow()?.webContents
      if (target && !target.isDestroyed()) target.send(APP_UPDATE_IPC_CHANNELS.CHANGED, state)
    },
  })
  if (supported) {
    // 启动后错开首屏加载，长期开着应用也能收到公开版本。
    const first = setTimeout(() => {
      if (service.request('status').phase === 'idle') service.autoCheck()
    }, 30_000).unref()
    const interval = setInterval(() => service.autoCheck(), 12 * 60 * 60 * 1000).unref()
    app.once('before-quit', () => {
      clearTimeout(first)
      clearInterval(interval)
    })
  }
  return service
}
