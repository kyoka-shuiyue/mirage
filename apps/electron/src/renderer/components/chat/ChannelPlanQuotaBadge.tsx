import * as React from 'react'
import type { Channel } from '@proma/shared'
import { cn } from '@/lib/utils'
import { supportsChannelPlanQuota, fetchChannelPlanQuota, watchChannelPlanQuota } from '@/lib/channel-plan-quota'
import { currentPlanQuota, getPlanQuotaDisplay, planQuotaChannelKey } from '@/lib/channel-plan-quota-display'
import type { LoadedPlanQuota } from '@/lib/channel-plan-quota-display'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export function ChannelPlanQuotaBadge({ channel }: { channel: Channel }): React.ReactElement | null {
  const [loaded, setLoaded] = React.useState<LoadedPlanQuota | null>(null)
  const channelKey = planQuotaChannelKey(channel)

  React.useEffect(() => {
    if (!supportsChannelPlanQuota(channel)) return

    return watchChannelPlanQuota(channel.id, channel.updatedAt, result => setLoaded({ channelKey, result }))
  }, [channel.id, channel.provider, channel.baseUrl, channel.updatedAt, channelKey])

  if (!supportsChannelPlanQuota(channel)) return null
  const quota = currentPlanQuota(loaded, channelKey)
  const display = getPlanQuotaDisplay(quota, channel.provider)
  if (!display) return null

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`${display.title}，点击刷新额度`}
          onClick={(event) => {
            event.stopPropagation()
            void fetchChannelPlanQuota(channel.id, channel.updatedAt, true)
              .then(result => setLoaded({ channelKey, result }))
          }}
          className={cn(
            'ml-auto shrink-0 rounded border px-1.5 py-0.5 text-[10px] leading-none outline-none focus-visible:ring-2 focus-visible:ring-ring',
            display.muted
              ? 'border-transparent bg-transparent text-muted-foreground/70'
              : 'border-foreground/10 bg-background/70 text-foreground/70',
          )}
        >
          {display.summary}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-sm whitespace-pre-line">{display.title}</TooltipContent>
    </Tooltip>
  )
}
