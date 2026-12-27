import { describe, expect, mock, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { history, undo } from '@tiptap/pm/history'
import { Schema } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { applyPrediction, ComposerPredictionHint, describePrediction, handlePredictionKey, isBlankComposer, watchPrediction, type ComposerPrediction } from './composer-prediction'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    codeBlock: { group: 'block', content: 'text*', code: true },
    listItem: { group: 'block', content: 'paragraph' },
    mention: { group: 'inline', inline: true, atom: true },
    hardBreak: { group: 'inline', inline: true },
    text: { group: 'inline' },
  },
  marks: { bold: {} },
})

const text = '请复查 **差异** 和 <img>，再运行测试。'
function keydown(key: string, init: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return Object.assign(new Event('keydown', { cancelable: true }), { key }, init) as KeyboardEvent
}

function composer(suggestion = text) {
  let available = true
  let focused = false
  const consume = (): boolean => {
    if (!available) return false
    available = false
    return true
  }
  const prediction = { text: suggestion, take: consume, dismiss: consume, allowUnfocused: true }
  const view = {
    state: EditorState.create({ schema, plugins: [history()] }),
    dom: { isConnected: true, querySelector: () => null } as unknown as HTMLElement,
    editable: true,
    composing: false,
    dispatch: (tr: Transaction) => { view.state = view.state.apply(tr) },
    focus: () => { focused = true },
  }
  const act = (action: 'accept' | 'dismiss') => applyPrediction(view, prediction, action)
  return { view, act, isFocused: () => focused, press: (event: KeyboardEvent) => handlePredictionKey(event, act) }
}

function watchBlankEditor() {
  const editor = new Editor({
    element: null,
    extensions: [StarterKit],
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
  })
  const prediction = { text, allowUnfocused: true, take: mock(() => true), dismiss: mock(() => true) }
  const ref = { current: undefined as ComposerPrediction | undefined }
  const stop = watchPrediction(editor, prediction, ref)
  return { editor, prediction, ref, stop }
}

describe('输入框下一句建议', () => {
  test('来源说明区分摘要、节选和实际画面，同时标出检查覆盖及不符数', () => {
    expect(describePrediction({ kind: 'net', source: 'local', file: 'day.csv', line: 5, count: 31, mismatches: 1 }))
      .toEqual({ origin: '本地检查', subject: 'day.csv · 第 5 行', detail: '净额复算 · 已核对 31 条 · 1 条不符' })
    expect(describePrediction({ kind: 'view', source: 'frames', count: 3 })).toEqual({
      origin: '模型复核 · 画面', subject: '实物预览', detail: '3 个画面',
    })
    expect(describePrediction({ kind: 'duplicate', source: 'excerpt', line: 2, relatedLine: 6 }))
      .toMatchObject({ origin: '模型复核 · 节选', subject: '第 2、6 行', detail: '重复内容' })
    expect(describePrediction({ kind: 'conversation', source: 'summary' }))
      .toEqual({ origin: '模型复核 · 摘要', subject: '本轮对话', detail: '' })
  })

  test('多份文件的行号各自紧跟文件名，不使用单文件行号或核对条数', () => {
    expect(describePrediction({ source: 'local', kind: 'columns', line: 800, count: 9, batch: { total: 2,
      items: [{ file: '东站.csv', line: 2 }, { file: '西站.csv', line: 17 }] } }))
      .toEqual({ origin: '本地检查', subject: '列数核对 · 2 份文件', detail: '东站.csv · 第 2 行\n西站.csv · 第 17 行' })
  })

  test('空白段落切换斜体只改 storedMarks 时立即撤掉建议，后续事务和旧按钮均不重复消费', () => {
    const { editor, prediction, ref, stop } = watchBlankEditor()
    try {
      const update = mock(() => {})
      editor.on('update', update)
      editor.commands.setTextSelection(1)
      const hint = ref.current!
      expect(hint).toBeDefined()
      expect(prediction.dismiss).not.toHaveBeenCalled()
      editor.commands.toggleItalic()
      expect(editor.state.storedMarks?.map(mark => mark.type.name)).toEqual(['italic'])
      expect(editor.state.doc.textContent).toBe('')
      expect(update).not.toHaveBeenCalled()
      expect(ref.current).toBeUndefined()
      expect(prediction.dismiss).toHaveBeenCalledTimes(1)
      editor.commands.toggleItalic()
      editor.commands.toggleBold()
      expect(hint.take()).toBe(false)
      expect(hint.dismiss()).toBe(false)
      expect(prediction.take).not.toHaveBeenCalled()
      expect(prediction.dismiss).toHaveBeenCalledTimes(1)
    } finally {
      stop()
      editor.destroy()
    }
  })
  test('手动输入立即忽略建议一次，不会覆盖已经输入的文字', () => {
    const { editor, prediction, ref, stop } = watchBlankEditor()
    try {
      editor.view.dispatch(editor.state.tr.insertText('我的草稿'))
      expect(ref.current).toBeUndefined()
      expect(prediction.dismiss).toHaveBeenCalledTimes(1)
      expect(prediction.take).not.toHaveBeenCalled()
      expect(editor.state.doc.textContent).toBe('我的草稿')
    } finally {
      stop()
      editor.destroy()
    }
  })
  test('接纳引发的插入事务不会再次忽略建议，卸载监听后也不处理格式变化', () => {
    const { editor, prediction, ref, stop } = watchBlankEditor()
    try {
      const { view } = composer()
      view.state = editor.state
      view.dispatch = tr => editor.view.dispatch(tr)
      expect(applyPrediction(view, ref.current!, 'accept')).toBe(true)
      expect(editor.state.doc.textContent).toBe(text)
      expect(ref.current).toBeUndefined()
      expect(prediction.take).toHaveBeenCalledTimes(1)
      expect(prediction.dismiss).not.toHaveBeenCalled()
      editor.view.dispatch(editor.state.tr.delete(1, text.length + 1))
      const cleanup = watchPrediction(editor, prediction, ref)
      cleanup()
      editor.commands.toggleItalic()
      expect(ref.current).toBeUndefined()
      expect(prediction.dismiss).not.toHaveBeenCalled()
    } finally {
      stop()
      editor.destroy()
    }
  })
  test('预览只显示转义后的建议，按键提示仅供辅助技术读取', () => {
    const html = renderToStaticMarkup(<ComposerPredictionHint text={text} onAccept={() => {}} />)
    expect(html).toContain('type="button"')
    expect(html).toContain('tabindex="-1"')
    expect(html).toContain('aria-keyshortcuts="Tab Escape"')
    expect(html).toContain('aria-label="按 Tab 填入草稿，按 Esc 忽略')
    expect(html).not.toContain('<kbd')
    expect(html.replace(/<[^>]+>/g, '')).toBe(text.replace('<img>', '&lt;img&gt;'))
    expect(html).not.toMatch(/title="[^"]*(Tab|Esc)/)
    expect(html).toContain('&lt;img&gt;')
    expect(html).not.toContain('<img>')
  })
  test('窄栏长建议仅在预览中折行省略，悬停、点击和 Tab 均保留全文', () => {
    const longText = '检查文档中的示例代码'.repeat(18)
    const html = renderToStaticMarkup(<ComposerPredictionHint text={longText} onAccept={() => {}} />)
    expect(html).toContain('line-clamp-2')
    expect(html).toContain('overflow-wrap:anywhere')
    expect(html).toContain(`title="${longText}"`)
    expect(html.replace(/<[^>]+>/g, '')).toBe(longText)
    const clicked = composer(longText)
    expect(clicked.act('accept')).toBe(true)
    expect(clicked.view.state.doc.textContent).toBe(longText)
    const typed = composer(longText)
    expect(typed.press(keydown('Tab'))).toBe(true)
    expect(typed.view.state.doc.textContent).toBe(longText)
    expect(typed.view.state.selection.from).toBe(longText.length + 1)
  })
  test('普通输入、编辑键和回车照常交给编辑器，只有 Tab 接受，继续输入可以撤销', () => {
    const { press, view, isFocused } = composer()
    for (const key of ['a', ' ', '/', '@', 'ArrowRight', 'Backspace', 'Delete', 'Enter']) {
      const event = keydown(key)
      expect(press(event)).toBe(false)
      expect(event.defaultPrevented).toBe(false)
    }
    expect(view.state.doc.textContent).toBe('')
    const tab = keydown('Tab')
    expect(press(tab)).toBe(true)
    expect(tab.defaultPrevented).toBe(true)
    expect(isFocused()).toBe(true)
    expect(view.state.doc.textContent).toBe(text)
    expect(view.state.selection.from).toBe(text.length + 1)
    view.dispatch(view.state.tr.insertText('补充'))
    expect(view.state.doc.textContent).toBe(text + '补充')
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(view.state.doc.textContent).toBe('')
    expect(press(keydown('Tab'))).toBe(false)
  })
  test('点击走与 Tab 相同的插入操作，Esc 丢弃建议且不会夺焦', () => {
    const clicked = composer()
    expect(clicked.act('accept')).toBe(true)
    expect(clicked.view.state.doc.textContent).toBe(text)
    const dismissed = composer()
    expect(dismissed.press(keydown('Escape'))).toBe(true)
    expect(dismissed.isFocused()).toBe(false)
    expect(dismissed.press(keydown('Tab'))).toBe(false)
    expect(dismissed.view.state.doc.textContent).toBe('')
  })
  test('组合键、输入法、键盘连发和其他控件已处理的事件不被抢占', () => {
    const { press, view } = composer()
    for (const init of [{ shiftKey: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true },
      { isComposing: true }, { keyCode: 229 }, { repeat: true }]) {
      for (const key of ['Tab', 'Escape']) {
        const e = keydown(key, init)
        expect(press(e)).toBe(false)
        expect(e.defaultPrevented).toBe(false)
      }
    }
    const blocked = keydown('Tab')
    blocked.preventDefault()
    expect(press(blocked)).toBe(false)
    expect(view.state.doc.textContent).toBe('')
  })
  test('同步前的文字、格式、空代码块、列表和提及均保留自己的 Tab 行为', () => {
    const { view, press } = composer()
    for (const block of [
      schema.node('codeBlock'), schema.node('listItem', null, schema.node('paragraph')),
      ...['@', '#', '/', '&', ' ', '已有草稿'].map(value => schema.node('paragraph', null, schema.text(value))),
      ...['mention', 'hardBreak'].map(name => schema.node('paragraph', null, schema.node(name))),
    ]) {
      view.state = EditorState.create({ doc: schema.node('doc', null, block) })
      expect(isBlankComposer(view.state)).toBe(false)
      expect(press(keydown('Tab'))).toBe(false)
      expect(view.state.doc.firstChild).toBe(block)
    }
    view.state = EditorState.create({ schema, storedMarks: [schema.mark('bold')] })
    expect(press(keydown('Tab'))).toBe(false)
  })
  test('禁用、组合输入中和补全插件活跃时点按也不插入', () => {
    const { view, act } = composer()
    view.editable = false
    expect(act('accept')).toBe(false)
    view.editable = true
    view.composing = true
    expect(act('accept')).toBe(false)
    view.composing = false
    view.dom = { isConnected: true, querySelector: () => ({}) } as unknown as HTMLElement
    expect(act('accept')).toBe(false)
    expect(view.state.doc.textContent).toBe('')
  })
})
