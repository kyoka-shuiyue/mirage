import * as React from 'react'
import { useAtomValue, useStore } from 'jotai'
import { ArrowLeft, Bot, CirclePlus, Ellipsis, FolderOpen, Globe, ListChecks, MessageSquare, MessagesSquare, PanelRight, Replace, Search, SquarePen, SquareTerminal } from 'lucide-react'
import { toast } from 'sonner'
import { agentSessionsAtom, agentTerminalTabsAtom } from '@/atoms/agent-atoms'
import { useWorkspaceBrowser } from '@/hooks/useWorkspaceBrowser'
import { conversationsAtom } from '@/atoms/chat-atoms'
import { activeTabAtom } from '@/atoms/tab-atoms'
import { currentWorkspaceAtom } from '@/atoms/workspace-layout'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useCreateSession } from '@/hooks/useCreateSession'
import { useWorkspaceActions } from '@/hooks/useWorkspaceActions'
import { currentItem, panes, workspacePaneFor, type WorkspaceContent, type WorkspaceDrop, type WorkspacePane } from '@/lib/workspace-layout'
import { useWorkspacePopover } from './WorkspaceLayoutButton'

export function WorkspaceContentPicker({ target }: { target: WorkspacePane }): React.ReactElement {
  const [open, setOpen] = useWorkspacePopover()
  const empty = !target.tabs.length
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {empty ? (
          <button type="button" className="mirage-empty-action"><CirclePlus size={18} />选择内容</button>
        ) : (
          <button type="button" className="mirage-pane-action" aria-label="添加或切换内容" title="添加或切换内容"><Ellipsis size={16} /></button>
        )}
      </PopoverTrigger>
      {open && <ContentChoices target={target} dismiss={() => setOpen(false)} />}
    </Popover>
  )
}

function ContentChoices({ target, dismiss }: { target: WorkspacePane; dismiss: () => void }): React.ReactElement {
  const store = useStore()
  const { place } = useWorkspaceActions()
  const showBrowser = useWorkspaceBrowser()
  const { createAgent, createChat } = useCreateSession()
  const active = useAtomValue(activeTabAtom)
  const agents = useAtomValue(agentSessionsAtom)
  const chats = useAtomValue(conversationsAtom)
  const layout = useAtomValue(currentWorkspaceAtom)
  const [mode, setMode] = React.useState<'menu' | 'replace' | 'choose'>('menu')
  const [search, setSearch] = React.useState('')
  const item = currentItem(target)
  const owner = item && item.type !== 'chat' ? item.sessionId
    : active?.type === 'agent' ? active.sessionId
      : layout && panes(layout.root).map(currentItem).find((entry) => entry && entry.type !== 'chat')?.sessionId
  const insert = (content: WorkspaceContent, override?: WorkspaceDrop) => {
    const current = store.get(currentWorkspaceAtom)
    if (!current) return
    const existing = workspacePaneFor(current, content)
    const vacant = panes(current.root).find((p) => !p.tabs.length)
    const dest = mode !== 'replace' && !override && item && vacant ? vacant : target
    const where = override ?? (mode === 'replace' || existing || !dest.tabs.length ? 'take' : 'right')
    place(content, where, dest.id)
    dismiss()
  }
  const addSession = async () => {
    const type = active?.type === 'chat' ? 'chat' : 'agent'
    const id = await (type === 'chat' ? createChat : createAgent)({ open: false })
    if (id) insert({ type, sessionId: id })
    else toast.error('未能新建对话')
  }
  const addTerminal = () => {
    if (!owner) return
    const tabId = crypto.randomUUID()
    store.set(agentTerminalTabsAtom, (prev) => new Map(prev).set(owner, [
      ...(prev.get(owner) ?? []), { terminalId: tabId, title: '终端' },
    ]))
    insert({ type: 'terminal', sessionId: owner, tabId })
  }
  const options = mode === 'menu' ? [] : [
    ...agents.filter((entry) => !entry.archived).map((entry) => ({ type: 'agent' as const, ...entry })),
    ...chats.filter((entry) => !entry.archived).map((entry) => ({ type: 'chat' as const, ...entry })),
  ].filter((entry) => (entry.title ?? '').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  return (
    <PopoverContent align={item ? 'end' : 'center'} collisionPadding={12} className="mirage-layout-popover w-[246px] p-1.5">
      {mode === 'menu' ? (
        <>
          <div className="px-2 py-1.5 text-xs text-muted-foreground">{item ? '在旁边打开' : '选择这里的内容'}</div>
          <button className="mirage-layout-option" onClick={() => { void addSession() }}><SquarePen />新对话</button>
          <button className="mirage-layout-option" onClick={() => setMode('choose')}><MessagesSquare />选择已有对话</button>
          {owner && (
            <>
              <div className="my-1 border-t border-border/60" />
              <div className="truncate px-2 py-1 text-[11px] text-muted-foreground">{agents.find((a) => a.id === owner)?.title ?? '当前 Agent'}</div>
              <button className="mirage-layout-option" onClick={() => { showBrowser(owner, target.id, false); dismiss() }}><Globe />内置浏览器</button>
              <button className="mirage-layout-option" onClick={() => insert({ type: 'steps', sessionId: owner })}><ListChecks />执行过程</button>
              <button className="mirage-layout-option" onClick={() => insert({ type: 'files', sessionId: owner })}><FolderOpen />项目文件</button>
              <button className="mirage-layout-option" onClick={addTerminal}><SquareTerminal />终端</button>
            </>
          )}
          {item && (
            <>
              <div className="my-1 border-t border-border/60" />
              <button className="mirage-layout-option" onClick={() => setMode('replace')}><Replace />切换这里的对话</button>
              {target.tabs.length > 1 && <button className="mirage-layout-option" onClick={() => insert(item, 'right')}><PanelRight />移到右边</button>}
            </>
          )}
        </>
      ) : (
        <>
          <div className="mb-1 flex items-center gap-1 border-b border-border/60 pb-1">
            <button type="button" aria-label="返回" className="mirage-pane-action" onClick={() => setMode('menu')}><ArrowLeft size={14} /></button>
            <Search size={13} className="text-muted-foreground" />
            <input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索对话" aria-label="搜索对话" className="min-w-0 flex-1 bg-transparent p-1 text-xs outline-none" />
          </div>
          <div className="max-h-64 overflow-y-auto">
            {options.map((entry) => {
              const tab = { type: entry.type, sessionId: entry.id }
              return (
                <button key={entry.id} className="mirage-layout-option" onClick={() => insert(tab)}>
                  {entry.type === 'chat' ? <MessageSquare /> : <Bot />}
                  <span className="min-w-0 flex-1 truncate text-left">{entry.title || '新对话'}</span>
                  {layout && workspacePaneFor(layout, tab) && <span className="text-[10px] text-muted-foreground">已打开</span>}
                </button>
              )
            })}
            {!options.length && <div className="p-4 text-center text-xs text-muted-foreground">没有匹配的对话</div>}
          </div>
        </>
      )}
    </PopoverContent>
  )
}
