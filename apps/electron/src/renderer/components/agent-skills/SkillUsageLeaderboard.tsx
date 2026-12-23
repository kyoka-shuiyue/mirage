/**
 * SkillUsageLeaderboard - Skill 调用排行（本地改版）
 *
 * 数据由主进程从已持久化的会话记录里统计，展示前 10 名与累计次数。
 * 只有消息记录带 skill_activations 的调用才会被计入；单条记录没有时间戳，
 * 因此这里只有全部累计，没有"最近 N 天"口径。
 */

import * as React from 'react'
import { BarChart3 } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { SkillUsageEntry } from '@proma/shared'

interface LeaderboardSkillLike {
  slug?: string
  name?: string
}

interface SkillUsageLeaderboardProps {
  /** 用于把 slug 映射成可读名称；找不到的直接显示 slug */
  skills: readonly LeaderboardSkillLike[]
  className?: string
  showEmptyState?: boolean
}

export function SkillUsageLeaderboard({ skills, className, showEmptyState = false }: SkillUsageLeaderboardProps): React.ReactElement | null {
  const [entries, setEntries] = React.useState<SkillUsageEntry[]>([])
  const [total, setTotal] = React.useState(0)
  const [loading, setLoading] = React.useState(true)

  React.useEffect(() => {
    let cancelled = false
    window.electronAPI.getSkillUsageRanking(10)
      .then((result) => {
        if (cancelled) return
        setEntries(result.entries)
        setTotal(result.total)
      })
      .catch((error) => {
        console.error('[Skill 排行] 读取失败:', error)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [])

  // 一次调用都没统计过时不显示，避免空板块占位
  if (loading) return showEmptyState ? <p className="text-xs text-muted-foreground">正在读取技能调用记录…</p> : null
  if (entries.length === 0) return showEmptyState ? <p className="text-xs text-muted-foreground">暂无技能调用记录</p> : null

  const nameBySlug = new Map<string, string>()
  for (const skill of skills) {
    if (skill.slug && skill.name && !nameBySlug.has(skill.slug)) nameBySlug.set(skill.slug, skill.name)
  }
  const maxCount = entries[0]?.count ?? 1

  return (
    <section className={cn('flex flex-col gap-3', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="flex items-center gap-2 text-[13px] font-medium text-muted-foreground">
          <BarChart3 className="size-3.5" />
          调用排行
          <span className="text-[11px] font-normal">前十</span>
        </h3>
        <span className="text-[11px] text-muted-foreground tabular-nums">累计 {total} 次调用</span>
      </div>

      <ul className="flex flex-col gap-1">
        {entries.map((entry) => (
          <li key={entry.slug} className="flex items-center gap-3 px-1 py-1.5">
            <span className="w-5 shrink-0 text-center text-[11px] tabular-nums text-muted-foreground">
              {entry.rank}
            </span>
            <span className="min-w-0 flex-1 truncate text-[13px]" title={entry.slug}>
              {nameBySlug.get(entry.slug) ?? entry.slug}
            </span>
            {/* 相对第一名的长度条，让次数差距一眼能看出来 */}
            <span className="hidden sm:block w-28 shrink-0 h-1.5 rounded-full bg-muted overflow-hidden">
              <span
                className="block h-full rounded-full bg-primary/60"
                style={{ width: `${Math.max(4, (entry.count / maxCount) * 100)}%` }}
              />
            </span>
            <span className="w-12 shrink-0 text-right text-[12px] tabular-nums">{entry.count} 次</span>
            <span className="hidden md:block w-12 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
              {entry.sharePercent}%
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
