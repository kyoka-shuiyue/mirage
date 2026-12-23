/**
 * SkillLayerPanel - Skills 配置来源分档面板（本地改版）
 *
 * 展示三档来源各自的位置、数量、哪些项被更高档覆盖，并提供两个写入动作：
 * 项目档授权开关、一键引入全局配置到项目。
 * 不做开关：全局与项目档里单个 Skill 的启用状态由各自的 SKILL.md 与目录存在性决定，
 * 在这两档里改单个 Skill 的开关需要新的写入通道，本次未做。
 */

import * as React from 'react'
import { Layers } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import type { SkillScopeGroup, SkillSourceScope } from '@proma/shared'

const SCOPE_LABEL: Record<SkillSourceScope, string> = {
  global: '全局',
  project: '项目',
  workspace: '工作区',
}

const SCOPE_HINT: Record<SkillSourceScope, string> = {
  global: '用户级全局目录，跨所有项目生效；同名时优先于项目与工作区',
  project: '<项目根>/.proma/skills，只在该项目被授权后参与',
  workspace: '改版前的旧位置，迁移完成后这一档会清空',
}

interface SkillLayerPanelProps {
  workspaceSlug: string | undefined
  className?: string
}

export function SkillLayerPanel({ workspaceSlug, className }: SkillLayerPanelProps): React.ReactElement | null {
  const [groups, setGroups] = React.useState<SkillScopeGroup[]>([])
  const [failed, setFailed] = React.useState(false)
  /** 引入会往用户自己的仓库里写文件，因此要两次点击确认 */
  const [confirmingImport, setConfirmingImport] = React.useState(false)
  const [importing, setImporting] = React.useState(false)
  const [authorizing, setAuthorizing] = React.useState(false)

  const reload = React.useCallback((): void => {
    window.electronAPI.getLayeredSkills(workspaceSlug)
      .then((result) => {
        setGroups(result)
        setFailed(false)
      })
      .catch((error) => {
        console.error('[配置来源] 读取分档 Skills 失败:', error)
        setFailed(true)
      })
  }, [workspaceSlug])

  React.useEffect(() => {
    reload()
  }, [reload])

  /** 授权只影响项目档是否参与解析；撤销同样要能点到，否则一旦授权就收不回 */
  const handleAuthorization = React.useCallback(async (authorized: boolean): Promise<void> => {
    if (!workspaceSlug) return
    setAuthorizing(true)
    try {
      const result = await window.electronAPI.setProjectConfigAuthorization(workspaceSlug, authorized)
      setGroups(result)
      setFailed(false)
      toast.success(authorized ? '已允许读取该项目的 .proma 配置' : '已停止读取该项目的 .proma 配置')
    } catch (error) {
      console.error('[配置来源] 项目配置授权失败:', error)
      toast.error(error instanceof Error ? error.message : '授权失败')
    } finally {
      setAuthorizing(false)
    }
  }, [workspaceSlug])

  const handleImport = React.useCallback(async (): Promise<void> => {
    if (!workspaceSlug) return
    setImporting(true)
    try {
      const result = await window.electronAPI.importGlobalConfigToProject({ workspaceSlug })
      const skippedNote = result.skippedSkills.length > 0 ? `，${result.skippedSkills.length} 项同名未覆盖` : ''
      toast.success(`已引入 ${result.copiedSkills.length} 个 Skill 到项目${skippedNote}`)
      for (const note of result.notes) toast.info(note)
      reload()
    } catch (error) {
      console.error('[配置来源] 一键引入失败:', error)
      toast.error(error instanceof Error ? error.message : '一键引入失败')
    } finally {
      setImporting(false)
      setConfirmingImport(false)
    }
  }, [reload, workspaceSlug])

  // 读取失败时不显示，避免给出"只有一档"的错误印象
  if (failed || groups.length === 0) return null

  return (
    <section className={cn('flex flex-col gap-2', className)}>
      <h3 className="flex items-center gap-2 text-[13px] font-medium text-muted-foreground">
        <Layers className="size-3.5" />
        配置来源
        <span className="text-[11px] font-normal">同名时优先级：全局 &gt; 项目 &gt; 工作区</span>
        {workspaceSlug && (
          <button
            type="button"
            disabled={importing}
            onClick={() => {
              if (!confirmingImport) {
                setConfirmingImport(true)
                window.setTimeout(() => setConfirmingImport(false), 4000)
                return
              }
              void handleImport()
            }}
            className={cn(
              'ml-auto shrink-0 rounded-md px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-50',
              confirmingImport
                ? 'bg-primary text-primary-foreground'
                : 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
            )}
            title="把全局 Skills、mcp.json、AGENTS.md 复制一份到当前项目的 .proma/ 目录"
          >
            {importing ? '引入中…' : confirmingImport ? '再次点击确认引入' : '一键引入全局配置'}
          </button>
        )}
      </h3>
      <div className="flex flex-wrap gap-2">
        {groups.map((group) => {
          const shadowed = group.skills.filter((skill) => skill.shadowedBy)
          return (
            <div
              key={group.scope}
              className="min-w-[220px] flex-1 rounded-xl border border-border/60 bg-content-area px-3 py-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium">{SCOPE_LABEL[group.scope]}</span>
                <span className="text-[11px] tabular-nums text-muted-foreground">{group.skills.length} 项</span>
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">{SCOPE_HINT[group.scope]}</p>
              <p className="mt-1.5 truncate text-[11px] text-muted-foreground/80" title={group.dir}>
                {group.dir}
              </p>
              {group.scope === 'project' && (
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={authorizing}
                    onClick={() => void handleAuthorization(group.authorized !== true)}
                    className={cn(
                      'shrink-0 rounded-md px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-50',
                      group.authorized
                        ? 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
                        : 'bg-primary text-primary-foreground hover:bg-primary/90',
                    )}
                    title="授权后 Agent 才会读取该项目 .proma/ 下的 Skills 与 AGENTS.md；同名项仍由全局优先"
                  >
                    {authorizing ? '处理中…' : group.authorized ? '撤销授权' : '授权读取项目配置'}
                  </button>
                  {group.authorized !== true && (
                    <span className="text-[11px] text-amber-600 dark:text-amber-400">未授权，当前不参与解析</span>
                  )}
                </div>
              )}
              {shadowed.length > 0 && (
                <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                  {shadowed.length} 项被更高优先级档覆盖，不会生效：{shadowed.map((s) => s.slug).join('、')}
                </p>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
