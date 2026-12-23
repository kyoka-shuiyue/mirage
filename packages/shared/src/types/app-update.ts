/** 安装包只由主进程从固定的公开发行渠道选取。 */
export const APP_UPDATE_IPC_CHANNELS = {
  REQUEST: 'app-update:request',
  CHANGED: 'app-update:changed',
} as const

export type AppUpdateAction = 'status' | 'enable' | 'disable' | 'check' | 'download' | 'cancel' | 'install'

export type AppUpdateStatus =
  | { phase: 'unsupported' | 'idle' | 'checking' | 'unpublished' | 'current' | 'cancelling' | 'cancelled' }
  | { phase: 'available' | 'installing'; version: string }
  | { phase: 'downloading'; version: string; percent: number }
  | { phase: 'ready'; version: string; blocked?: 'active' | 'terminal' }
  | { phase: 'error'; reason: 'check' | 'manifest' | 'download' | 'install' }

export type AppUpdateState = AppUpdateStatus & { automatic: boolean }
