import type { WebContents } from 'electron'
import { BROWSER_PAGE_ZOOM_STEPS } from '@proma/shared'
import type { BrowserFindDirection, BrowserFindResult, BrowserPageZoomAction } from '@proma/shared'

type FindListener = (event: Electron.Event, result: Electron.Result) => void

interface FindContents extends Pick<WebContents, 'findInPage' | 'stopFindInPage' | 'isDestroyed'> {
  on(event: 'found-in-page', listener: FindListener): void
  once(event: 'destroyed', listener: () => void): void
  removeListener(event: 'found-in-page', listener: FindListener): void
  removeListener(event: 'destroyed', listener: () => void): void
}

const pendingFind = new WeakMap<FindContents, () => void>()
const FIND_TIMEOUT_MS = 3_000

/** 新查询和关闭查找都会结束上一次等待，晚到的原生结果只按请求号消费。 */
export async function findBrowserPageText(contents: FindContents, text: string, direction: BrowserFindDirection): Promise<BrowserFindResult | null> {
  pendingFind.get(contents)?.()
  if (contents.isDestroyed()) return null
  if (!text) {
    contents.stopFindInPage('clearSelection')
    return null
  }

  return new Promise((resolve, reject) => {
    let requestId: number | undefined
    const cleanup = (): void => {
      clearTimeout(timer)
      contents.removeListener('found-in-page', receive)
      contents.removeListener('destroyed', cancel)
      pendingFind.delete(contents)
    }
    const cancel = (): void => {
      cleanup()
      resolve(null)
    }
    const receive = (_event: Electron.Event, result: Electron.Result): void => {
      if (result.requestId !== requestId || !result.finalUpdate) return
      cleanup()
      resolve({ matches: result.matches, activeMatchOrdinal: result.activeMatchOrdinal })
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('页内查找超时，请重试。'))
    }, FIND_TIMEOUT_MS)

    pendingFind.set(contents, cancel)
    contents.on('found-in-page', receive)
    contents.once('destroyed', cancel)
    try {
      requestId = contents.findInPage(text, { forward: direction !== 'previous', findNext: direction === 'start' })
    } catch (error) {
      cleanup()
      reject(error)
    }
  })
}

export function resolveBrowserPageZoom(percent: number, action: BrowserPageZoomAction): number {
  const steps = BROWSER_PAGE_ZOOM_STEPS
  if (action === 'reset') return 100
  if (action === 'in') return steps.find(step => step > percent) ?? steps.at(-1)!
  if (action === 'out') return steps.findLast(step => step < percent) ?? steps[0]
  throw new Error('无效的网页缩放操作。')
}

/** 原生视图尚无显示画面时，请 Chromium 直接合成该页当前视口。 */
export async function captureBrowserPage<Image extends { isEmpty(): boolean }>(
  captureVisiblePage: () => Promise<Image>,
  compositeViewport: () => Promise<Image>,
): Promise<Image> {
  try {
    const image = await captureVisiblePage()
    if (!image.isEmpty()) return image
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'Current display surface not available for capture') throw error
  }
  const image = await compositeViewport()
  if (image.isEmpty()) throw new Error('网页画面尚未就绪，请等页面加载后重试。')
  return image
}
