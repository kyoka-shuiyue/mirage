import * as React from 'react'
import { useAtom, useAtomValue, useStore } from 'jotai'
import { Bookmark, BookmarkPlus, Equal, PanelsTopLeft, Square, SquarePen, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { currentWorkspaceAtom, previousWorkspaceLayoutAtom, savedWorkspaceShapeAtom, workspaceLayoutAtom } from '@/atoms/workspace-layout'
import { activeTabAtom } from '@/atoms/tab-atoms'
import { useWorkspaceActions } from '@/hooks/useWorkspaceActions'
import { useCreateSession } from '@/hooks/useCreateSession'
import {
  arrangeWorkspace, balanceWorkspace, currentItem, focusedPane, rememberShape, restoreShape,
  singleWorkspace, workspacePreset, workspacePresets, type WorkspaceNode,
} from '@/lib/workspace-layout'
import { suspendWorkspaceSurfaces } from '@/lib/workspace-surfaces'
import './workspace.css'

function Miniature({ node, weight = 1 }: { node: WorkspaceNode; weight?: number }): React.ReactElement {
  if (node.kind === 'pane') return <span className="mirage-layout-tile" style={{ flex: weight }} />
  return (
    <span className="flex min-h-0 gap-[3px]" style={{ flex: weight, flexDirection: node.axis === 'x' ? 'row' : 'column' }}>
      <Miniature node={node.first} weight={node.ratio} />
      <Miniature node={node.second} weight={1 - node.ratio} />
    </span>
  )
}

export function useWorkspacePopover(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = React.useState(false)
  React.useEffect(() => {
    if (open) return suspendWorkspaceSurfaces()
  }, [open])
  return [open, setOpen]
}

export function WorkspaceLayoutButton(): React.ReactElement {
  const [open, setOpen] = useWorkspacePopover()
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="mirage-pane-action titlebar-no-drag" title="布局 · 也可从左栏拖入对话" aria-label="布局">
          <PanelsTopLeft size={15} />
        </button>
      </PopoverTrigger>
      {open && <LayoutChoices dismiss={() => setOpen(false)} />}
    </Popover>
  )
}

function LayoutChoices({ dismiss }: { dismiss: () => void }): React.ReactElement {
  const layout = useAtomValue(currentWorkspaceAtom)
  const split = useAtomValue(workspaceLayoutAtom)
  const previous = useAtomValue(previousWorkspaceLayoutAtom)
  const [saved, setSaved] = useAtom(savedWorkspaceShapeAtom)
  const { commit, place, undo } = useWorkspaceActions()
  const { createAgent, createChat } = useCreateSession()
  const store = useStore()
  const pres = React.useMemo(() => workspacePresets.map((name) => ({ name, shape: workspacePreset(name) })), [])
  const restored = React.useMemo(() => restoreShape(saved), [saved])
  const selected = layout && currentItem(focusedPane(layout))
  const select = (shape: WorkspaceNode) => {
    if (layout) commit(arrangeWorkspace(layout, shape))
    dismiss()
  }
  const createBeside = async () => {
    const type = store.get(activeTabAtom)?.type === 'chat' ? 'chat' : 'agent'
    dismiss()
    const id = await (type === 'chat' ? createChat : createAgent)({ open: false })
    if (id) place({ type, sessionId: id }, 'right')
    else toast.error('未能新建对话')
  }
  return (
    <PopoverContent align="end" collisionPadding={10} className="mirage-layout-popover w-[266px] p-2">
      <div className="px-2 pb-2 pt-1 text-xs text-muted-foreground">选择排法</div>
      <div className="grid grid-cols-3 gap-1">
        {pres.map(({ name, shape }) => (
          <button type="button" key={name} className="mirage-layout-preset" onClick={() => select(shape)}>
            <span className="flex h-8 w-[52px] gap-[3px]" aria-hidden="true"><Miniature node={shape} /></span>
            {name}
          </button>
        ))}
      </div>
      <div className="my-1.5 border-t border-border/60" />
      {split && layout && (
        <>
          {layout.root.kind === 'split' && (
            <>
              <button className="mirage-layout-option" onClick={() => { commit({ ...layout, root: balanceWorkspace(layout.root), zoom: undefined }); dismiss() }}><Equal />均分宽高</button>
              <button className="mirage-layout-option" onClick={() => { setSaved(rememberShape(layout.root)); dismiss(); toast.success('已记住排法和比例') }}><BookmarkPlus />记住当前布局</button>
            </>
          )}
          <button className="mirage-layout-option" onClick={() => {
            const active = store.get(activeTabAtom)
            if (active) commit(singleWorkspace({ type: active.type === 'chat' ? 'chat' : 'agent', sessionId: active.sessionId }))
            else commit(null)
            dismiss()
          }}><Square />{selected?.type === 'chat' || selected?.type === 'agent' ? '只看当前对话' : '回到所属对话'}</button>
        </>
      )}
      {restored && <button className="mirage-layout-option" onClick={() => select(restored)}><Bookmark />恢复我的布局</button>}
      {previous && <button className="mirage-layout-option" onClick={() => { undo(); dismiss() }}><Undo2 />撤销上次调整</button>}
      <button className="mirage-layout-option" onClick={() => { void createBeside() }}><SquarePen />在右边新建对话</button>
    </PopoverContent>
  )
}
