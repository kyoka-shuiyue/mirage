import * as React from 'react'
import { Brain, ChevronDown } from 'lucide-react'
import { normalizeReasoningCapabilityLevel } from '@proma/shared'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { inputToolbarActiveButtonClass, inputToolbarButtonClass } from '@/components/ai-elements/input-toolbar-styles'
import { useConversationThinkingEnabled, useConversationThinkingLevel } from '@/hooks/useConversationSettings'
import { useModelReasoningCapability } from '@/hooks/useModelReasoningCapability'
import { OPENAI_THINKING_LABELS } from '../agent/AgentThinkingPopover'
import { ThinkingCapabilityStatus } from '../agent/ThinkingCapabilityStatus'
import { cn } from '@/lib/utils'

interface ChatThinkingPopoverProps {
  channelId?: string
  modelId?: string
}

export function ChatThinkingPopover({ channelId, modelId }: ChatThinkingPopoverProps): React.ReactElement {
  const [open, setOpen] = React.useState(false)
  const [thinkingEnabled, setThinkingEnabled] = useConversationThinkingEnabled()
  const [thinkingLevel, setThinkingLevel] = useConversationThinkingLevel()
  const capability = useModelReasoningCapability(channelId, modelId)
  const adjustable = capability?.mode === 'adjustable'
  const toggle = capability?.mode === 'toggle'
  const effectiveLevel = normalizeReasoningCapabilityLevel(capability, thinkingEnabled ? thinkingLevel : 'off')
  const canDisable = toggle || adjustable && capability.levels.includes('off')

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className={cn(inputToolbarButtonClass, 'chat-thinking-trigger', (adjustable || toggle) && effectiveLevel !== 'off' && inputToolbarActiveButtonClass)} aria-label="思考设置">
          <Brain className="size-5" />
          {adjustable && effectiveLevel && (
            <span aria-hidden className="thinking-caption hidden">
              {OPENAI_THINKING_LABELS[effectiveLevel]}
              <ChevronDown className="!size-3.5" />
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="center" sideOffset={8} className="w-56 space-y-3 p-3">
        {!adjustable && !toggle ? <ThinkingCapabilityStatus capability={capability} /> : <>
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium">思考模式</p>
            {canDisable && <Switch checked={effectiveLevel !== 'off'} onCheckedChange={enabled => { setThinkingEnabled(enabled); if (enabled && thinkingLevel === 'off') setThinkingLevel(capability.defaultLevel === 'off' ? 'high' : capability.defaultLevel) }} aria-label="启用思考模式" />}
          </div>
          {adjustable && <div className="space-y-2 border-t pt-3">
            <div className="grid grid-cols-2 gap-1">
              {capability.levels.filter(level => level !== 'off').map(level => (
                <Button key={level} type="button" variant={effectiveLevel === level ? 'secondary' : 'ghost'} size="sm" className="h-8 justify-start px-2 text-xs" onClick={() => { setThinkingLevel(level); setThinkingEnabled(true) }}>
                  {OPENAI_THINKING_LABELS[level]}
                </Button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">默认：{OPENAI_THINKING_LABELS[capability.defaultLevel]}</p>
          </div>}
        </>}
      </PopoverContent>
    </Popover>
  )
}
