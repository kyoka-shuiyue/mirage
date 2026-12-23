import { describe, expect, test } from 'bun:test'
import type { SDKAssistantMessage, SDKMessage } from '@proma/shared'
import { ACTIVITY_REPLY_PREVIEW_LIMIT, latestAssistantReply, stripMarkdownForPreview } from './activity-reply'

const reply = (text: string): SDKAssistantMessage => ({ type: 'assistant', uuid: text, parent_tool_use_id: null, message: { content: [{ type: 'text', text }] } })

describe('latestAssistantReply', () => {
  test('给定多轮回复，提取最新文字并折叠换行', () => {
    expect(latestAssistantReply([reply('旧回复'), reply('新回复\n继续')])).toBe('新回复 继续')
  })

  test('给定工具、错误或无文字响应，回退最近有效回复', () => {
    expect(latestAssistantReply([reply('有效'), { ...reply('子任务'), parent_tool_use_id: 'tool' }, { ...reply('错误'), error: 'error' } as SDKMessage])).toBe('有效')
    expect(latestAssistantReply([])).toBe('')
  })

  test('长回复按字符截取到 480 字，不拆开 emoji', () => {
    const preview = Array.from(latestAssistantReply([reply('😀'.repeat(600))]))
    expect(preview).toHaveLength(ACTIVITY_REPLY_PREVIEW_LIMIT)
    expect(ACTIVITY_REPLY_PREVIEW_LIMIT).toBe(480)
    expect(preview.every(char => char === '😀')).toBe(true)
  })

  test('长回复截取发生在去掉 Markdown 符号之后，符号不占预览额度', () => {
    const preview = latestAssistantReply([reply('**加粗**'.repeat(300))])
    expect(Array.from(preview)).toHaveLength(ACTIVITY_REPLY_PREVIEW_LIMIT)
    expect(preview).not.toContain('*')
  })

  test('回复只剩 Markdown 符号时回退到更早的有效回复', () => {
    expect(latestAssistantReply([reply('更早的结论'), reply('---\n***')])).toBe('更早的结论')
  })

  test('多个文字块之间按换行拼接，预览仍是单行', () => {
    const message: SDKAssistantMessage = { type: 'assistant', uuid: 'blocks', parent_tool_use_id: null, message: { content: [{ type: 'text', text: '- 第一块' }, { type: 'text', text: '- 第二块' }] } }
    expect(latestAssistantReply([message])).toBe('第一块 第二块')
  })

  test('超长回复只处理开头一段，结果仍受 480 字上限约束', () => {
    const preview = latestAssistantReply([reply(`开头结论。${'很长的正文。'.repeat(50_000)}`)])
    expect(preview.startsWith('开头结论。')).toBe(true)
    expect(Array.from(preview).length).toBeLessThanOrEqual(ACTIVITY_REPLY_PREVIEW_LIMIT)
  })
})

describe('stripMarkdownForPreview', () => {
  test('去掉标题、引用和列表标记，保留文字', () => {
    const markdown = '# 总结\n## 二级标题 ##\n> 引用一句\n- 修复登录\n* 更新依赖\n+ 补充测试\n1. 第一步\n2) 第二步\n- [x] 已完成\n- [ ] 待办'
    expect(stripMarkdownForPreview(markdown)).toBe('总结 二级标题 引用一句 修复登录 更新依赖 补充测试 第一步 第二步 已完成 待办')
  })

  test('去掉强调、删除线和行内代码的符号', () => {
    expect(stripMarkdownForPreview('这是**加粗**、__粗体__、*斜体*、_强调_、~~删除~~和`code`')).toBe('这是加粗、粗体、斜体、强调、删除和code')
  })

  test('链接和图片只保留文字，自动链接去掉尖括号，裸链接保持原样', () => {
    expect(stripMarkdownForPreview('见 [文档](https://example.com/docs) 与 ![截图](a.png) 以及 <https://example.com/a> 和 https://example.com/b')).toBe('见 文档 与 截图 以及 https://example.com/a 和 https://example.com/b')
    expect(stripMarkdownForPreview('参考 [说明][ref]')).toBe('参考 说明')
  })

  test('去掉代码围栏标记和语言标签，保留代码正文', () => {
    expect(stripMarkdownForPreview('运行：\n```bash\nbun test\n```\n通过')).toBe('运行： bun test 通过')
    expect(stripMarkdownForPreview('~~~\nplain\n~~~')).toBe('plain')
  })

  test('围栏没有闭合时（流式输出中）也不留下围栏符号', () => {
    expect(stripMarkdownForPreview('先看代码\n```ts\nconst a = 1')).toBe('先看代码 const a = 1')
  })

  test('分隔线和表格分隔行被丢弃，表格行用点号连接单元格', () => {
    expect(stripMarkdownForPreview('前文\n---\n| 名称 | 状态 |\n| --- | :---: |\n| 登录 | 通过 |\n后文')).toBe('前文 名称 · 状态 登录 · 通过 后文')
  })

  test('行内代码里的星号、下划线原样保留，不被当成强调', () => {
    expect(stripMarkdownForPreview('匹配 `src/**/*.ts` 与 `snake_case_name`')).toBe('匹配 src/**/*.ts 与 snake_case_name')
  })

  test('标识符、乘法和 glob 里的符号不会被误删', () => {
    expect(stripMarkdownForPreview('调用 snake_case_name 与 __init__ 计算 2*3*4，参考 PR #12')).toBe('调用 snake_case_name 与 __init__ 计算 2*3*4，参考 PR #12')
    expect(stripMarkdownForPreview('只匹配 *.ts 和 *.tsx 文件')).toBe('只匹配 *.ts 和 *.tsx 文件')
  })

  test('加粗里嵌套斜体时两层符号都去掉', () => {
    expect(stripMarkdownForPreview('**重点 *强调* 说明**')).toBe('重点 强调 说明')
  })

  test('普通文字里的竖线不当作表格处理', () => {
    expect(stripMarkdownForPreview('用 grep a | sort 排序')).toBe('用 grep a | sort 排序')
  })

  test('连续空行和缩进折叠成单个空格，空输入得到空串', () => {
    expect(stripMarkdownForPreview('第一段\n\n\n   第二段\r\n第三段')).toBe('第一段 第二段 第三段')
    expect(stripMarkdownForPreview('')).toBe('')
    expect(stripMarkdownForPreview('   \n\t')).toBe('')
  })

  test('原文自带的 NUL 字符不会和行内代码的还原冲突', () => {
    expect(stripMarkdownForPreview('a\u00000\u0000 与 `x`')).toBe('a0 与 x')
  })
})
