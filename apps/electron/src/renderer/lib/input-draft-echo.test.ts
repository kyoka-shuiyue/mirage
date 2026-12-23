import { describe, expect, test } from 'bun:test'
import { consumeLocalDraftEcho, plainDraftToHtml, recordLocalDraftEcho } from './input-draft-echo'

describe('输入框接收外部草稿', () => {
  test('快速任务中的代码和实体保持原文，不会被当成标签', () => {
    expect(plainDraftToHtml('使用 <div> & &lt;文本</div>')).toBe('<p>使用 &lt;div&gt; &amp; &amp;lt;文本&lt;/div&gt;</p>')
  })

  test('保留 Windows 换行与段落边界', () => {
    expect(plainDraftToHtml('第一行\r\n第二行\r\n\r\n下一段')).toBe('<p>第一行<br>第二行</p><p>下一段</p>')
  })

  test('连续输入又撤回一个字时，迟到的相同内容只消费一次', () => {
    const queue = recordLocalDraftEcho(['a', 'ab'], 'a')
    expect(consumeLocalDraftEcho(queue, 'a')).toEqual(['ab', 'a'])
    expect(consumeLocalDraftEcho(queue, '外部草稿')).toBeNull()
  })
})
