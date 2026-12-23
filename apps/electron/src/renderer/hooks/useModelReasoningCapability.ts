import * as React from 'react'
import { useAtomValue } from 'jotai'
import type { ReasoningCapability } from '@proma/shared'
import { channelsAtom } from '@/atoms/chat-atoms'

/** Agent / Chat 共用主进程结果；读取中或失败时不猜一套可调档位。 */
export function useModelReasoningCapability(channelId?: string | null, modelId?: string | null): ReasoningCapability | undefined {
  const channels = useAtomValue(channelsAtom)
  const revision = channels.find(channel => channel.id === channelId)?.updatedAt
  const key = JSON.stringify([channelId, modelId, revision])
  const [result, setResult] = React.useState<{ key: string; capability?: ReasoningCapability }>({ key: '' })
  React.useEffect(() => {
    if (!channelId || !modelId) return
    let cancelled = false
    void window.electronAPI.getPiReasoningCapability(channelId, modelId).then(capability => {
      if (!cancelled) setResult({ key, capability: capability ?? { source: 'unknown', mode: 'unknown', levels: [], defaultLevel: 'off' } })
    }).catch(error => {
      console.warn('[思考能力] 读取失败:', error)
      if (!cancelled) setResult({ key, capability: { source: 'unknown', mode: 'unknown', levels: [], defaultLevel: 'off' } })
    })
    return () => { cancelled = true }
  }, [channelId, modelId, key])
  return result.key === key ? result.capability : undefined
}
