/**
 * useSmoothStream - 流式文本平滑渲染 Hook
 *
 * 将后端推送的流式文本（可能每秒几十次更新，也可能每隔几秒一整段）转化为
 * 持续流动的逐字渲染效果，类似打字机。
 *
 * 核心机制：
 * 1. 新增 delta 通过 Intl.Segmenter 拆分为字符粒度后入队
 * 2. requestAnimationFrame 驱动渲染循环
 * 3. 每帧展示多少字符由 smooth-stream-pacing.ts 决定：估计内容到达的节奏，
 *    把一次突发的字符匀速摊开到下一次突发到达之前，而不是一两帧内全部蹦出再空等
 * 4. 流结束后在很短时间内逐步排空队列（不一次性 dump，避免跳动）
 *
 * 参考 Cherry Studio 的 useSmoothStream 实现。
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  classifyContentChange,
  createPacingState,
  planFrame,
  registerAppend,
  type PacingState,
} from './smooth-stream-pacing.ts'

interface UseSmoothStreamOptions {
  /** 原始流式内容（每次 chunk 累积后的完整文本） */
  content: string
  /** 是否正在流式输出中 */
  isStreaming: boolean
  /** 每帧最小间隔（ms），默认 10 */
  minDelay?: number
}

interface UseSmoothStreamReturn {
  /** 平滑后的显示内容 */
  displayedContent: string
}

/** 多语言字符分割器（正确处理中文、日文等多字节字符） */
const segmenter = new Intl.Segmenter(
  ['en-US', 'zh-CN', 'zh-TW', 'ja-JP', 'ko-KR', 'de-DE', 'fr-FR', 'es-ES', 'pt-PT', 'ru-RU'],
)

/** 用 Intl.Segmenter 将文本拆分为字符数组 */
function segmentText(text: string): string[] {
  return Array.from(segmenter.segment(text)).map((s) => s.segment)
}

/**
 * 流式文本平滑渲染 Hook
 *
 * @example
 * ```tsx
 * const streamingContent = useAtomValue(streamingContentAtom)
 * const isStreaming = useAtomValue(streamingAtom)
 *
 * const { displayedContent } = useSmoothStream({
 *   content: streamingContent,
 *   isStreaming,
 * })
 *
 * return <MessageResponse>{displayedContent}</MessageResponse>
 * ```
 */
export function useSmoothStream({
  content,
  isStreaming,
  minDelay = 10,
}: UseSmoothStreamOptions): UseSmoothStreamReturn {
  // 历史消息首屏直接显示全文。第一批增量随组件一起挂载时，也走流式路径。
  const [displayedContent, setDisplayedContent] = useState(isStreaming ? '' : content)

  // 字符队列（待渲染的字符）
  const chunkQueueRef = useRef<string[]>([])
  // rAF ID
  const rafRef = useRef<number | null>(null)
  // 已渲染到 UI 的文本
  const displayedRef = useRef(displayedContent)
  // 上一次收到的完整内容（用于计算 delta）
  const prevContentRef = useRef(displayedContent)
  // 上次渲染时间
  const lastRenderTimeRef = useRef<number | null>(null)
  // 节奏估计（到达周期、截止时间等）
  const pacingRef = useRef<PacingState>(createPacingState())
  // 流结束的时间；流进行中为 null
  const streamEndedAtRef = useRef<number | null>(isStreaming ? null : performance.now())
  const isStreamingRef = useRef(isStreaming)
  isStreamingRef.current = isStreaming

  // 渲染循环：通过 ref 取最新的 minDelay，回调本身保持稳定
  const minDelayRef = useRef(minDelay)
  minDelayRef.current = minDelay

  const renderLoop = useCallback((): void => {
    rafRef.current = null
    const queue = chunkQueueRef.current
    const now = performance.now()

    if (queue.length > 0) {
      // 最小间隔控制：高刷新率屏幕上不必每个 vsync 都更新
      const lastRender = lastRenderTimeRef.current
      if (lastRender !== null && now - lastRender < minDelayRef.current) {
        rafRef.current = requestAnimationFrame(renderLoop)
        return
      }

      const plan = planFrame({
        state: pacingRef.current,
        now,
        lastFrameAt: lastRender,
        queueLength: queue.length,
        streamEndedAt: streamEndedAtRef.current,
      })
      pacingRef.current = plan.state
      lastRenderTimeRef.current = now

      const chars = queue.splice(0, plan.count)
      displayedRef.current += chars.join('')
      setDisplayedContent(displayedRef.current)
    }

    if (queue.length > 0) {
      rafRef.current = requestAnimationFrame(renderLoop)
      return
    }

    // 队列已空：同步最终内容并休眠，下一段 delta 入队时再唤醒
    lastRenderTimeRef.current = null
    if (displayedRef.current !== prevContentRef.current) {
      displayedRef.current = prevContentRef.current
      setDisplayedContent(displayedRef.current)
    }
  }, [])

  // 空闲后收到增量，在本次绘制前显示开头；仍有积压时由已有的逐帧循环接手。
  useLayoutEffect(() => {
    if (isStreamingRef.current) streamEndedAtRef.current = null
    const change = classifyContentChange(prevContentRef.current, content)
    prevContentRef.current = content
    if (change.kind === 'append') {
      const now = performance.now()
      const chars = segmentText(change.delta)
      pacingRef.current = registerAppend(pacingRef.current, now, chars.length)
      if (!isStreamingRef.current) streamEndedAtRef.current = now
      for (const char of chars) chunkQueueRef.current.push(char)
    } else if (change.kind === 'reset') {
      chunkQueueRef.current = []
      pacingRef.current = createPacingState()
      lastRenderTimeRef.current = null
      displayedRef.current = content
      setDisplayedContent(content)
    }
    if (rafRef.current === null && chunkQueueRef.current.length > 0) renderLoop()
  }, [content, renderLoop])

  // 流状态切换：结束时记录时间，让剩余字符在很短时间内逐步排空；开始时清除
  useEffect(() => {
    if (isStreaming) {
      streamEndedAtRef.current = null
      return
    }
    if (streamEndedAtRef.current === null) streamEndedAtRef.current = performance.now()

    if (rafRef.current !== null) return // 渲染循环仍在运行，让它自然排空队列

    // 渲染循环已停止：队列里若还有残留（理论上不会）直接同步，保证最终内容一致
    if (chunkQueueRef.current.length > 0) {
      displayedRef.current += chunkQueueRef.current.join('')
      chunkQueueRef.current = []
    }
    if (displayedRef.current !== content) displayedRef.current = content
    setDisplayedContent(displayedRef.current)
  }, [isStreaming, content])

  useEffect(() => () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }, [])

  return { displayedContent }
}
