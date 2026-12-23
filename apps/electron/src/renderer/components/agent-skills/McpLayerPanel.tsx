/**
 * McpLayerPanel - MCP 来源分档面板（本地改版）
 *
 * 需求要求 MCP 管理页能看出「Mirage 内置 / 全局 / 项目」三档。
 * 运行时合并本来就已按三档生效，此前只有 Skills 有分档视图，MCP 没有，
 * 用户看不到某个 server 来自哪一档、也看不出同名条目被谁覆盖。
 * 只读展示，增删改仍走各档原有的入口。
 */

import * as React from 'react'
import { Plug } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { LayeredMcpResult, SkillSourceScope } from '@proma/shared'

const SCOPE_LABEL: Record<SkillSourceScope, string> = {
  global: '全局',
  project: '项目',
  workspace: '工作区',
}

const SCOPE_HINT: Record<SkillSourceScope, string> = {
  global: '用户级全局 mcp.json，跨所有项目生效；同名时优先于项目与工作区',
  project: '<项目根>/.proma/mcp.json，只在该项目被授权后参与',
  workspace: '改版前的旧位置，同名时被上面两档覆盖',
}

interface McpLayerPanelProps {
  workspaceSlug: string | undefined
  className?: string
}

export function McpLayerPanel({ workspaceSlug, className }: McpLayerPanelProps): React.ReactElement | null {
  const [result, setResult] = React.useState<LayeredMcpResult | null>(null)
  const [failed, setFailed] = React.useState(false)

  React.useEffect(() => {
    let cancelled = false
    window.electronAPI.getLayeredMcp(workspaceSlug)
      .then((value) => {
        if (!cancelled) setResult(value)
      })
      .catch((error) => {
        console.error('[配置来源] 读取 MCP 分档失败:', error)
        if (!cancelled) setFailed(true)
      })
    return () => { cancelled = true }
  }, [workspaceSlug])

  // 读取失败或三档都没有条目时不显示，避免凭空多出一块空面板
  if (failed || !result || result.layers.length === 0) return null

  return (
    <section className={cn('flex flex-col gap-2', className)}>
      <h3 className="flex items-center gap-2 text-[13px] font-medium text-muted-foreground">
        <Plug className="size-3.5" />
        MCP 来源
        <span className="text-[11px] font-normal">同名时优先级：全局 &gt; 项目 &gt; 工作区</span>
      </h3>
      <div className="flex flex-wrap gap-2">
        <div className="min-w-[220px] flex-1 rounded-xl border border-border/60 bg-content-area px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium">Mirage 内置</span>
            <span className="text-[11px] tabular-nums text-muted-foreground">{result.builtin.length} 个</span>
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">随应用与 runtime 注入，不写入任何 mcp.json，也不能被用户配置覆盖</p>
          <ul className="mt-1.5 flex flex-col gap-0.5">
            {result.builtin.map((item) => (
              <li key={item.key} className="truncate text-[11px]" title={item.name}>{item.name}</li>
            ))}
          </ul>
        </div>
        {result.layers.map((layer) => (
          <div
            key={layer.scope}
            className="min-w-[220px] flex-1 rounded-xl border border-border/60 bg-content-area px-3 py-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium">{SCOPE_LABEL[layer.scope]}</span>
              <span className="text-[11px] tabular-nums text-muted-foreground">{layer.servers.length} 个</span>
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">{SCOPE_HINT[layer.scope]}</p>
            <p className="mt-1.5 truncate text-[11px] text-muted-foreground/80" title={layer.file}>
              {layer.file}
            </p>
            <ul className="mt-1.5 flex flex-col gap-0.5">
              {layer.servers.map((server) => (
                <li key={server.key} className="flex items-center gap-1.5 text-[11px]">
                  <span className="min-w-0 flex-1 truncate" title={server.key}>{server.key}</span>
                  {server.shadowedBy && (
                    <span className="shrink-0 text-amber-600 dark:text-amber-400">
                      被{SCOPE_LABEL[server.shadowedBy]}覆盖，不生效
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {layer.authorized === false && (
              <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                未授权，当前不参与解析（在上方「配置来源」里授权项目配置）
              </p>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
