import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Provider } from 'jotai'
import type { SDKMessage } from '@proma/shared'
import { TooltipProvider } from '@/components/ui/tooltip'
import { buildTurnFileNameMap } from '../agent/TurnFileChangesSummary'
import { BasePathsProvider, MessageResponse, UserMessageContent } from './message'
import { findReplyFileReferences, getReplyFileKind, getTurnFileReferencePath } from './file-path-chip-utils'

const image = '图片/02-首批构图/04-竹影汤.png'
const edited = '图片/01-十五处汤泉/04-竹影汤/夏.png'
const promptFile = '提示词/温泉世界制作提示词.txt'

function renderReply(content: string): string {
  return renderToStaticMarkup(
    <Provider><TooltipProvider><BasePathsProvider sessionId="task">
      <MessageResponse>{content}</MessageResponse>
    </BasePathsProvider></TooltipProvider></Provider>,
  )
}

describe('回复中的图片与 TXT 路径', () => {
  test('给定截图中的行内文件路径，首次渲染就可点击，只显示灰色文件名', () => {
    const html = renderReply([image, edited, promptFile].map(path => '`' + path + '`').join('，'))
    expect(html.match(/<button\b/g)?.length).toBe(3)
    for (const name of ['04-竹影汤.png', '夏.png', '温泉世界制作提示词.txt']) expect(html).toContain('>' + name + '</span>')
    expect(html).toContain('bg-foreground/10')
    expect(html).toContain('hover:underline')
    expect(html).toContain('focus-visible:underline')
    expect(html).not.toContain('text-primary')
    expect(html).not.toContain('图片/02')
    expect(html).not.toContain('提示词/')
    expect(html).not.toContain('<svg')
  })

  test('直接写路径和 Markdown 链接也只露出文件名，保留周围文字与标点', () => {
    const html = renderReply('原图（' + image + '），提示词见 [点此](<' + promptFile + '>)。')
    expect(html.match(/<button\b/g)?.length).toBe(2)
    expect(html).toContain('原图（')
    expect(html).toContain('），提示词见 ')
    expect(html).toContain('>温泉世界制作提示词.txt</span>')
    expect(html).not.toContain('提示词/')
  })

  test('用户自己发出的原文保留目录，只有 Agent 回复改成灰色文件名', () => {
    const html = renderToStaticMarkup(
      <Provider><TooltipProvider><BasePathsProvider sessionId="task">
        <UserMessageContent>{'请查看 `' + image + '`'}</UserMessageContent>
      </BasePathsProvider></TooltipProvider></Provider>,
    )
    expect(html).toContain(image)
    expect(html).not.toContain('<button')
  })

  test('给定普通文本、引号、中文标点和 Windows 反斜杠，只提取完整的本地文件', () => {
    const line = '图片：“C:\\图 片\\春 天.PNG”；文件「提示 词.txt」，再看 ' + edited + '。'
    const matches = findReplyFileReferences(line)
    expect(matches.map(m => m.path)).toEqual(['C:\\图 片\\春 天.PNG', '提示 词.txt', edited])
    for (const m of matches) expect(line.slice(m.index, m.index + m.path.length)).toBe(m.path)
    expect(findReplyFileReferences('打开 C:\\My Work\\夏 日.png，或看 提示/主题 文案.txt。').map(m => m.path))
      .toEqual(['C:\\My Work\\夏 日.png', '提示/主题 文案.txt'])
    for (const value of ['.png', '.txt', '*.txt', 'https://a.invalid/图.png', '//host/file.txt', '../私有.txt', '草稿.txt.exe']) expect(getReplyFileKind(value)).toBeNull()
    expect(getReplyFileKind('C:\\提示\\今日.TXT:12')).toBe('text')
    expect(getReplyFileKind(edited)).toBe('image')
    expect(findReplyFileReferences('目录/草稿.txt.exe，https://example.org/图.png')).toEqual([])
  })

  test('外部链接和代码块沿用原样，不会把代码示例里的路径变成按钮', () => {
    const html = renderReply('[外部](https://example.org/a.png)\n\n```\n' + image + '\n```')
    expect(html).toContain('href="https://example.org/a.png"')
    expect(html).not.toContain('>04-竹影汤.png</span>')
  })

  test('有同名文件时，明确的目录不被本轮另一个文件覆盖；裸文件名可用已知路径', () => {
    const paths = new Map([['夏.png', '/项目/旧版/夏.png'], ['词.txt', '/项目/提示/词.txt']])
    expect(getTurnFileReferencePath(edited, paths)).toBe(edited)
    expect(getTurnFileReferencePath('词.txt:3', paths)).toBe('/项目/提示/词.txt:3')
  })

  test('生图完成后，裸文件名能找到实际输出，失败或重名时不猜路径', () => {
    function generated(id: string, path: string, error = false): SDKMessage[] {
      return [
        { type: 'assistant', uuid: id, parent_tool_use_id: null, message: { content: [{ type: 'tool_use', name: 'GenerateImage', id, input: {} }] } },
        { type: 'user', uuid: id + '-result', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: error, content: [{ type: 'text', text: JSON.stringify({ path }) }] }] } },
      ]
    }
    const first = generated('one', '/项目/甲/竹.png')
    expect(buildTurnFileNameMap(first).get('竹.png')).toBe('/项目/甲/竹.png')
    expect(buildTurnFileNameMap([...first, ...generated('two', '/项目/乙/竹.png')]).has('竹.png')).toBe(false)
    expect(buildTurnFileNameMap(generated('fail', '/项目/乙/竹.png', true)).size).toBe(0)
  })
})
