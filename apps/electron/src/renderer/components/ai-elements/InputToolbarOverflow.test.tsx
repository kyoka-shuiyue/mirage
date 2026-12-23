import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { createStore, Provider } from 'jotai'
import { renderToStaticMarkup } from 'react-dom/server'
import { wallpaperAtom, wallpaperDataUrlAtom } from '@/atoms/wallpaper'
import { TooltipProvider } from '@/components/ui/tooltip'
import { InputToolbarOverflow } from './InputToolbarOverflow'

function order(enabled: boolean, loaded: boolean): string[] {
  const store = createStore()
  store.set(wallpaperAtom, { ...store.get(wallpaperAtom), enabled })
  store.set(wallpaperDataUrlAtom, loaded ? 'data:image/png;base64,dGVzdA==' : null)
  const html = renderToStaticMarkup(
    <Provider store={store}>
      <TooltipProvider>
        <InputToolbarOverflow
          items={[
            { key: 'chat-mode', placement: 'pinned', node: <button>执行</button> },
            { key: 'thinking', placement: 'pinned', node: <button>思考</button> },
            { key: 'attach-content', placement: 'menu', node: <button>附件</button> },
          ]}
          models={<button>模型</button>}
          trailing={<><button>发送</button><button>停止</button></>}
        />
      </TooltipProvider>
    </Provider>,
  )
  return Array.from(html.matchAll(/aria-label="(更多工具)"|>(执行|思考|模型|发送|停止|附件)</g),
    match => match[1] ?? match[2]!)
}

describe('编辑器控件顺序与键盘顺序一致', () => {
  test('普通模式沿用壁纸顺序，更多紧跟思考，保留同时发送和停止', () => {
    const normal = ['执行', '思考', '更多工具', '模型', '发送', '停止']
    expect(order(false, false)).toEqual(normal)
    expect(order(false, true)).toEqual(normal)
    expect(order(true, false)).toEqual(normal)
  })
  test('有可用的已启用壁纸时，保留原始工具栏顺序', () => {
    expect(order(true, true)).toEqual(['执行', '思考', '更多工具', '模型', '发送', '停止'])
  })
})
