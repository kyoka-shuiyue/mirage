import { describe, expect, test } from 'bun:test'
import { parseCanvasGesture } from './browser-canvas-gesture'

describe('受管浏览器画布手势参数', () => {
  test('原有引用拖动、整页和容器滚动仍走原路径', () => {
    expect(parseCanvasGesture('BrowserDrag', { sourceRef: 'e1', targetRef: 'e2' })).toBeUndefined()
    expect(parseCanvasGesture('BrowserScroll', { deltaY: 35_000 })).toBeUndefined()
    expect(parseCanvasGesture('BrowserScroll', { selector: 'section', position: 'bottom' })).toBeUndefined()
  })

  test('只接收四个方向和指定标签，不接收自定义坐标或页面脚本作为手势参数', () => {
    for (const canvasDirection of ['left', 'right', 'up', 'down'] as const) {
      expect(parseCanvasGesture('BrowserDrag', { canvasDirection, tabId: 'tab', x: 123, script: 'test' }))
        .toEqual({ canvasDirection, tabId: 'tab' })
    }
    for (const extra of [{ canvasDirection: 'random' }, { sourceRef: '' }, { targetRef: 'x' }, { canvasWheel: true }, { tabId: 5 }]) {
      expect(() => parseCanvasGesture('BrowserDrag', { canvasDirection: 'right', ...extra })).toThrow()
    }
  })

  test('滚轮接受有界非零增量，混合模式和无效增量均不会回退为网页滚动', () => {
    for (const deltaY of [-600, -120, 120, 600]) {
      const input = { tabId: 'tab', canvasWheel: true, deltaY } as const
      expect(parseCanvasGesture('BrowserScroll', input)).toEqual(input)
    }
    for (const deltaY of [undefined, null, '120', 0, NaN, Infinity, -Infinity, -601, 601]) {
      expect(() => parseCanvasGesture('BrowserScroll', { canvasWheel: true, deltaY })).toThrow()
    }
    for (const extra of [{ selector: '' }, { position: 'top' }, { canvasDirection: 'up' }, { canvasWheel: false }, { tabId: '' }]) {
      expect(() => parseCanvasGesture('BrowserScroll', { canvasWheel: true, deltaY: 50, ...extra })).toThrow()
    }
  })
})

// Electron 的进程级 mock 只在独立 Bun 测试进程内生效。
test('本地预览的标签、文件授权、输入时序和取消由真实控制器核验', async () => {
  const child = Bun.spawn([process.execPath, 'test', './browser-canvas-gesture.integration.ts'], {
    cwd: import.meta.dir, stdout: 'pipe', stderr: 'pipe',
  })
  const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  if (code !== 0) throw new Error(out + err)
  expect(out + err).toContain('0 fail')
}, 30_000)
