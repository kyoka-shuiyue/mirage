import { useCallback } from 'react'
import { atom, useAtom } from 'jotai'
import { localDateKey } from '../settings/token-usage-format'
import { buildWelcomeUsage, type WelcomeUsage, type WelcomeUsageSource } from './welcome-usage'

interface WelcomeUsageState {
  data: WelcomeUsage | null
  /** 换日重读时的上一份已完成统计，单独按日期展示，不参与当天缓存。 */
  previousDay: WelcomeUsage | undefined
  loading: boolean
  error: string | null
}

interface UsageSnapshot extends WelcomeUsageState {
  day: string
  updatedAt: number
}

type RefreshReason = 'focus' | 'mount' | 'complete' | 'refresh'

/** 同一窗口的分屏共享一次扫描。只缓存欢迎页摘要，不持有会话排行和标题。 */
export function createWelcomeUsageAtom(read: (range: '7d') => Promise<WelcomeUsageSource>, now = Date.now) {
  const snapshot = atom<UsageSnapshot>({
    data: null, previousDay: undefined, loading: true, error: null, day: '', updatedAt: 0,
  })
  const queued = atom(false)
  return atom(
    get => get(snapshot),
    async function load(get, set, reason: RefreshReason = 'focus'): Promise<void> {
      const current = get(snapshot)
      const time = now()
      const day = localDateKey(time)
      const sameDay = day === current.day
      if (sameDay && current.loading) {
        // 扫描中结束的会话可能已错过本次文件读取。无论几次完结都只补读一次。
        if (reason === 'complete' || reason === 'mount') set(queued, true)
        return
      }
      if (sameDay && reason === 'focus' && current.data && time - current.updatedAt < 10_000) return
      const pending: UsageSnapshot = {
        data: sameDay ? current.data : null,
        previousDay: sameDay ? undefined : current.data ?? current.previousDay,
        loading: true, error: null, day, updatedAt: 0,
      }
      set(queued, false)
      set(snapshot, pending)
      try {
        // 近七天已经包含完整的本周明细和全历史日历，无需生成全部历史排行。
        const report = await read('7d')
        if (get(snapshot) !== pending) return
        const data = buildWelcomeUsage(report)
        set(snapshot, { data, previousDay: undefined, day: data.today.date, updatedAt: now(), error: null, loading: false })
      } catch {
        if (get(snapshot) !== pending) return
        set(snapshot, { ...pending, previousDay: undefined, loading: false, error: '暂时无法读取本机用量' })
      }
      if (get(queued)) await load(get, set, 'complete')
    },
  )
}

const usageAtom = createWelcomeUsageAtom(range => window.electronAPI.getTokenUsageReport(range))

usageAtom.onMount = load => {
  let midnight: number
  let completion: number | undefined
  let active = true
  let reason: RefreshReason = 'mount'
  const sync = (): void => {
    if (!active) return
    window.clearTimeout(midnight)
    window.clearTimeout(completion)
    if (document.hidden) return
    void load(reason)
    reason = 'focus'
    const next = new Date()
    next.setHours(24, 0, 0, 0)
    midnight = window.setTimeout(sync, Math.max(1, next.getTime() - Date.now()))
  }
  // 后台会话结束时刷新，短时间内结束的多个子会话合并为一次读取。
  const onComplete = (): void => {
    reason = 'complete'
    window.clearTimeout(completion)
    if (!document.hidden) completion = window.setTimeout(sync, 800)
  }
  const offChat = window.electronAPI?.onStreamComplete?.(onComplete)
  const offAgent = window.electronAPI?.onAgentStreamComplete?.(onComplete)
  window.addEventListener('focus', sync)
  document.addEventListener('visibilitychange', sync)
  // 无订阅期间会错过完结事件，每次重新进入都校准。跳过 StrictMode 立即撤销的首次挂载。
  queueMicrotask(sync)
  return () => {
    active = false
    window.clearTimeout(midnight)
    window.clearTimeout(completion)
    offChat?.()
    offAgent?.()
    window.removeEventListener('focus', sync)
    document.removeEventListener('visibilitychange', sync)
  }
}

export function useWelcomeUsage(): WelcomeUsageState & { refresh: () => void } {
  const [{ data, previousDay, loading, error }, load] = useAtom(usageAtom)
  const refresh = useCallback(() => { void load('refresh') }, [load])
  return { data, previousDay, loading, error, refresh }
}
