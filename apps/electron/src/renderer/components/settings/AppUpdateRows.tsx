import * as React from 'react'
import { useAtom } from 'jotai'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { AppUpdateAction, AppUpdateState } from '@proma/shared'
import { appUpdateAtom } from '@/atoms/app-update'
import { Button } from '../ui/button'
import { SettingsRow, SettingsToggle } from './primitives'

const failures = {
  check: '暂时无法连接 GitHub，请稍后重试',
  manifest: '公开版本缺少匹配的安装包或更新清单',
  download: '下载或校验未完成，请重新检查更新',
  install: '未能启动安装，请重新检查更新',
}

function statusText(state: AppUpdateState): string {
  switch (state.phase) {
    case 'idle': return '来自 kyoka-shuiyue/mirage 的 GitHub 正式版'
    case 'unsupported': return '当前运行环境不支持应用内更新'
    case 'checking': return '正在检查 GitHub 正式版…'
    case 'unpublished': return '暂未找到公开的 Mirage 正式版'
    case 'current': return '已是最新可用版本'
    case 'available': return `发现新版本 ${state.version}`
    case 'downloading': return `正在下载 ${state.version} · ${state.percent}%`
    case 'cancelling': return '正在取消下载…'
    case 'cancelled': return '已取消下载，本次运行期间不会自动重试'
    case 'ready':
      if (state.blocked === 'active') return '仍有任务或对话在运行，完成后可重试'
      if (state.blocked === 'terminal') return '仍有终端在运行，关闭终端后可重试'
      return `${state.version} 已下载，等待安装`
    case 'installing': return '正在准备安装…'
    case 'error': return failures[state.reason]
  }
}

function updateButton(state: AppUpdateState | null): [string, AppUpdateAction?] {
  switch (state?.phase) {
    case undefined: return ['重新读取', 'status']
    case 'available': return ['下载更新', 'download']
    case 'ready': return ['重启并安装', 'install']
    case 'downloading': return ['取消下载', 'cancel']
    case 'checking': return ['检查中']
    case 'cancelling': return ['取消中']
    case 'installing': return ['安装中']
    case 'error': return ['重试', 'check']
    default: return ['检查更新', 'check']
  }
}

export function AppUpdateRows({ version }: { version: string }): React.ReactElement {
  const [state, setState] = useAtom(appUpdateAtom)
  const request = async (action: AppUpdateAction): Promise<void> => {
    try {
      const result = await window.electronAPI.requestAppUpdate(action)
      // 后续阶段由主进程主动推送，避免较晚到达的旧响应覆盖下载进度。
      if (action === 'status') setState(current => current ?? result)
    } catch {
      toast.error('未能完成更新操作，请重试')
    }
  }
  const phase = state?.phase
  const [label, action] = updateButton(state ?? null)
  const description = state ? statusText(state) : state === null ? '更新状态读取失败' : '正在读取更新状态…'
  return <>
    <SettingsRow label={`Mirage ${version}`} description={
      state?.phase === 'downloading'
        ? <span role="progressbar" aria-label="更新下载进度" aria-valuenow={state.percent} className="tabular-nums">{description}</span>
        : <span role="status">{description}</span>
    }>
      {state !== undefined && phase !== 'unsupported' && (
        <Button variant="outline" size="sm" onClick={() => action && void request(action)} disabled={!action}>
          {!action && <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden />}{label}
        </Button>
      )}
    </SettingsRow>
    {state && phase !== 'unsupported' && <SettingsToggle
      label="自动获取更新"
      description="自动检查并下载公开正式版，由你决定何时重启安装。"
      checked={state.automatic}
      disabled={phase === 'installing'}
      onCheckedChange={value => void request(value ? 'enable' : 'disable')}
    />}
  </>
}
