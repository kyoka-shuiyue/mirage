import * as React from 'react'
import { Brain, FileText, FolderOpen, RefreshCw, Sparkles } from 'lucide-react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { toast } from 'sonner'
import type { KnowledgeScope, ScopedKnowledgeFile, ScopedKnowledgeGroup, SkillFileNode } from '@proma/shared'
import { agentPendingPromptAtom } from '@/atoms/agent-atoms'
import { memoryFileNavigationAtom, workspaceMemoryChangesAtom } from '@/atoms/memory-change-atoms'
import { useCreateSession } from '@/hooks/useCreateSession'
import { cn } from '@/lib/utils'
import { WorkspaceMemoryChangeShelf } from './WorkspaceMemoryChangeShelf'
import { MemoryTreeNode } from './WorkspaceMemoryTab'
import { LiveMarkdownEditor } from '@/components/markdown/LiveMarkdownEditor'
import { SettingsCard } from '@/components/settings/primitives'
import { Button } from '@/components/ui/button'
import {
  buildWorkspaceKnowledgeBootstrapPrompt,
  buildWorkspaceSessionEvidencePrompt,
  MEMORY_HISTORY_RANGE_OPTIONS,
  type MemoryHistoryRange,
} from './workspaceMemoryInitPrompt'

/** 展示结构沿用原记忆页的目录树，数据仍只来自已确认作用域的清单。 */
function memoryTree(files: ScopedKnowledgeFile[]): SkillFileNode[] {
  const root: SkillFileNode[] = []
  for (const file of files) {
    if (file.kind !== 'memory' || !file.exists) continue
    const segments = file.relativePath.split('/')
    let nodes = root
    for (let i = 0; i < segments.length; i++) {
      const path = segments.slice(0, i + 1).join('/')
      let node = nodes.find((entry) => entry.relativePath === path)
      if (!node) {
        const created: SkillFileNode = i === segments.length - 1
          ? { name: segments[i] ?? file.name, relativePath: path, type: 'file', size: file.size, isText: true }
          : { name: segments[i] ?? file.name, relativePath: path, type: 'directory', children: [] }
        nodes.push(created)
        node = created
      }
      if (node.type === 'directory') nodes = node.children ?? []
    }
  }
  const order = (nodes: SkillFileNode[]): void => {
    nodes.sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'directory' ? -1 : 1)
    nodes.forEach((node) => { if (node.children) order(node.children) })
  }
  order(root)
  return root
}

type Selection = { scope: KnowledgeScope; file: ScopedKnowledgeFile }

/** 新记忆只落在全局或当前显式绑定项目；旧工作区仅保留只读兼容。 */
export function ScopedMemoryTab({ workspaceSlug, sessionId, embedded = false, search = '', onCloseChangeView }: {
  workspaceSlug: string
  sessionId?: string
  embedded?: boolean
  search?: string
  onCloseChangeView?: () => void
}): React.ReactElement {
  const { createAgent } = useCreateSession()
  const setPendingPrompt = useSetAtom(agentPendingPromptAtom)
  const [navigation, setNavigation] = useAtom(memoryFileNavigationAtom)
  const changes = useAtomValue(workspaceMemoryChangesAtom).get(workspaceSlug) ?? []
  const [activeChangeId, setActiveChangeId] = React.useState<string | null>(null)
  const activeChange = activeChangeId
    ? changes.find((change) => `${change.relativePath}:${change.changedAt}` === activeChangeId)
    : undefined
  const [groups, setGroups] = React.useState<ScopedKnowledgeGroup[]>([])
  const [selected, setSelected] = React.useState<Selection | null>(null)
  const [base, setBase] = React.useState('')
  const [draft, setDraft] = React.useState('')
  const [loading, setLoading] = React.useState(true)
  const [loadingFile, setLoadingFile] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [bootstrapping, setBootstrapping] = React.useState(false)
  const [scanningHistory, setScanningHistory] = React.useState(false)
  const [historyRange, setHistoryRange] = React.useState<MemoryHistoryRange>('1m')
  const [error, setError] = React.useState('')
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set())
  const requestRef = React.useRef(0)

  const refresh = React.useCallback(async () => {
    const request = ++requestRef.current
    try {
      const next = await window.electronAPI.listScopedKnowledge(workspaceSlug)
      if (request === requestRef.current) { setGroups(next); setLoading(false); setError('') }
    } catch (reason) {
      if (request === requestRef.current) {
        setLoading(false)
        setError(reason instanceof Error ? reason.message : '加载记忆失败')
      }
    }
  }, [workspaceSlug])

  React.useEffect(() => {
    setActiveChangeId(null)
    setSelected(null)
    setExpanded(new Set())
    setBase('')
    setDraft('')
    setLoading(true)
    void refresh()
    return () => { ++requestRef.current }
  }, [refresh])

  const select = React.useCallback(async (scope: KnowledgeScope, file: ScopedKnowledgeFile) => {
    if (saving) return
    if (draft !== base && !window.confirm('当前修改尚未保存。确定放弃修改并打开其他文件吗？')) return
    const request = ++requestRef.current
    setSelected({ scope, file })
    setLoadingFile(true)
    setError('')
    try {
      const text = await window.electronAPI.readScopedKnowledge(workspaceSlug, scope, file.kind, file.relativePath)
      if (request !== requestRef.current) return
      setBase(text)
      setDraft(text)
    } catch (reason) {
      if (request !== requestRef.current) return
      setError(reason instanceof Error ? reason.message : '读取失败')
      setSelected(null)
    } finally {
      if (request === requestRef.current) setLoadingFile(false)
    }
  }, [workspaceSlug, draft, base, saving])

  /** 显式刷新选中的文件；有草稿先确认，避免静默丢失。 */
  const refreshCurrent = React.useCallback(async () => {
    if (saving || (draft !== base && !window.confirm('当前修改尚未保存。确定放弃修改并刷新文件吗？'))) return
    const request = ++requestRef.current
    try {
      const next = await window.electronAPI.listScopedKnowledge(workspaceSlug)
      if (request !== requestRef.current) return
      setGroups(next)
      setLoading(false)
      if (selected) {
        setLoadingFile(true)
        const text = await window.electronAPI.readScopedKnowledge(workspaceSlug, selected.scope, selected.file.kind, selected.file.relativePath)
        if (request !== requestRef.current) return
        setBase(text)
        setDraft(text)
      }
      setError('')
    } catch (reason) {
      if (request === requestRef.current) setError(reason instanceof Error ? reason.message : '刷新失败')
    } finally {
      if (request === requestRef.current) setLoadingFile(false)
    }
  }, [workspaceSlug, selected, draft, base, saving])

  const reveal = (scope: KnowledgeScope, kind: 'agents' | 'memory', path: string): void => {
    void window.electronAPI.revealScopedKnowledge(workspaceSlug, scope, kind, path)
      .catch((reason) => toast.error(reason instanceof Error ? reason.message : '无法打开文件位置'))
  }

  // The task-side memory notification requests a bounded diff, not the full file browser.
  // Only an explicit "view original" click reads the legacy memory file.
  React.useEffect(() => {
    if (!navigation || navigation.workspaceSlug !== workspaceSlug) return
    if (navigation.mode === 'change') {
      const change = changes.find((item) => item.relativePath === navigation.relativePath)
      if (change && sessionId) setActiveChangeId(`${change.relativePath}:${change.changedAt}`)
      setNavigation(null)
      return
    }
    if (loading) return
    const file = groups.find((group) => group.scope === 'legacy')?.files.find(
      (entry) => entry.kind === 'memory' && entry.relativePath === navigation.relativePath && entry.exists,
    )
    if (file) void select('legacy', file)
    else setError('对应的旧工作区记忆文件已不存在')
    setNavigation(null)
  }, [navigation, workspaceSlug, changes, sessionId, setNavigation, loading, groups, select])

  React.useEffect(() => {
    if (embedded && activeChangeId && !activeChange) onCloseChangeView?.()
  }, [embedded, activeChangeId, activeChange, onCloseChangeView])

  const readOnly = !selected || selected.scope === 'legacy' || (selected.scope === 'global' && selected.file.kind === 'agents')
  const save = async (): Promise<void> => {
    if (!selected || readOnly || saving || draft === base) return
    const request = requestRef.current
    setSaving(true)
    try {
      await window.electronAPI.writeScopedKnowledge(workspaceSlug, selected.scope as 'global' | 'project', selected.file.kind, selected.file.relativePath, draft, base)
      if (request === requestRef.current) setBase(draft)
      toast.success('记忆已保存')
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败')
      toast.error('保存失败，原文件未被覆盖')
    } finally { setSaving(false) }
  }

  const startKnowledge = async (): Promise<void> => {
    if (bootstrapping) return
    setBootstrapping(true)
    try {
      await window.electronAPI.approveWorkspaceProjectKnowledgeMaintenance(workspaceSlug)
      const sessionId = await createAgent()
      if (!sessionId) throw new Error('创建会话失败')
      setPendingPrompt({ sessionId, message: buildWorkspaceKnowledgeBootstrapPrompt() })
      toast.success('已创建引导会话；你可以先检查提示词再发送')
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : '无法创建引导会话')
    } finally { setBootstrapping(false) }
  }

  const startHistoryEvidence = async (): Promise<void> => {
    if (scanningHistory) return
    setScanningHistory(true)
    try {
      const targetSessionId = await createAgent()
      if (!targetSessionId) throw new Error('创建会话失败')
      // This prepares a draft only; session history is not read until the user sends it.
      setPendingPrompt({ sessionId: targetSessionId, message: buildWorkspaceSessionEvidencePrompt(historyRange) })
      toast.success('已创建会话补证据草稿；请检查后自行发送')
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : '无法创建补证据草稿')
    } finally { setScanningHistory(false) }
  }

  const hasProject = groups.some((group) => group.scope === 'project')
  const hasProfile = groups.some((group) => (group.scope === 'global' || group.scope === 'legacy') &&
    group.files.some((file) => file.kind === 'memory' && file.relativePath === 'user-profile.md' && file.exists))
  const filtered = groups.map((group) => ({
    ...group,
    files: group.files.filter((file) => !search.trim() || file.name.toLowerCase().includes(search.toLowerCase()) || file.relativePath.toLowerCase().includes(search.toLowerCase())),
  }))

  if (activeChange && sessionId) {
    return <WorkspaceMemoryChangeShelf
      changes={changes}
      onOpenFile={(change) => {
        setActiveChangeId(null)
        const file = groups.find((group) => group.scope === 'legacy')?.files.find(
          (entry) => entry.kind === 'memory' && entry.relativePath === change.relativePath && entry.exists,
        )
        if (file) void select('legacy', file)
        else setError('对应的旧工作区记忆文件已不存在')
      }}
      onDismissChanges={() => { setActiveChangeId(null); onCloseChangeView?.() }}
      className="h-full min-h-0 overflow-auto bg-content-area p-3"
    />
  }

  return <div className={cn('flex min-h-0 flex-col gap-5', embedded && 'h-full gap-3')}>
    {embedded && <div className="flex shrink-0 items-center gap-2 rounded-xl bg-muted/45 px-3 py-2">
      <Brain className="size-4 text-foreground/65" /><div><div className="text-sm font-semibold">记忆</div><div className="text-[11px] text-muted-foreground">全局与当前项目分别保存</div></div>
    </div>}
    {!embedded && <SettingsCard divided={false}><div className="flex items-center justify-between gap-3 p-4">
      <div><div className="text-sm font-medium">建立项目地图与协作画像</div><div className="mt-1 text-xs text-muted-foreground">仅在你主动确认后建立项目知识，不扫描历史会话。</div></div>
      <Button onClick={() => void startKnowledge()} disabled={bootstrapping || !hasProject}><Sparkles size={14} className="mr-1.5" />{bootstrapping ? '创建中...' : '同意并开始建立'}</Button>
    </div></SettingsCard>}
    {!embedded && <SettingsCard divided={false}><div className="flex items-center justify-between gap-3 p-4">
      <div><div className="text-sm font-medium">授权会话补证据</div><div className="mt-1 text-xs text-muted-foreground">只在你发送草稿后分批整理历史会话；不会自动扫描。</div></div>
      <div className="flex shrink-0 items-center gap-2"><select aria-label="历史会话范围" value={historyRange} onChange={(event) => setHistoryRange(event.target.value as MemoryHistoryRange)} disabled={scanningHistory || !hasProfile} className="h-9 rounded-md border border-border bg-background px-2 text-xs disabled:opacity-50">
        {MEMORY_HISTORY_RANGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select><Button variant="outline" onClick={() => void startHistoryEvidence()} disabled={scanningHistory || !hasProfile}>{scanningHistory ? '创建中...' : '授权整理'}</Button></div>
    </div></SettingsCard>}
    {!hasProject && !loading && <p className="px-2 text-xs text-muted-foreground">当前未绑定本地项目文件夹；绑定后才会读取该项目的记忆和 AGENTS.md。</p>}
    {error && <p role="alert" className="rounded-lg bg-destructive/10 p-2 text-xs text-destructive">{error}</p>}
    <div className={cn('grid min-h-[520px] gap-4 lg:grid-cols-[280px_minmax(0,1fr)]', embedded && 'min-h-0 flex-1 grid-cols-[180px_minmax(0,1fr)] gap-3')}>
      <SettingsCard divided={false} className="min-h-0 overflow-hidden"><div className="flex h-full min-h-0 flex-col">
        <div className="flex items-center justify-between border-b border-border/50 px-3 py-2"><span className="text-[13px] font-medium text-foreground/75">记忆文件</span><button type="button" title="刷新" aria-label="刷新记忆" onClick={() => void refreshCurrent()} className="rounded p-1 text-muted-foreground hover:bg-accent"><RefreshCw size={14} /></button></div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {loading ? <p className="p-2 text-xs text-muted-foreground">加载中...</p> : filtered.map((group) => {
            const tree = memoryTree(group.files)
            const agents = group.files.find((file) => file.kind === 'agents')
            const missingIndex = group.files.find((file) => file.kind === 'memory' && file.relativePath === 'MEMORY.md' && !file.exists)
            return <section key={group.scope} className="mb-3">
              <h3 className="px-2 py-2 text-xs font-medium text-foreground/70">{group.scope === 'global' ? '全局记忆' : group.scope === 'project' ? '当前项目记忆' : '旧工作区（只读）'}</h3>
              {agents && (!search.trim() || agents.name.toLowerCase().includes(search.toLowerCase())) && <div className="flex items-center gap-0.5"><button type="button" onClick={() => void select(group.scope, agents)} className={cn('flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent/60', selected?.scope === group.scope && selected.file.kind === 'agents' && 'bg-accent')}><FileText size={14} className="shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate">AGENTS.md</span>{!agents.exists && <span className="text-[10px] text-muted-foreground">未建立</span>}</button>{agents.exists && <button type="button" title="打开文件所在位置" aria-label="打开 AGENTS.md 所在位置" onClick={() => reveal(group.scope, 'agents', agents.relativePath)} className="rounded p-1 text-muted-foreground hover:bg-accent"><FolderOpen size={13} /></button>}</div>}
              <div className="mt-3 px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70">长期记忆</div>
              {missingIndex && (!search.trim() || missingIndex.name.toLowerCase().includes(search.toLowerCase())) && <button type="button" onClick={() => void select(group.scope, missingIndex)} className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent/60', selected?.scope === group.scope && selected.file.kind === 'memory' && selected.file.relativePath === missingIndex.relativePath && 'bg-accent')}><FileText size={14} className="shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate">MEMORY.md</span><span className="text-[10px] text-muted-foreground">未建立</span></button>}
              {tree.map((node) => <MemoryTreeNode key={node.relativePath} node={node} level={0} selectedPath={selected?.scope === group.scope && selected.file.kind === 'memory' ? selected.file.relativePath : null} expanded={new Set([...expanded].filter((key) => key.startsWith(`${group.scope}:`)).map((key) => key.slice(group.scope.length + 1)))} contentMatches={new Map()} onToggle={(path) => setExpanded((old) => { const key = `${group.scope}:${path}`; const next = new Set(old); if (next.has(key)) next.delete(key); else next.add(key); return next })} onOpen={(path) => { const file = group.files.find((entry) => entry.kind === 'memory' && entry.relativePath === path); if (file) void select(group.scope, file) }} onReveal={(path) => reveal(group.scope, 'memory', path)} />)}
            </section>
          })}
        </div>
      </div></SettingsCard>
      <SettingsCard divided={false} className="min-h-0 overflow-hidden"><div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/50 px-4 py-3"><div className="min-w-0"><div className="truncate text-sm font-medium text-foreground">{selected?.file.name ?? '未选择文件'}</div><div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">{selected ? `${selected.scope === 'global' ? '全局' : selected.scope === 'project' ? '当前项目' : '旧工作区'} · ${selected.file.relativePath}${readOnly ? ' · 只读' : ''}` : '从左侧选择一个记忆文件'}</div></div>
          {!readOnly && <Button size="sm" onClick={() => void save()} disabled={saving || loadingFile || draft === base}>{saving ? '保存中...' : '保存'}</Button>}
        </div>
        {loadingFile ? <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">读取文件中...</div> : selected ? <div className="min-h-0 flex-1 overflow-y-auto"><LiveMarkdownEditor key={`${selected.scope}:${selected.file.kind}:${selected.file.relativePath}`} value={draft} onChange={(value) => { if (!readOnly) setDraft(value) }} onSave={readOnly ? undefined : () => { void save() }} readOnly={readOnly || saving} className="live-markdown-external-scroll" /></div> : <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">从左侧选择一个记忆文件</div>}
      </div></SettingsCard>
    </div>
  </div>
}
