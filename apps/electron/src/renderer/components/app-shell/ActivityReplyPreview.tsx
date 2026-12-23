import * as React from 'react'
import { useAtomValue } from 'jotai'
import { selectAtom } from 'jotai/utils'
import type { AgentSessionMeta, SDKMessage } from '@proma/shared'
import { agentSDKMessagesCacheAtom, agentLiveMessagesAtomFamily } from '@/atoms/agent-atoms'
import { latestAssistantReply, loadActivityReply } from '@/lib/activity-reply'
const EMPTY_MESSAGES: SDKMessage[] = []

/**
 * 活动行里的回复预览：最多 2 行，读到内容前不占高度，也不留间距。
 * 空预览仍渲染零高度的锚点，IntersectionObserver 靠它判断该行是否进入视野并触发懒加载。
 */
export function ActivityReplyPreview({ session }: { session: AgentSessionMeta }): React.ReactElement {
  const anchor = React.useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = React.useState(false)
  const [loaded, setLoaded] = React.useState<{ key: string; text: string } | null>(null)
  const key = `${session.id}:${session.updatedAt}`
  const cacheAtom = React.useMemo(() => selectAtom(agentSDKMessagesCacheAtom, cache => cache.get(session.id) ?? EMPTY_MESSAGES), [session.id])
  const cached = useAtomValue(cacheAtom)
  const live = useAtomValue(agentLiveMessagesAtomFamily(session.id))
  React.useEffect(() => {
    if (!anchor.current) return
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)), { rootMargin: '80px' })
    observer.observe(anchor.current)
    return () => observer.disconnect()
  }, [])
  React.useEffect(() => {
    if (!visible) return
    let cancelled = false
    loadActivityReply(session.id, session.updatedAt).then(text => {
      if (!cancelled) setLoaded({ key, text })
    }).catch(error => console.warn('[活动回复预览] 读取失败', error))
    return () => { cancelled = true }
  }, [visible, key, session.id, session.updatedAt])
  // 流式刷新会频繁重渲染；预览文本只在输入变化时重算，避免每次都跑 Markdown 清理。
  const loadedText = loaded?.key === key ? loaded.text : ''
  const text = React.useMemo(
    () => latestAssistantReply(live) || loadedText || latestAssistantReply(cached),
    [live, loadedText, cached],
  )
  return (
    <span
      ref={anchor}
      data-activity-reply
      title={text || undefined}
      // line-clamp 自带 display:-webkit-box，不能再叠 block；空文本用 block 保持零高度的可观察锚点。
      className={text ? 'mt-1 line-clamp-2 text-[13px] leading-5 text-foreground/70 [overflow-wrap:anywhere]' : 'block'}
    >
      {text || null}
    </span>
  )
}
