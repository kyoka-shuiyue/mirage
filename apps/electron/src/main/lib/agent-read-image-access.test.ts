import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import type { SDKMessage } from '@proma/shared'
import { collectAgentReadImagePaths } from './agent-read-image-access'

function toolUse(id: string, path: string): SDKMessage {
  return { type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: path } }] } } as unknown as SDKMessage
}
function toolResult(id: string, text: string, isError = false): SDKMessage {
  return { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: [{ type: 'text', text }, { type: 'image', _truncated: true }] }] } } as unknown as SDKMessage
}

describe('Agent 已读取的图片', () => {
  test('只收录 Read 成功返回图片的路径，相对路径按 cwd 解析', () => {
    const cwd = resolve('/work/project')
    const paths = collectAgentReadImagePaths([
      toolUse('a', '/tmp/crop_yu.png'),
      toolUse('b', 'outputs/images/x.jpg'),
      toolUse('c', '/tmp/missing.png'),
      toolUse('d', '/tmp/notes.md'),
      toolResult('a', 'Read image file [image/png]'),
      toolResult('b', 'Read image file [image/jpeg]\n[Image: original 10x10]'),
      toolResult('c', 'ENOENT: no such file', true),
      toolResult('d', '1\t# notes'),
    ], cwd)
    expect(paths).toEqual([resolve('/tmp/crop_yu.png'), resolve(cwd, 'outputs/images/x.jpg')])
  })

  test('读取失败或文字结果不算', () => {
    expect(collectAgentReadImagePaths([toolUse('a', '/tmp/a.png'), toolResult('a', 'Could not read image')], undefined)).toEqual([])
  })
})
