/**
 * ChatModeSelector — 对话模式切换器
 *
 * 四档：执行 / 计划 / 目标 / Fusion，合并为一个按钮，点击展开菜单选择；菜单里每项带一行小字说明。
 * 它接管了原先的权限模式按钮：权限模式不再是独立的用户选项，而是由对话模式派生，
 * 因此这里只写 chatMode，由主进程一并落盘派生出的 permissionMode 并热切换运行时。
 *
 * 每个会话独立持久化，重启后各自恢复。
 */

import * as React from 'react'
import { useAtomValue, useStore } from 'jotai'
import { toast } from 'sonner'
import { Check, ChevronDown, ClipboardList, Hammer, Network, Target } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import {
  agentChatModeMapAtom,
  agentDefaultChatModeAtom,
  agentPlanModeSessionsAtom,
  sessionAllowsCollaborationAtom,
  sessionExistsAtom,
  sessionPersistedChatModeAtom,
} from '@/atoms/agent-atoms'
import type { PromaChatMode } from '@proma/shared'
import { PROMA_CHAT_MODE_CONFIG, PROMA_CHAT_MODE_ORDER } from '@proma/shared'
import { saveChatMode } from '@/lib/agent-session-settings'
import { inputToolbarButtonClass } from '@/components/ai-elements/input-toolbar-styles'

const MODE_ICONS: Record<PromaChatMode, React.ComponentType<{ className?: string }>> = {
  build: Hammer,
  plan: ClipboardList,
  goal: Target,
  fusion: Network,
}

/** 主按钮只显示当前模式，菜单保留完整名称。 */
const MODE_SHORT_LABEL: Record<PromaChatMode, string> = {
  build: '执行',
  plan: '计划',
  goal: '目标',
  fusion: 'Fusion',
}

interface ChatModeSelectorProps {
  sessionId: string
}

/**
 * 某会话当前展示的对话模式（只读）：与 ChatModeSelector 按钮上显示的一致，
 * 供输入区其他控件（如 Fusion 的子 Agent 选择器）按模式显隐。
 */
export function useDisplayedChatMode(sessionId: string): PromaChatMode {
  const modeMap = useAtomValue(agentChatModeMapAtom)
  const planModeSessions = useAtomValue(agentPlanModeSessionsAtom)
  const defaultMode = useAtomValue(agentDefaultChatModeAtom)
  const persistedMode = useAtomValue(sessionPersistedChatModeAtom(sessionId))
  const canCollaborate = useAtomValue(sessionAllowsCollaborationAtom(sessionId))
  if (planModeSessions.has(sessionId)) return 'plan'
  const mode = modeMap.get(sessionId) ?? persistedMode ?? defaultMode
  return mode === 'fusion' && !canCollaborate ? 'build' : mode
}

export function ChatModeSelector({ sessionId }: ChatModeSelectorProps): React.ReactElement | null {
  const store = useStore()
  const sessionExists = useAtomValue(sessionExistsAtom(sessionId))
  const canCollaborate = useAtomValue(sessionAllowsCollaborationAtom(sessionId))
  const mode = useDisplayedChatMode(sessionId)

  const selectMode = async (nextMode: PromaChatMode): Promise<void> => {
    if (nextMode === mode) return
    try {
      await saveChatMode(store, sessionId, nextMode, () => window.electronAPI.updateSessionChatMode(sessionId, nextMode))
    } catch (error) {
      toast.error('对话模式切换失败', { description: error instanceof Error ? error.message : String(error) })
    }
  }

  const ActiveIcon = MODE_ICONS[mode]

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={!sessionExists}
          aria-label={`对话模式：${MODE_SHORT_LABEL[mode]}`}
          className={cn(inputToolbarButtonClass, 'chat-mode-trigger inline-flex h-8 min-w-max w-auto shrink-0 flex-row items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium leading-none')}
        >
          <ActiveIcon className="size-3.5" />
          <span>{MODE_SHORT_LABEL[mode]}</span>
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={6} className="proma-surface-solid z-[100] w-64 max-w-[calc(100vw-24px)]">
        {PROMA_CHAT_MODE_ORDER.map((value) => {
          if (value === 'fusion' && !canCollaborate) return null
          const Icon = MODE_ICONS[value]
          return (
            <DropdownMenuItem key={value} onSelect={() => { void selectMode(value) }} className="flex items-start gap-2 py-2">
              <Icon className="mt-0.5 size-3.5" />
              {/* 名称 + 一行小字说明（说明较长时折行，不撑宽菜单） */}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span>{value === 'build' ? '执行模式' : PROMA_CHAT_MODE_CONFIG[value].label}</span>
                <span className="text-xs leading-[1.15rem] text-muted-foreground">{PROMA_CHAT_MODE_CONFIG[value].description}</span>
              </span>
              {mode === value && <Check className="mt-0.5 size-3.5" />}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
