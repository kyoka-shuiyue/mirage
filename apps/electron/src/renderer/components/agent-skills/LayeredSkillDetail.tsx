import * as React from 'react'
import { ArrowLeft } from 'lucide-react'
import type { SkillMeta } from '@proma/shared'

/** 全局和项目技能只读：绝不把它们的操作路由到工作区的开关、删除和自动保存接口。 */
export function LayeredSkillDetail({ skill, scope, workspaceSlug, revision, onBack }: {
  skill: SkillMeta
  scope: 'global' | 'project'
  workspaceSlug: string
  revision: number
  onBack: () => void
}): React.ReactElement {
  const [content, setContent] = React.useState<string | null>(null)
  const [error, setError] = React.useState('')

  React.useEffect(() => {
    let cancelled = false
    setContent(null)
    setError('')
    window.electronAPI.readLayeredSkillContent(workspaceSlug, scope, skill.slug)
      .then((text) => { if (!cancelled) setContent(text) })
      .catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : '读取失败') })
    return () => { cancelled = true }
  }, [workspaceSlug, scope, skill.slug, revision])

  return <div className="flex h-full min-h-0 flex-col overflow-hidden">
    <div className="flex shrink-0 items-center gap-3 border-b border-border/60 p-4">
      <button type="button" onClick={onBack} aria-label="返回 Skills" className="rounded-lg p-2 hover:bg-accent"><ArrowLeft size={18} /></button>
      <div className="min-w-0">
        <h2 className="truncate text-base font-semibold">{skill.name}</h2>
        <p className="text-xs text-muted-foreground">{scope === 'global' ? '全局技能' : '当前项目技能'} · 只读{skill.shadowedBy ? ' · 已被全局技能覆盖' : ''}</p>
      </div>
    </div>
    <div className="min-h-0 flex-1 overflow-auto p-5">
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : content === null
        ? <p className="text-sm text-muted-foreground">加载中...</p>
        : <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-6 text-foreground/85">{content}</pre>}
    </div>
  </div>
}
