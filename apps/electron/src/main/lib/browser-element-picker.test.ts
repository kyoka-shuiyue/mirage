import { describe, expect, test } from 'bun:test'
import type { BrowserElementPickChange } from '@proma/shared'
import { BrowserElementPicker, describeBrowserFeedbackPage } from './browser-element-picker'

function setup(element: string = 'button') {
  const changes: BrowserElementPickChange[] = []
  const calls: Array<{ method: string; params: Record<string, unknown> | undefined }> = []
  const picker = new BrowserElementPicker(
    { sessionId: 'agent-one', tabId: 'page-one' },
    async (method, params) => {
      calls.push({ method, params })
      if (method === 'DOM.describeNode') {
        return { node: { nodeType: 1, localName: element, attributes: ['id', 'target', 'value', 'private-value'] } }
      }
      if (method === 'Accessibility.getPartialAXTree') {
        return { nodes: [{ backendDOMNodeId: 42, role: { value: 'button' }, name: { value: '  查看\n附页  ' }, value: { value: 'private-value' } }] }
      }
      return {}
    },
    change => { changes.push(change) },
    () => {},
  )
  const select = () => picker.handleMessage('Overlay.inspectNodeRequested', { backendNodeId: 42 })
  const mode = (value: string) => ({ method: 'Overlay.setInspectMode', params: expect.objectContaining({ mode: value, highlightConfig: expect.any(Object) }) })
  return { picker, changes, calls, select, mode }
}

async function settle(): Promise<void> {
  await Bun.sleep(0)
}

describe('右栏浏览器点选', () => {
  test('Given 网页与已授权预览 When 生成反馈来源 Then 去掉 URL 凭据、查询串、片段和预览 token', () => {
    expect(describeBrowserFeedbackPage('https://account:key@site.example/demo?token=private#one', false)).toBe('https://site.example/demo')
    expect(describeBrowserFeedbackPage('http://127.0.0.1:3000/preview-token/docs/%E5%BA%8F%E9%A1%B5.html?private=1', true)).toBe('本地预览 · docs/序页.html')
    expect(describeBrowserFeedbackPage('about:blank', false)).toBe('')
  })

  test('Given 已点选模式 When 捕获元素 Then 退出点选、取限量引用并定位到所属标签', async () => {
    const { picker, changes, calls, select, mode } = setup()
    await picker.start('request-a', '本地预览 · guide.html')
    expect(picker.isPicking).toBe(true)
    select()
    select()
    await settle()
    expect(picker.isPicking).toBe(false)
    expect(calls.map(call => call.method)).toEqual([
      'DOM.enable', 'Overlay.enable', 'Overlay.setInspectMode', 'Overlay.setInspectMode',
      'DOM.describeNode', 'Accessibility.getPartialAXTree', 'Overlay.highlightNode',
    ])
    expect(calls[2]).toEqual(mode('searchForNode'))
    expect(calls[3]).toEqual(mode('none'))
    expect(changes).toEqual([{
      status: 'selected', sessionId: 'agent-one', tabId: 'page-one', requestId: 'request-a',
      element: { page: '本地预览 · guide.html', selector: 'button#target', label: '查看 附页' },
    }])
  })

  test('Given 点选输入框 When 取摘要 Then 只返回定位信息，跳过表单数据', async () => {
    const { picker, changes, calls, select } = setup('input')
    await picker.start('request-a', 'https://site.example/')
    select()
    await settle()
    expect(calls.some(call => call.method === 'Accessibility.getPartialAXTree')).toBe(false)
    expect(changes[0]).toMatchObject({ element: { selector: 'input#target' } })
    expect(JSON.stringify(changes)).not.toContain('private-value')
  })

  test('Given 旧请求刚终止 When 立即重新点选 Then 过期的取消不会清除新请求', async () => {
    const { picker, changes, select, calls, mode } = setup()
    const oldest = picker.start('previous', 'https://site.example/previous')
    const cancelled = picker.cancel('previous')
    const latest = picker.start('current', 'https://site.example/current')
    const stale = picker.cancel('previous')
    await Promise.all([oldest, cancelled, latest, stale])
    expect(picker.isPicking).toBe(true)
    expect(calls.filter(call => call.method === 'Overlay.setInspectMode')).toEqual([mode('none'), mode('searchForNode')])
    select()
    await settle()
    expect(changes.map(change => [change.status, change.requestId])).toEqual([['cancelled', 'previous'], ['selected', 'current']])
  })

  test('Given 元素刚选中 When 页面切换取消请求 Then 忽略晚到结果并清理高亮', async () => {
    const { picker, changes, calls, select } = setup()
    await picker.start('current', 'https://site.example/current')
    select()
    await picker.cancel()
    expect(changes.map(change => change.status)).toEqual(['cancelled'])
    expect(calls.at(-1)?.method).toBe('Overlay.hideHighlight')
  })
})
