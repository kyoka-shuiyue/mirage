/**
 * AboutSettings - 关于页面
 *
 * 显示应用版本号等基本信息与环境检测结果。
 * 更新只通过 Mirage 自己的公开发行渠道获取。
 */

import * as React from 'react'
import { toast } from 'sonner'
import { detectIsWindows } from '@/lib/platform'
import { useSetAtom } from 'jotai'
import { onboardingReplayRequestedAtom } from '@/atoms/onboarding'
import { Button } from '@/components/ui/button'
import { RefreshCw, Loader2, AlertCircle, Info, Terminal } from 'lucide-react'
import type { EnvironmentCheckResult, RuntimeStatus, WindowsShellPreference } from '@proma/shared'
import {
  SettingsSection,
  SettingsCard,
  SettingsRow,
  SettingsSelect,
} from './primitives'
import { EnvironmentCheckCard } from '@/components/environment/EnvironmentCheckCard'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { AppUpdateRows } from './AppUpdateRows'

/** 从 package.json 构建时由 Vite define 注入 */
declare const __APP_VERSION__: string
const APP_VERSION = __APP_VERSION__

/** 缓存仅用于首屏。手动检查必须等待主进程返回本次结果。 */
function CheckAction({ name, loading, onCheck }: {
  name: string
  loading: boolean
  onCheck: () => Promise<number>
}): React.ReactElement {
  const [checking, setChecking] = React.useState(false)
  const [feedback, setFeedback] = React.useState('')
  const handleCheck = async (): Promise<void> => {
    setChecking(true)
    setFeedback('')
    try {
      const checkedAt = await onCheck()
      setFeedback('已检查 ' + new Date(checkedAt).toLocaleTimeString('zh-CN', { hour12: false }))
    } catch (error) {
      console.error(`[${name}] 检测失败:`, error)
      setFeedback('检查失败，请重试')
    } finally {
      setChecking(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <span role="status" className="text-xs text-muted-foreground tabular-nums">{feedback}</span>
      <button type="button" onClick={handleCheck} disabled={loading || checking} aria-busy={checking}
        aria-label={`重新检查${name}`}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors disabled:opacity-50">
        {checking ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
        {checking ? '检测中…' : '重新检查'}
      </button>
    </div>
  )
}

/** 环境检测卡片 */
function EnvironmentCard(): React.ReactElement {
  const [result, setResult] = React.useState<EnvironmentCheckResult | null>(null)
  const [loading, setLoading] = React.useState(true)

  React.useEffect(() => {
    let active = true
    window.electronAPI.getSettings().then(({ lastEnvironmentCheck }) => {
      if (active && lastEnvironmentCheck) {
        setResult(lastEnvironmentCheck)
      }
    }).catch(error => console.error('[环境检测] 读取失败:', error))
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const handleCheck = async (): Promise<number> => {
    const checkResult = await window.electronAPI.checkEnvironment()
    setResult(checkResult)
    return checkResult.checkedAt
  }

  // Node.js 检测状态
  const nodejsStatus = !result
    ? 'checking'
    : result.nodejs.installed && result.nodejs.meetsMinimum && result.nodejs.meetsRecommended
      ? 'success'
      : 'warning'

  // Git 仅影响仓库状态、Changes 与 Diff，不阻塞基础 Agent。
  const gitStatus = !result
    ? 'checking'
    : result.git.installed && result.git.meetsRequirement
      ? 'success'
      : 'warning'

  return (
    <SettingsCard>
      <div className="p-4 border-b">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-medium">可选环境能力</h3>
          </div>
          <CheckAction name="Node.js 和 Git" loading={loading} onCheck={handleCheck} />
        </div>
        <p className="text-xs text-muted-foreground mt-1">
          基础 Agent 无需 Node.js 或 Git；按需安装以启用 MCP、Git 变更视图等能力
        </p>
      </div>

      {!result ? <p className="p-4 text-xs text-muted-foreground">{loading ? '读取中…' : '暂无检测结果，点击重新检查。'}</p> : <div className="p-4 space-y-3">
        {/* Node.js 检测卡片 */}
        <EnvironmentCheckCard
          name="Node.js"
          status={nodejsStatus}
          version={result?.nodejs.version}
          requirement="可选 · 仅 npx / npm 型 MCP 服务器需要（推荐 22 LTS）"
          action={{
            type: 'openExternal',
            url: result?.nodejs.downloadUrl || 'https://nodejs.org/',
          }}
          statusText={
            result.nodejs.version && nodejsStatus === 'warning'
              ? `v${result.nodejs.version} (建议升级到 22 LTS 以获得最佳体验)`
              : undefined
          }
        />

        {/* Git 检测卡片 */}
        <EnvironmentCheckCard
          name="Git"
          status={gitStatus}
          version={result?.git.version}
          requirement="可选 · Git 仓库状态、Changes 与 Diff 功能需要"
          action={{
            type: 'openExternal',
            url: result?.git.downloadUrl || 'https://git-scm.com/',
          }}
        />

        {/* Windows 提示 */}
        {result?.platform === 'win32' && (
          <Alert>
            <Info className="h-4 w-4" />
            <AlertDescription className="text-xs">
              <strong>Windows 用户建议：</strong>
              安装时请选择默认路径（C:\Program Files\...），并确保勾选"添加到 PATH"选项
            </AlertDescription>
          </Alert>
        )}
      </div>}
    </SettingsCard>
  )
}

/** Shell 环境卡片（Windows 平台）*/
function ShellEnvironmentCard(): React.ReactElement | null {
  const [runtimeStatus, setRuntimeStatus] = React.useState<RuntimeStatus | null>(null)
  const [shellPreference, setShellPreference] = React.useState<WindowsShellPreference>('auto')
  const [loading, setLoading] = React.useState(true)
  const windows = detectIsWindows()
  React.useEffect(() => {
    if (!windows) return
    let active = true
    Promise.all([window.electronAPI.getRuntimeStatus(), window.electronAPI.getSettings()])
      .then(([status, settings]) => {
        if (!active) return
        setRuntimeStatus(status)
        setShellPreference(settings.windowsShellPreference ?? 'auto')
      })
      .catch(error => console.error('[Shell 环境检测] 读取设置失败:', error))
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [windows])

  const handleCheck = async (): Promise<number> => {
    const status = await window.electronAPI.reinitRuntime()
    if (!status.shell) throw new Error('未收到 Shell 检测结果')
    setRuntimeStatus(status)
    return status.initializedAt
  }

  const handlePreferenceChange = async (value: string): Promise<void> => {
    if (value !== 'auto' && value !== 'git-bash' && value !== 'wsl') return
    const preference = value as WindowsShellPreference
    await window.electronAPI.updateSettings({ windowsShellPreference: preference })
    setShellPreference(preference)
  }

  if (!windows) return null
  const shell = runtimeStatus?.shell
  const hasShell = shell?.gitBash.available || shell?.wsl.available
  const resolvedShell = shellPreference === 'wsl' && shell?.wsl.available
    ? 'wsl'
    : shellPreference === 'git-bash' && shell?.gitBash.available
      ? 'git-bash'
      : shell?.recommended
  const resolvedShellLabel = resolvedShell === 'git-bash' ? 'Git Bash' : resolvedShell === 'wsl' ? 'WSL' : '无可用 Shell'

  return (
    <SettingsCard>
      <div className="p-4 border-b">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-muted-foreground" />
            <h3 className="text-sm font-medium">Shell 环境（Windows）</h3>
            {shell && !hasShell && <Badge variant="secondary">可选</Badge>}
          </div>
          <CheckAction name="Shell 环境" loading={loading} onCheck={handleCheck} />
        </div>
        <p className="text-xs text-muted-foreground mt-1">
          可选：配置 Git Bash 或 WSL 后，Agent 可执行 Bash 命令
        </p>
      </div>

      {!shell ? <p className="p-4 text-xs text-muted-foreground">{loading ? '读取中…' : '暂无 Shell 检测结果，点击重新检查。'}</p> : <div className="p-4 space-y-3">
        <SettingsSelect
          label="Agent Shell"
          description="默认使用 Git Bash，确保 Windows 项目与 Agent 工具使用同一套路径；选择 WSL 后，WSL 不可用时会回退到 Git Bash。"
          value={shellPreference}
          onValueChange={(value) => {
            void handlePreferenceChange(value).catch(() => toast.error('未能保存 Shell 偏好，请重试'))
          }}
          options={[
            { value: 'auto', label: '自动（推荐：Git Bash 优先）' },
            { value: 'git-bash', label: 'Git Bash' },
            { value: 'wsl', label: 'WSL（实验性）' },
          ]}
        />

        {/* Git Bash 检测卡片 */}
        <EnvironmentCheckCard
          name="Git Bash"
          status={shell.gitBash?.available ? 'success' : 'error'}
          version={shell.gitBash?.version ?? undefined}
          requirement="Git for Windows 自带"
          action={{ type: 'download', installerId: 'git-for-windows' }}
          statusText={
            shell.gitBash?.available
              ? `${shell.gitBash.path}`
              : shell.gitBash?.error || '未安装'
          }
        />

        {/* WSL 检测卡片 */}
        <EnvironmentCheckCard
          name="WSL"
          status={shell.wsl?.available ? 'success' : 'error'}
          version={shell.wsl?.version ? `WSL ${shell.wsl.version}` : undefined}
          requirement="WSL 1 或 WSL 2"
          action={{
            type: 'openExternal',
            url: 'https://learn.microsoft.com/zh-cn/windows/wsl/install',
          }}
          statusText={
            shell.wsl?.available
              ? `默认发行版: ${shell.wsl.defaultDistro || '未设置'} (${shell.wsl.distros.join(', ')})`
              : shell.wsl?.error || '未安装'
          }
        />

        <Alert>
          <Info className="h-4 w-4" />
          <AlertDescription className="text-xs">
            <strong>Agent 将使用：</strong>{resolvedShellLabel}
            {shellPreference === 'wsl' && resolvedShell !== 'wsl' && '（WSL 不可用，已回退）'}
            {shellPreference === 'git-bash' && resolvedShell !== 'git-bash' && '（Git Bash 不可用，已回退）'}
          </AlertDescription>
        </Alert>

        {/* 无可用环境警告 */}
        {!hasShell && (
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertDescription className="text-xs">
              <strong>未检测到可用的 Shell 环境。</strong>
              <br />
              基础 Agent 仍可使用；安装 Git Bash 或 WSL 后可启用 Bash 命令执行。
            </AlertDescription>
          </Alert>
        )}
      </div>}
    </SettingsCard>
  )
}

export function AboutSettings(): React.ReactElement {
  const openGuide = useSetAtom(onboardingReplayRequestedAtom)
  return (
    <SettingsSection
      title="关于 Mirage"
      action={<Button size="sm" variant="outline" onClick={() => openGuide(true)}>使用指南</Button>}
    >
      <SettingsCard>
        <AppUpdateRows version={APP_VERSION} />
        <SettingsRow label="运行时">
          <span className="text-sm text-muted-foreground">Electron + React</span>
        </SettingsRow>
        <SettingsRow
          label="开源协议"
          description="基于 AGPL-3.0 开源。本项目衍生自 Proma（ErlichLiu），版权与许可见 LICENSE"
        >
          <a
            href="https://www.gnu.org/licenses/agpl-3.0.html"
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm text-primary hover:underline"
          >
            AGPL-3.0
          </a>
        </SettingsRow>
        <SettingsRow label="作者" description="Mirage 由 kyoka-shuiyue 维护">
          <a
            href="https://github.com/kyoka-shuiyue/mirage"
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm text-primary hover:underline"
          >
            kyoka-shuiyue/mirage
          </a>
        </SettingsRow>
        <SettingsRow label="鸣谢" description="感谢 Proma 原作者 ErlichLiu：Mirage 在 Proma 的基础上改造而来">

          <a
            href="https://github.com/proma-ai/Proma"
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm text-primary hover:underline"
          >
            Proma
          </a>
        </SettingsRow>
      </SettingsCard>

      {/* 环境检测卡片 */}
      <EnvironmentCard />

      {/* Shell 环境卡片（仅 Windows） */}
      <ShellEnvironmentCard />
    </SettingsSection>
  )
}
