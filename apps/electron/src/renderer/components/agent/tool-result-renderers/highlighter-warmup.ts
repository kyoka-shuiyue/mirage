/**
 * 代码高亮器预热。
 *
 * 第一次点开 Read / Edit / Write 的结果时，Shiki 要加载语法与主题并编译正则，
 * 这些都在主线程同步完成，实测会让第一次点击卡 ~0.15 秒（之后同样的点击只要 ~10ms）。
 * 这里在应用空闲时提前做一遍：先加载主题和常用语言，再对每种语言分词一小段示例，
 * 每一步都放在各自的空闲回调里，避免占住一整段空闲时间。
 *
 * 只在渲染进程里运行；失败静默忽略（预热只是优化，真正渲染时会按需加载）。
 */

import type { BundledLanguage, SupportedLanguages } from '@pierre/diffs'

export const WARMUP_THEMES = ['one-dark-pro', 'one-light'] as const

interface WarmupSample {
  lang: SupportedLanguages
  code: string
}

/** 工具结果里最常见的语言；示例很短，只用来触发语法编译 */
export const WARMUP_SAMPLES: readonly WarmupSample[] = [
  { lang: 'typescript', code: 'export function pick(a: number, b?: string): void {\n  const x = a > 1 ? `v${a}` : b\n  console.log(x)\n}' },
  { lang: 'tsx', code: 'export function View({ id }: { id: string }) {\n  return <div className="row">{id}</div>\n}' },
  { lang: 'json', code: '{ "name": "mirage", "scripts": { "build": "bun run build" }, "n": 1 }' },
  { lang: 'bash', code: 'bun run build && echo "done" | tee out.log' },
  { lang: 'markdown', code: '# 标题\n\n- 列表项 `code`\n\n```ts\nconst a = 1\n```' },
  { lang: 'css', code: '.row { display: flex; color: hsl(var(--foreground)); }' },
  { lang: 'python', code: 'def main(argv: list[str]) -> int:\n    return len(argv)' },
]

type Step = () => Promise<void>

/**
 * 依次执行步骤，每一步之前先等一次「空闲」。只会启动一次。
 * waitIdle 与 runStep 都由调用方注入，便于在没有 DOM 的环境里测试。
 */
export function createWarmupRunner(
  steps: readonly Step[],
  waitIdle: () => Promise<void>,
): { start: () => Promise<void>; hasStarted: () => boolean } {
  let started: Promise<void> | null = null
  return {
    start: () => {
      if (started) return started
      started = (async () => {
        for (const step of steps) {
          await waitIdle()
          try {
            await step()
          } catch {
            // 预热失败不影响功能：真正渲染时会重新按需加载
          }
        }
      })()
      return started
    },
    hasStarted: () => started !== null,
  }
}

function waitForIdle(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => resolve(), { timeout: 4000 })
    } else {
      window.setTimeout(resolve, 200)
    }
  })
}

/** 第一步加载主题和全部语言；之后每种语言单独分词一次，把语法正则编译掉 */
function buildSteps(): Step[] {
  const loadAll: Step = async () => {
    const { getSharedHighlighter } = await import('@pierre/diffs')
    await getSharedHighlighter({
      themes: [...WARMUP_THEMES],
      langs: WARMUP_SAMPLES.map((sample) => sample.lang),
      preferredHighlighter: 'shiki-wasm',
    })
  }
  const primeSteps = WARMUP_SAMPLES.map((sample): Step => async () => {
    const { getSharedHighlighter } = await import('@pierre/diffs')
    const highlighter = await getSharedHighlighter({
      themes: [...WARMUP_THEMES],
      langs: [sample.lang],
      preferredHighlighter: 'shiki-wasm',
    })
    highlighter.codeToTokens(sample.code, { lang: sample.lang as BundledLanguage, theme: WARMUP_THEMES[0] })
  })
  return [loadAll, ...primeSteps]
}

let runner: ReturnType<typeof createWarmupRunner> | null = null

/** 在应用空闲时预热高亮器（重复调用无副作用） */
export function scheduleHighlighterWarmup(): void {
  if (typeof window === 'undefined') return
  runner ??= createWarmupRunner(buildSteps(), waitForIdle)
  void runner.start()
}
