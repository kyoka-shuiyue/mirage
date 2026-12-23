import { useEffect, useId, useRef } from 'react'
import { useStickToBottomContext } from 'use-stick-to-bottom'

const REPLY_BLOCK = '.message-item.is-assistant .message-body .prose > *'
const SKIP = 'pre, code, kbd, svg, button, textarea, [aria-hidden="true"], .sr-only, .katex, .code-block-wrapper, .not-prose'

interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** 一个文本节点可能换成多行。保留每行真实的终点，不连成段落矩形。 */
export function replyGlassPath(lines: Iterable<Box>, view: Box): string {
  let path = ''
  for (const line of lines) {
    if (line.width <= 0 || line.height <= 0) continue
    const x = Math.round(line.left - view.left)
    const y = Math.round(line.top - view.top)
    if (x >= view.width || x + line.width <= 0 || y > view.height * 1.5 || y + line.height < -view.height / 2) continue
    const left = Math.max(0, x) - 7
    const right = Math.min(view.width, x + Math.round(line.width)) + 7
    path += `M${left} ${y - 2}H${right}v${Math.round(line.height) + 4}H${left}Z`
  }
  return path
}

function measureReplies(blocks: Set<Element>, view: DOMRect): string {
  const range = document.createRange()
  const lines: DOMRect[] = []
  const margin = view.height / 2

  function visit(element: Element): void {
    if (element.matches(SKIP)) return
    const box = element.getBoundingClientRect()
    if (box.bottom < view.top - margin || box.top > view.bottom + margin) return
    for (const node of element.childNodes) {
      if (node instanceof Element) {
        visit(node)
      } else if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
        range.selectNodeContents(node)
        for (const rect of range.getClientRects()) lines.push(rect)
      }
    }
  }

  for (const block of blocks) visit(block)
  return replyGlassPath(lines, view)
}

/** 只跟踪附近的 Markdown 块。逐字输出只更新已有块，不重新查询或测量整段历史。 */
function watchReplies(content: HTMLElement, scroll: HTMLElement, blocks: Set<Element>, schedule: () => void): () => void {
  const nearby = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && content.contains(target)) blocks.add(target)
      else blocks.delete(target)
    }
    schedule()
  }, { root: scroll, rootMargin: '100% 0px' })

  function track(node: Node, added: boolean): void {
    if (!(node instanceof Element)) return
    // 移除时父级可能已经脱离文档，不能再靠上层的消息类名判断。
    for (const block of [node, ...node.querySelectorAll('.prose > *')]) {
      if (added) {
        if (block.matches(REPLY_BLOCK)) nearby.observe(block)
      } else {
        nearby.unobserve(block)
        blocks.delete(block)
      }
    }
  }

  const changes = new MutationObserver(records => {
    for (const { removedNodes, addedNodes } of records) {
      for (const node of removedNodes) track(node, false)
      for (const node of addedNodes) track(node, true)
    }
    schedule()
  })
  track(content, true)
  changes.observe(content, { childList: true, characterData: true, subtree: true })
  return () => {
    changes.disconnect()
    nearby.disconnect()
  }
}

/** 和滚动区同级，避免底部淡出遮罩隔断对壁纸的采样。每个分屏只绘制一个遮罩。 */
export function ReplyGlass(): React.ReactElement {
  const id = 'reply-glass-' + useId().replaceAll(':', '')
  const paneRef = useRef<HTMLDivElement>(null)
  const pathRef = useRef<SVGPathElement>(null)
  const { scrollRef, contentRef } = useStickToBottomContext()

  useEffect(() => {
    const pane = paneRef.current
    const path = pathRef.current
    const scroll = scrollRef.current
    const content = contentRef.current
    if (!pane || !path || !scroll || !content) return

    let frame = 0
    let anchor = 0
    let limit = 0
    const blocks = new Set<Element>()
    const measure = (): void => {
      frame = 0
      const box = pane.getBoundingClientRect()
      const d = box.width && box.height ? measureReplies(blocks, box) : ''
      anchor = scroll.scrollTop
      limit = box.height / 3
      path.removeAttribute('transform')
      if (path.getAttribute('d') !== d) path.setAttribute('d', d)
      pane.toggleAttribute('data-active', !!d)
    }
    const schedule = (): void => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    // 上下各预量半屏。正常滚动只平移遮罩，换行、流式输出和大幅跳转才重测。
    const move = (): void => {
      const offset = anchor - scroll.scrollTop
      if (!limit) return
      if (Math.abs(offset) >= limit) schedule()
      path.setAttribute('transform', `translate(0 ${offset})`)
    }
    const size = new ResizeObserver(schedule)
    size.observe(pane)
    size.observe(content)
    const stopWatching = watchReplies(content, scroll, blocks, schedule)
    scroll.addEventListener('scroll', move, { passive: true })
    schedule()
    return () => {
      scroll.removeEventListener('scroll', move)
      stopWatching()
      size.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [contentRef, scrollRef])

  return (
    <>
      <svg width="0" height="0" className="pointer-events-none absolute" aria-hidden="true">
        <defs>
          <mask id={id} x="0" y="0" width="1" height="1" maskUnits="objectBoundingBox" style={{ maskType: 'alpha' }}>
            <path ref={pathRef} fill="white" style={{ filter: 'blur(6px)' }} />
          </mask>
        </defs>
      </svg>
      <div ref={paneRef} className="reply-glass" aria-hidden="true" style={{ maskImage: `url("#${id}")` }} />
    </>
  )
}
