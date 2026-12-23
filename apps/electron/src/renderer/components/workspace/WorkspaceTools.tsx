import * as React from 'react'
import { useAtomValue } from 'jotai'
import { Check, CircleDashed, CircleX, ListChecks, LoaderCircle } from 'lucide-react'
import type { SDKAssistantMessage, SDKMessage, SDKToolUseBlock } from '@proma/shared'
import {
  agentLiveMessagesAtomFamily, agentMessageRefreshAtom, agentSDKMessagesCacheAtom, agentSessionsAtom,
  agentSessionPathMapAtom, agentSessionStreamingStateAtomFamily, agentTerminalTabsAtom, agentWorkspacesAtom,
} from '@/atoms/agent-atoms'
import { getCommandResults } from '@/components/agent/command-runs'
import { getInputSummary, getToolDisplayName, getToolIcon } from '@/components/agent/tool-utils'
import { FileBrowser } from '@/components/file-browser'
import { useOpenPreview } from '@/components/diff/preview-opener'
import { TerminalTabContent } from '@/components/tabs/TerminalTabContent'
import type { WorkspaceContent } from '@/lib/workspace-layout'

export function WorkspaceTool({ item }: { item: WorkspaceContent }): React.ReactElement | null {
  if (item.type === 'steps') return <ExecutionSteps sessionId={item.sessionId} />
  if (item.type === 'files') return <WorkspaceFiles sessionId={item.sessionId} />
  if (item.type === 'terminal') return <WorkspaceTerminal sessionId={item.sessionId} terminalId={item.tabId} />
  return null
}

function WorkspaceTerminal({ sessionId, terminalId }: { sessionId: string; terminalId: string }): React.ReactElement {
  const terminal = useAtomValue(agentTerminalTabsAtom).get(sessionId)?.find((entry) => entry.terminalId === terminalId)
  const dir = useAtomValue(agentSessionPathMapAtom).get(sessionId)
  return (
    <TerminalTabContent sessionId={sessionId} terminalId={terminalId} cwd={terminal?.cwd ?? dir ?? undefined} terminateOnUnmount={false} />
  )
}

function WorkspaceFiles({ sessionId }: { sessionId: string }): React.ReactElement {
  const session = useAtomValue(agentSessionsAtom).find((entry) => entry.id === sessionId)
  const workspace = useAtomValue(agentWorkspacesAtom).find((entry) => entry.id === session?.workspaceId)
  const sessionPath = useAtomValue(agentSessionPathMapAtom).get(sessionId)
  const [project, setProject] = React.useState<string | null>(null)
  const openPreview = useOpenPreview()
  const access = React.useMemo(() => ({ sessionId, unrestricted: true }), [sessionId])
  const slug = workspace?.slug
  const missing = !!(workspace?.projectRootPath && workspace.projectRootStatus && workspace.projectRootStatus !== 'available')
  React.useEffect(() => {
    let disposed = false
    setProject(null)
    if (slug && !missing) {
      void window.electronAPI.getWorkspaceFilesPath(slug).then((path) => {
        if (!disposed) setProject(path)
      }).catch(() => undefined)
    }
    return () => { disposed = true }
  }, [slug, missing, workspace?.projectRootPath])
  const roots = React.useMemo(() => [
    ...(project ? [{ path: project, scope: 'project' as const }] : []),
    ...(sessionPath ? [{ path: sessionPath, scope: 'session' as const }] : []),
  ], [project, sessionPath])
  const preview = React.useCallback((filePath: string) => {
    openPreview(sessionId, { filePath, previewOnly: true, unrestricted: true, basePaths: roots.map((root) => root.path) })
  }, [sessionId, roots, openPreview])
  return (
    <div className="flex h-full min-h-0 flex-col">
      {missing && <div className="px-3 py-2 text-xs text-destructive">项目根目录暂不可用</div>}
      {roots.length ? (
        <FileBrowser roots={roots} access={access} projectRootPath={project} onFilePreview={preview} showSessionBadge={false} embedded />
      ) : <div className="m-auto text-xs text-muted-foreground">此会话暂无可用目录</div>}
    </div>
  )
}

interface ExecutionRow {
  id: string
  title: string
  detail: string | null
  name: string
  status: 'done' | 'failed' | 'active' | 'unknown'
}

/** 只显示公开工具调用。完成和失败以 tool_result 为准，不把整轮结束推断为工具成功。 */
export function executionRows(messages: SDKMessage[], live: SDKMessage[], running: boolean): ExecutionRow[] {
  const all = [...messages, ...live]
  const results = getCommandResults(all)
  const tools = new Map<string, ExecutionRow>()
  for (const message of all) {
    if (message.type !== 'assistant') continue
    const content = (message as SDKAssistantMessage).message?.content
    if (!Array.isArray(content)) continue
    for (const block of content) {
      if (block.type !== 'tool_use' || typeof block.name !== 'string' || typeof block.id !== 'string') continue
      const tool = block as SDKToolUseBlock
      const failed = results.get(tool.id)
      tools.set(tool.id, {
        id: tool.id, name: tool.name, title: getToolDisplayName(tool.name),
        detail: tool.input && typeof tool.input === 'object' ? getInputSummary(tool.name, tool.input) : null,
        status: failed !== undefined ? failed ? 'failed' : 'done' : running && live.includes(message) ? 'active' : 'unknown',
      })
    }
  }
  return [...tools.values()]
}

function ExecutionSteps({ sessionId }: { sessionId: string }): React.ReactElement {
  const cached = useAtomValue(agentSDKMessagesCacheAtom).get(sessionId)
  const live = useAtomValue(agentLiveMessagesAtomFamily(sessionId))
  const running = useAtomValue(agentSessionStreamingStateAtomFamily(sessionId))?.running === true
  const revision = useAtomValue(agentMessageRefreshAtom).get(sessionId)
  const [history, setHistory] = React.useState<SDKMessage[] | null>(cached ?? null)
  const [failed, setFailed] = React.useState(false)
  const [limit, setLimit] = React.useState(100)
  const scroller = React.useRef<HTMLDivElement>(null)
  const follow = React.useRef(true)
  React.useEffect(() => {
    let disposed = false
    setFailed(false)
    void window.electronAPI.getAgentSessionSDKMessages(sessionId)
      .then((messages) => { if (!disposed) setHistory(messages) })
      .catch(() => { if (!disposed) setFailed(true) })
    return () => { disposed = true }
  }, [sessionId, revision, running])
  const rows = React.useMemo(() => executionRows(history ?? cached ?? [], live, running), [history, cached, live, running])
  React.useLayoutEffect(() => {
    if (scroller.current && follow.current) scroller.current.scrollTop = scroller.current.scrollHeight
  }, [rows.length])
  const statusLabel = { done: '已完成', failed: '失败', active: '执行中', unknown: '未收到结果' }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-border/50 px-4 py-3 text-xs text-muted-foreground">
        <ListChecks size={15} />{running ? '正在执行' : '工具调用'}<span className="ml-auto tabular-nums">{rows.length} 项</span>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto px-4 py-2" onScroll={(e) => {
        const node = e.currentTarget
        follow.current = node.scrollHeight - node.clientHeight - node.scrollTop < 36
      }}>
        {rows.length > limit && <button className="mb-2 text-xs text-muted-foreground hover:text-foreground" onClick={() => setLimit((v) => v + 100)}>显示更早的调用</button>}
        {!rows.length && <p className="pt-6 text-center text-xs text-muted-foreground">{failed ? '读取执行记录失败' : !history ? '正在读取…' : '暂时没有工具调用'}</p>}
        {rows.slice(-limit).map((row) => {
          const Icon = getToolIcon(row.name)
          const Result = { done: Check, failed: CircleX, active: LoaderCircle, unknown: CircleDashed }[row.status]
          return (
            <div key={row.id} className="flex items-start gap-2.5 border-b border-border/40 py-2.5 text-xs last:border-b-0">
              <Icon size={14} className="mt-0.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1"><div className="font-medium">{row.title}</div>
                {row.detail && <div className="mt-1 line-clamp-3 break-all text-muted-foreground" title={row.detail}>{row.detail}</div>}
              </div>
              <span title={statusLabel[row.status]} aria-label={statusLabel[row.status]}>
                <Result size={14} className={({ done: 'text-emerald-600', failed: 'text-destructive', active: 'animate-spin text-primary motion-reduce:animate-none', unknown: 'text-muted-foreground' })[row.status]} />
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
