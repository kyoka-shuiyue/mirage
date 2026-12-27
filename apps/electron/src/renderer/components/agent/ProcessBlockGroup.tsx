import * as React from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { nextFollowState, nextWheelFollowState } from './follow-scroll'
import { ROW_REVEAL_DURATION_MS, findArrivedKeys, planRowReveals } from './row-reveal'
import { getToolDisplayName, getToolIcon } from './tool-utils'
import { groupCommandRuns, toolFailed, type ToolResults } from './command-runs'
import { buildProcessNotes } from './process-notes'
import { reviewNotice, reviewStepLabel, TabReviewSummary, usableReviewReport } from './TabReviewSummary'
import type {
  SDKContentBlock,
  TabContinuationReason,
  TabReviewEntry,
  TabReviewReport,
  SDKToolUseBlock,
  SDKTextBlock,
  SDKThinkingBlock,
} from '@proma/shared'

interface ProcessBlockGroupProps {
  blocks: SDKContentBlock[]
  toolResults: ToolResults
  isStreaming?: boolean
  stoppedByUser?: boolean
  preparingTools?: ReadonlySet<SDKContentBlock>
  continuations?: readonly TabContinuationReason[]
  reviewEntry?: TabReviewEntry
  reviewReport?: TabReviewReport
  /** 惰性生成过程项；流式与历史态均渲染完整内容。 */
  renderChildren: () => React.ReactNode
  // 该过程组是否为整条消息的末尾项：是则流式中保留最后一段为正常显示，
  // 否则（最终答案已作为后续兄弟块外置）整组统一弱化。
  isMessageTail?: boolean
}

interface CommandRunProps {
  count: number
  running: boolean
  failures: number
  unresolved: number
  children: React.ReactNode
}

function CommandRun({ count, running, failures, unresolved, children }: CommandRunProps): React.ReactElement {
  const [open, setOpen] = React.useState(false)
  return (
    <div data-command-group="" data-command-running={running}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)} className="flex items-center gap-2 py-1 text-[13px] text-muted-foreground hover:text-foreground">
        <ChevronRight className={cn('size-3 transition-transform', open && 'rotate-90')} />
        {count} 个命令
        {unresolved > 0 && <span>{unresolved} 个{running ? '待返回' : '未确认'}</span>}
        {failures > 0 && <span className="text-destructive">{failures} 个失败</span>}
      </button>
      <div hidden={!open} className="space-y-2 border-l border-border/50 pl-3">{children}</div>
    </div>
  )
}

const MAX_PROCESS_GROUP_ICONS = 4
const PROCESS_GROUP_VIEWPORT_HEIGHT = 320
const PROCESS_GROUP_LIVE_CHILD_WINDOW = 4
const PROCESS_GROUP_COLLAPSE_DURATION_MS = 500
const PROGRESS_SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])

interface IndexedContentBlock {
  block: SDKContentBlock
  index: number
}

export type AssistantTurnRenderItem =
  | { type: 'block'; item: IndexedContentBlock }
  | {
      type: 'process-group'
      items: IndexedContentBlock[]
    }

interface BuildAssistantTurnRenderItemsOptions {
  isStreaming?: boolean
}

function getTrailingTextStartIndex(blocks: IndexedContentBlock[]): number | null {
  const lastBlock = blocks[blocks.length - 1]
  if (lastBlock?.block.type !== 'text') return null

  let finalStartIndex = blocks.length - 1
  while (finalStartIndex > 0 && blocks[finalStartIndex - 1]?.block.type === 'text') {
    finalStartIndex -= 1
  }
  return finalStartIndex
}

export function buildAssistantTurnRenderItems(
  blocks: SDKContentBlock[],
  options: BuildAssistantTurnRenderItemsOptions = {},
): AssistantTurnRenderItem[] {
  // 只保留实际可见的文字和工具行。思考、推理和流式空占位不打断命令，也不挤走末尾回答。
  const visibleBlocks = blocks.map((block, index) => ({ block, index }))
    .filter(({ block }) => block.type === 'tool_use'
      || (block.type === 'text' && typeof block.text === 'string' && block.text.trim()))
  if (visibleBlocks.length === 0) return []

  // 执行期间公开说明留在过程内，完成后再把末尾回答移到过程外。
  const hasProcessBlock = visibleBlocks.some(({ block }) => block.type === 'tool_use')
  const trailingTextStartIndex = getTrailingTextStartIndex(visibleBlocks)
  if (options.isStreaming && hasProcessBlock) {
    return buildProcessGroupItems(visibleBlocks)
  }

  if (trailingTextStartIndex === null) {
    return buildProcessGroupItems(visibleBlocks)
  }

  const items: AssistantTurnRenderItem[] = []
  if (trailingTextStartIndex > 0) {
    items.push(...buildProcessGroupItems(
      visibleBlocks.slice(0, trailingTextStartIndex),
    ))
  }

  for (let index = trailingTextStartIndex; index < visibleBlocks.length; index++) {
    const item = visibleBlocks[index]
    if (!item) continue
    items.push({ type: 'block', item })
  }

  return items
}

function buildProcessGroupItems(blocks: IndexedContentBlock[]): AssistantTurnRenderItem[] {
  return [{
    type: 'process-group',
    items: blocks,
  }]
}

/**
 * Reuse the previous array when streaming only changes a sibling block, such as
 * an already-externalized final text block. Delta updates replace changed block
 * objects immutably, so reference identity is enough to detect process changes.
 */
export function stabilizeProcessBlockReferences(
  previous: SDKContentBlock[],
  next: SDKContentBlock[],
): SDKContentBlock[] {
  if (previous.length !== next.length) return next
  for (let index = 0; index < next.length; index++) {
    if (previous[index] !== next[index]) return next
  }
  return previous
}

const continuationLabels: Record<TabContinuationReason, string> = {
  json: '核对 JSON 格式', file: '核对交付文件', code: '检查代码改动', conflict: '核对合并标记', testing: '复验测试结果',
  page: '核对页面与交互', image: '查看图片', integration: '检查模块衔接',
  inspect: '补充核验', refine: '打磨细节', explore: '尝试另一版', compare: '对照择优',
}

const entryLabels: Record<TabReviewEntry, string> = {
  original: '已从交付入口复核原稿',
  candidate: '已从交付入口复核改稿',
  recalculated: '已从交付入口复算修正后的净额',
  unverified: '交付入口尚未核实',
}

/** 长任务常分批回读多份文件。只合并相邻的同类复核，实际接续次数与先后顺序不变。 */
function groupContinuations(checks: readonly string[]): string[] {
  const steps: string[] = []
  for (let i = 0; i < checks.length;) {
    const start = i
    const label = checks[i++]!
    while (checks[i] === label) i++
    steps.push(i - start > 1 ? label + ' × ' + (i - start) : label)
  }
  return steps
}

function buildProcessGroupSummary(blocks: SDKContentBlock[]): string {
  let toolCount = 0
  let messageCount = 0

  for (const block of blocks) {
    if (block.type === 'tool_use') {
      toolCount += 1
    } else if (block.type === 'text') {
      messageCount += 1
    }
  }

  const parts: string[] = []
  if (toolCount > 0) parts.push(`${toolCount} 次工具调用`)
  if (messageCount > 0) parts.push(`${messageCount} 条消息`)
  const summary = parts.join('，') || '过程'
  return `执行过程：${summary}`
}

export function buildProcessGroupToolNames(blocks: SDKContentBlock[]): string[] {
  const toolNames: string[] = []
  const seen = new Set<string>()

  for (const block of blocks) {
    if (block.type !== 'tool_use') continue
    const toolBlock = block as SDKToolUseBlock
    if (seen.has(toolBlock.name)) continue
    seen.add(toolBlock.name)
    toolNames.push(toolBlock.name)
  }

  return toolNames
}

type ProcessGroupDisplayMode = 'collapsed' | 'expanded'

function getProcessChildKey(child: React.ReactNode, index: number): string {
  if (React.isValidElement(child) && child.key != null) return String(child.key)
  return `process-child-${index}`
}

/** 新到达行的入场状态：哪些行已经出现过、各自的入场延迟、前面各批占用到的时间点 */
interface RowRevealState {
  /** 已出现过的行；null 表示内容区还没挂载（首次挂载的行都是已有内容，不播放入场） */
  known: Set<string> | null
  delays: Map<string, number>
  nextFreeAt: number
}

interface StableProcessChildCacheEntry {
  child: React.ReactNode
  snapshot: string
}

export function getProcessChildSnapshot(child: React.ReactNode): string | null {
  if (!React.isValidElement(child) || child.type !== React.Fragment) return null
  const fragmentProps = child.props as { children?: React.ReactNode }
  const content = fragmentProps.children
  if (!React.isValidElement(content)) return null
  const contentProps = content.props as { block?: SDKContentBlock; isLastBlock?: boolean }
  const block = contentProps.block
  if (!block || (block.type !== 'text' && block.type !== 'thinking')) return null
  const text = block.type === 'text'
    ? (block as SDKTextBlock).text
    : (block as SDKThinkingBlock).thinking
  // 是否仍是最后一个块也要进快照：思考块一旦有了后续块就结束了，
  // 若一次涌入很多新行把它挤出「实时窗口」，不能继续沿用冻结时「正在思考」的旧子树
  return `${block.type}:${contentProps.isLastBlock === false ? 'done' : 'tail'}:${text}`
}

const StableProcessChild = React.memo(
  function StableProcessChild({ child }: { child: React.ReactNode }): React.ReactElement {
    return <>{child}</>
  },
  (previous, next) => previous.child === next.child,
)

export function ProcessBlockGroup({
  blocks, toolResults, isStreaming, stoppedByUser, preparingTools, continuations, reviewEntry, reviewReport,
  renderChildren, isMessageTail = false,
}: ProcessBlockGroupProps): React.ReactElement {
  const initialDisplayMode: ProcessGroupDisplayMode = !isStreaming
    ? 'collapsed'
    : 'expanded'
  const [displayMode, setDisplayMode] = React.useState<ProcessGroupDisplayMode>(initialDisplayMode)
  const [shouldRenderContent, setShouldRenderContent] = React.useState(initialDisplayMode !== 'collapsed')
  const [keepProgressViewport, setKeepProgressViewport] = React.useState(!!isStreaming)
  const userToggledRef = React.useRef(false)
  const followLatestRef = React.useRef(true)
  // 上一次 scroll 事件的 scrollTop，用来区分用户向上滚还是程序向下追随
  const lastScrollTopRef = React.useRef(0)
  const smoothScrollTargetRef = React.useRef<number | null>(null)
  const scrollFrameRef = React.useRef<number | null>(null)
  const wasStreamingRef = React.useRef(!!isStreaming)
  const contentRef = React.useRef<HTMLDivElement>(null)
  const contentInnerRef = React.useRef<HTMLDivElement>(null)
  const stableChildrenRef = React.useRef(new Map<string, StableProcessChildCacheEntry>())
  const stableProcessBlocksRef = React.useRef(blocks)
  stableProcessBlocksRef.current = stabilizeProcessBlockReferences(stableProcessBlocksRef.current, blocks)
  const stableProcessBlocks = stableProcessBlocksRef.current
  const collapseFrameRef = React.useRef<number | null>(null)
  const rowRevealRef = React.useRef<RowRevealState>({ known: null, delays: new Map(), nextFreeAt: 0 })
  const [measuredHeight, setMeasuredHeight] = React.useState<number | undefined>(undefined)

  const isContentExpanded = displayMode === 'expanded'
  const shouldShowContent = isContentExpanded || shouldRenderContent
  const visibleChildren = shouldShowContent ? renderChildren() : null

  React.useEffect(() => {
    if (isStreaming) {
      setKeepProgressViewport(true)
      if (!wasStreamingRef.current) {
        userToggledRef.current = false
        followLatestRef.current = true
        smoothScrollTargetRef.current = null
        if (scrollFrameRef.current !== null) {
          cancelAnimationFrame(scrollFrameRef.current)
          scrollFrameRef.current = null
        }
      }
      if (!userToggledRef.current) setDisplayMode('expanded')
      wasStreamingRef.current = true
      return
    }

    wasStreamingRef.current = false
    setKeepProgressViewport(false)
    setDisplayMode('collapsed')
  }, [isStreaming])

  const scrollToLatest = React.useCallback(() => {
    if (!followLatestRef.current) return
    const viewport = contentRef.current
    if (!viewport) return

    smoothScrollTargetRef.current = Math.max(0, viewport.scrollHeight - viewport.clientHeight)
    if (scrollFrameRef.current !== null) return

    const advanceScroll = (): void => {
      const target = smoothScrollTargetRef.current
      const activeViewport = contentRef.current
      if (!followLatestRef.current || target == null || !activeViewport) {
        scrollFrameRef.current = null
        return
      }

      const distance = target - activeViewport.scrollTop
      if (Math.abs(distance) <= 1) {
        activeViewport.scrollTop = target
        smoothScrollTargetRef.current = null
        scrollFrameRef.current = null
        return
      }

      // 内容突增时快速追近，正常增量则保持低成本的连续插值。
      const nextTop = distance > 72
        ? target - 48
        : activeViewport.scrollTop + distance * 0.32
      activeViewport.scrollTop = nextTop
      scrollFrameRef.current = requestAnimationFrame(advanceScroll)
    }

    scrollFrameRef.current = requestAnimationFrame(advanceScroll)
  }, [])

  // 内容区卸载（折叠）后再次挂载时，里面的行都是已有内容：重置「已出现」记录，避免展开时整批播放入场
  React.useEffect(() => {
    if (!shouldRenderContent) rowRevealRef.current = { known: null, delays: new Map(), nextFreeAt: 0 }
  }, [shouldRenderContent])

  // 视口节点每次重新挂载都从 scrollTop=0 开始，旧的「上一次位置」要同步，否则首个 scroll 事件会被误判成上滚
  React.useLayoutEffect(() => {
    lastScrollTopRef.current = contentRef.current?.scrollTop ?? 0
  }, [shouldRenderContent])

  React.useLayoutEffect(() => {
    if (!isStreaming || !keepProgressViewport) return
    const content = contentInnerRef.current
    if (!content) return

    const frame = requestAnimationFrame(scrollToLatest)
    const observer = new ResizeObserver(scrollToLatest)
    observer.observe(content)
    return () => {
      cancelAnimationFrame(frame)
      if (scrollFrameRef.current !== null) {
        cancelAnimationFrame(scrollFrameRef.current)
        scrollFrameRef.current = null
      }
      observer.disconnect()
    }
  }, [isStreaming, keepProgressViewport, shouldRenderContent, scrollToLatest])

  React.useLayoutEffect(() => {
    if (isStreaming && keepProgressViewport) scrollToLatest()
  }, [stableProcessBlocks, isStreaming, keepProgressViewport, scrollToLatest])

  // 停止跟随，并取消正在进行的追赶动画（否则它会把用户刚滚出的位置拉回去）
  const stopFollowing = React.useCallback((): void => {
    smoothScrollTargetRef.current = null
    followLatestRef.current = false
    if (scrollFrameRef.current !== null) {
      cancelAnimationFrame(scrollFrameRef.current)
      scrollFrameRef.current = null
    }
  }, [])

  const applyFollowState = React.useCallback((following: boolean): void => {
    if (following === followLatestRef.current) return
    if (following) {
      followLatestRef.current = true
      scrollToLatest()
    } else {
      stopFollowing()
    }
  }, [scrollToLatest, stopFollowing])

  // 跟随只在用户「向下回到底部」时恢复；向上移动的 scroll 事件一律不恢复（见 follow-scroll.ts）
  const handleProgressScroll = React.useCallback((event: React.UIEvent<HTMLDivElement>): void => {
    const viewport = event.currentTarget
    const prevTop = lastScrollTopRef.current
    lastScrollTopRef.current = viewport.scrollTop
    applyFollowState(nextFollowState({
      following: followLatestRef.current,
      prevTop,
      top: viewport.scrollTop,
      scrollHeight: viewport.scrollHeight,
      clientHeight: viewport.clientHeight,
    }))
  }, [applyFollowState])

  // wheel 发生在浏览器真正滚动之前：向上滚立即停止跟随，向下滚不会，已在底部时直接恢复
  const handleProgressWheel = React.useCallback((event: React.WheelEvent<HTMLDivElement>): void => {
    const viewport = event.currentTarget
    applyFollowState(nextWheelFollowState({
      following: followLatestRef.current,
      deltaY: event.deltaY,
      top: viewport.scrollTop,
      scrollHeight: viewport.scrollHeight,
      clientHeight: viewport.clientHeight,
    }))
  }, [applyFollowState])

  // 在视口里按下指针（选文字、展开某一行）意味着用户要停在当前位置，不再被追到底部；
  // 例外：带 data-keep-process-follow 的控件（思考块标题）只是切换显示，不影响跟随
  const handleProgressPointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.target instanceof Element && event.target.closest('[data-keep-process-follow]')) return
    stopFollowing()
  }, [stopFollowing])

  const handleProgressKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (PROGRESS_SCROLL_KEYS.has(event.key)) stopFollowing()
  }, [stopFollowing])

  // 折叠前测量实际高度，用于丝滑的 height 过渡（子元素不 reflow，只裁剪边界）
  React.useEffect(() => {
    if (isContentExpanded) {
      if (collapseFrameRef.current !== null) {
        cancelAnimationFrame(collapseFrameRef.current)
        collapseFrameRef.current = null
      }
      setShouldRenderContent(true)
      setMeasuredHeight(undefined)
      return
    }

    // 折叠时：先测量当前高度，触发 height 过渡动画，动画结束后卸载 DOM
    const el = contentRef.current
    if (el) {
      const h = el.clientHeight
      setMeasuredHeight(h)
      collapseFrameRef.current = requestAnimationFrame(() => {
        collapseFrameRef.current = null
        setMeasuredHeight(0)
      })
    }

    const timer = window.setTimeout(() => setShouldRenderContent(false), PROCESS_GROUP_COLLAPSE_DURATION_MS)
    return () => {
      window.clearTimeout(timer)
      if (collapseFrameRef.current !== null) {
        cancelAnimationFrame(collapseFrameRef.current)
        collapseFrameRef.current = null
      }
    }
  }, [isContentExpanded])

  const summary = React.useMemo(
    () => buildProcessGroupSummary(blocks),
    [blocks],
  )
  const report = usableReviewReport(reviewReport)
  const notice = reviewNotice(report)
  const checks = continuations?.filter(key => typeof key === 'string' && Object.hasOwn(continuationLabels, key))
    .map(key => reviewStepLabel(key, continuationLabels[key], report)) ?? []
  const checkSteps = groupContinuations(checks)
  const entry = continuations?.includes('compare') && typeof reviewEntry === 'string' && Object.hasOwn(entryLabels, reviewEntry)
    ? entryLabels[reviewEntry] : undefined
  const toolNames = React.useMemo(() => buildProcessGroupToolNames(blocks), [blocks])
  const visibleToolNames = toolNames.slice(0, MAX_PROCESS_GROUP_ICONS)
  const hiddenToolCount = Math.max(0, toolNames.length - visibleToolNames.length)

  // 只让最近几项参与高频更新；旧项保留在 DOM 中供用户滚动查看，但冻结其 React 子树。
  const renderContentChildren = (): React.ReactNode => {
    const childArray = React.Children.toArray(visibleChildren)
    const liveStart = Math.max(0, childArray.length - PROCESS_GROUP_LIVE_CHILD_WINDOW)
    const activeKeys = new Set<string>()

    const childKeys = childArray.map((child, i) => getProcessChildKey(child, i))
    const reveal = rowRevealRef.current
    if (reveal.known === null) {
      reveal.known = new Set(childKeys)
    } else {
      // 流式中新到达的行：同一帧到来的依次出现（见 row-reveal.ts）；非流式一律不播放
      const arrived = findArrivedKeys({ known: reveal.known, keys: childKeys })
      if (arrived.length > 0) {
        for (const key of arrived) reveal.known.add(key)
        if (isStreaming) {
          const plan = planRowReveals({ now: performance.now(), nextFreeAt: reveal.nextFreeAt, count: arrived.length })
          reveal.nextFreeAt = plan.nextFreeAt
          arrived.forEach((key, order) => reveal.delays.set(key, plan.delays[order] ?? 0))
        }
      }
    }

    const rendered = childArray.map((child, i) => {
      const key = childKeys[i]!
      activeKeys.add(key)
      const cachedEntry = stableChildrenRef.current.get(key)
      const snapshot = getProcessChildSnapshot(child)
      const shouldFreeze = !!isStreaming && i < liveStart && snapshot !== null
      const stableChild = shouldFreeze && cachedEntry?.snapshot === snapshot
        ? cachedEntry.child
        : child
      if (!shouldFreeze || !cachedEntry || cachedEntry.snapshot !== snapshot) {
        stableChildrenRef.current.set(key, { child, snapshot: snapshot ?? '' })
      }

      const isLast = i === childArray.length - 1
      const dimmed = isStreaming && !(isMessageTail && isLast)
      const revealDelay = reveal.delays.get(key)
      return (
        <div
          key={key}
          // 入场只用 opacity + 6px 位移（fill-mode-backwards：延迟期间保持起始状态，结束后回到自身样式，
          // 因此不会冲掉 dimmed 的 opacity-80，也不会留下 transform）；减少动态效果时没有动画
          className={cn(
            dimmed && 'opacity-80',
            revealDelay !== undefined && 'animate-in fade-in slide-in-from-bottom-1.5 ease-out fill-mode-backwards motion-reduce:animate-none',
          )}
          style={revealDelay !== undefined
            ? { animationDelay: `${revealDelay}ms`, animationDuration: `${ROW_REVEAL_DURATION_MS}ms` }
            : undefined}
          data-process-row=""
        >
          <StableProcessChild child={stableChild} />
        </div>
      )
    })

    for (const key of stableChildrenRef.current.keys()) {
      if (!activeKeys.has(key)) stableChildrenRef.current.delete(key)
    }
    for (const key of reveal.delays.keys()) {
      if (!activeKeys.has(key)) reveal.delays.delete(key)
    }
    const notes = buildProcessNotes(blocks, toolResults, { isStreaming, stoppedByUser, preparingTools })
    return groupCommandRuns(blocks).map((run) => {
      const first = run[0]!
      const note = notes.get(first)
      let row = rendered[first]
      if (run.length > 1) {
        let unresolved = 0
        let failures = 0
        for (const index of run) {
          const block = blocks[index]
          const failed = block?.type === 'tool_use' && typeof block.id === 'string' ? toolFailed(toolResults, block) : undefined
          if (failed === undefined) unresolved += 1
          else if (failed) failures += 1
        }
        row = (
          <CommandRun count={run.length} running={!!isStreaming && !stoppedByUser && unresolved > 0} failures={failures} unresolved={unresolved}>
            {run.map(index => rendered[index])}
          </CommandRun>
        )
      }
      return (
        <React.Fragment key={childKeys[first]}>
          {note && (
            <p data-process-note="" data-agent-history-selection-excluded="true" className="text-sm leading-6 text-foreground/90">
              {note}
            </p>
          )}
          {row}
        </React.Fragment>
      )
    })
  }

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        aria-expanded={isContentExpanded}
        className={cn(
          'flex max-w-full items-center gap-2 py-0.5 text-left transition-opacity group',
          'hover:opacity-70',
        )}
        onClick={() => {
          userToggledRef.current = true
          if (!isStreaming) setKeepProgressViewport(false)
          setDisplayMode((previous) => previous === 'collapsed' ? 'expanded' : 'collapsed')
        }}
      >
        <ChevronRight
          className={cn(
            'size-3 shrink-0 text-muted-foreground/40 transition-transform duration-150',
            isContentExpanded && 'rotate-90',
          )}
        />
        <span className="min-w-0 truncate text-[14px] text-muted-foreground">{summary}</span>
        {checks.length > 0 && (
          <span
            data-tab-continuations={checks.length}
            title={[checkSteps.join('、'), entry, notice].filter(Boolean).join(' · ')}
            className="min-w-0 truncate rounded-md bg-foreground/[.045] px-1.5 py-0.5 text-xs text-muted-foreground"
          >
            {isContentExpanded && checks.length === 1 ? '自动接续 · ' + checks[0] : '自动接续 ' + checks.length + ' 次'}
            {!isContentExpanded && notice && ' · ' + notice}
          </span>
        )}
        {visibleToolNames.length > 0 && (
          <span className="flex shrink-0 items-center gap-1 text-muted-foreground/60">
            {visibleToolNames.map((toolName) => {
              const ToolIcon = getToolIcon(toolName)
              return (
                <ToolIcon
                  key={toolName}
                  className="size-3.5"
                  aria-label={getToolDisplayName(toolName)}
                />
              )
            })}
            {hiddenToolCount > 0 && (
              <span className="text-[11px] tabular-nums text-muted-foreground/60">
                +{hiddenToolCount}
              </span>
            )}
          </span>
        )}
      </button>

      {shouldRenderContent && (
        <div
          ref={contentRef}
          data-agent-history-selection-excluded={isContentExpanded ? undefined : 'true'}
          className={cn(
            'overflow-hidden focus:outline-none',
            keepProgressViewport && 'overflow-y-auto overscroll-contain scrollbar-none',
          )}
          tabIndex={keepProgressViewport ? 0 : undefined}
          onScroll={keepProgressViewport ? handleProgressScroll : undefined}
          onPointerDown={keepProgressViewport ? handleProgressPointerDown : undefined}
          onWheel={keepProgressViewport ? handleProgressWheel : undefined}
          onTouchStart={keepProgressViewport ? stopFollowing : undefined}
          onKeyDown={keepProgressViewport ? handleProgressKeyDown : undefined}
          style={{
            maxHeight: keepProgressViewport ? `${PROCESS_GROUP_VIEWPORT_HEIGHT}px` : undefined,
            height: measuredHeight !== undefined ? `${measuredHeight}px` : 'auto',
            opacity: isContentExpanded ? 1 : 0,
            transition: measuredHeight !== undefined
              ? `height ${PROCESS_GROUP_COLLAPSE_DURATION_MS}ms ease-in-out, opacity ${PROCESS_GROUP_COLLAPSE_DURATION_MS}ms ease-in-out`
              : `opacity ${PROCESS_GROUP_COLLAPSE_DURATION_MS}ms ease-in-out`,
          }}
        >
          <div ref={contentInnerRef} className="space-y-2">
            {report && checks.length > 0 ? (
              <TabReviewSummary report={report} entry={reviewEntry} entryText={entry} steps={checks.length > 1 ? checkSteps : []} />
            ) : (
              <>
                {checks.length > 1 && (
                  <p className="text-sm text-muted-foreground" data-agent-history-selection-excluded="true">
                    复核顺序 · {checkSteps.join(' → ')}
                  </p>
                )}
                {entry && (
                  <p data-tab-entry={reviewEntry} className="text-sm text-muted-foreground" data-agent-history-selection-excluded="true">
                    {entry}
                  </p>
                )}
              </>
            )}
            {renderContentChildren()}
          </div>
        </div>
      )}
    </div>
  )
}
