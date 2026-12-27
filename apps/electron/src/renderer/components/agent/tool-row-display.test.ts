import { describe, expect, test } from 'bun:test'
import { getThinkingPreview, getToolPhrase, getToolResultSummary, getToolRowText } from './tool-phrase'
import { classifyBashOutputLine } from './tool-result-renderers/bash-result'

function rowFor(toolName: string, input: Record<string, unknown>) {
  return getToolRowText(toolName, input, getToolPhrase(toolName, input).label)
}

describe('Codex 式步骤行文字', () => {
  test('文件类工具拆成「动词 + 等宽路径」，不再带英文工具名', () => {
    expect(rowFor('Read', { file_path: 'C:/a/package.json' })).toEqual({ verb: '读取', target: 'package.json', mono: true })
    expect(rowFor('Edit', { file_path: '/a/b.ts', old_string: 'a', new_string: 'b' })).toEqual({ verb: '编辑', target: 'b.ts', mono: true })
    expect(rowFor('Grep', { pattern: 'ffmpeg', path: 'scripts' })).toEqual({ verb: '搜索内容', target: '/ffmpeg/ in scripts', mono: true })
  })

  test('命令：有意图时意图做主信息，命令做等宽对象；没有意图时为「运行 命令」', () => {
    expect(rowFor('Bash', { command: 'ls  outputs', description: '列出图片' })).toEqual({ verb: '列出图片', target: 'ls outputs', mono: true })
    expect(rowFor('Bash', { command: 'bun test' })).toEqual({ verb: '运行', target: 'bun test', mono: true })
  })

  test('内置协作说明等待策略，隐藏技术名和分工原文，其他 MCP 仍显示真实工具名', () => {
    const batch = 'mcp__collaboration__delegate_agents'
    const wait = 'mcp__collaboration__wait_for_delegations'
    const items = [{ task: '独立资料' }, { task: '详细分工' }]
    expect(rowFor(batch, { items, waitForFirst: true })).toEqual({ verb: '分派 2 个子任务，先收一项', mono: false })
    expect(rowFor(batch, { items, waitForCompletion: true }).verb).toBe('分派 2 个子任务，等待全部返回')
    expect(rowFor(batch, { items }).verb).toBe('分派 2 个子任务')
    expect(rowFor(wait, { mode: 'any', timeoutSeconds: 0 }).verb).toBe('查看子任务进展')
    expect(rowFor(wait, { mode: 'any', timeoutSeconds: 5 }).verb).toBe('等待部分结果')
    expect(rowFor(wait, { delegationIds: ['ID'] }).verb).toBe('等待所选子任务返回')
    expect(rowFor('mcp__collaboration__continue_delegation', { message: '内部原文' }).verb).toBe('继续原来的子任务')
    expect(rowFor('mcp__collaboration__other', {}).target).toBe('collaboration.other')
    expect(rowFor('mcp__external__delegate_agents', { items }).target).toBe('external.delegate_agents')
  })

  test('外部 MCP 工具统一为「调用 server.tool」', () => {
    expect(rowFor('mcp__github__create_issue', { title: 'x' })).toEqual({ verb: '调用', target: 'github.create_issue', mono: true })
  })

  test('非文件类工具的对象不用等宽；整句意图不拆', () => {
    expect(rowFor('GenerateImage', { prompt: '海边', filename: 'scene-01' })).toEqual({ verb: '生成图片', target: 'scene-01', mono: false })
    expect(rowFor('Read', { file_path: '/a.ts', _intent: '确认构建脚本' })).toEqual({ verb: '确认构建脚本', mono: false })
  })

  test('「已完成 / 已更新」不再作为摘要，有信息量的摘要保留', () => {
    expect(getToolResultSummary('Bash', 'ok')).toBeNull()
    expect(getToolResultSummary('Edit', 'updated')).toBeNull()
    expect(getToolResultSummary('Grep', 'No matches found')).toBe('无匹配')
    expect(getToolResultSummary('Bash', 'boom', true)).toBe('失败')
  })
})

describe('思考块预览', () => {
  test('取第一段并去掉 Markdown 标记', () => {
    expect(getThinkingPreview('\n## 先看 **package.json** 里的 `scripts`\n\n再决定')).toBe('先看 package.json 里的 scripts')
    expect(getThinkingPreview('- [链接](https://x.y) 说明')).toBe('链接 说明')
    expect(getThinkingPreview('')).toBe('')
  })

  test('过长时截断', () => {
    expect(getThinkingPreview('想'.repeat(200), 10)).toBe('想'.repeat(10) + '…')
  })

  test('思考中收起取最新一行，并去掉 Markdown 标记', () => {
    expect(getThinkingPreview('第一段\n\n再看 **scripts** 配置', 90, 'last')).toBe('再看 scripts 配置')
    expect(getThinkingPreview('只有一行', 90, 'last')).toBe('只有一行')
  })

  test('最新一行：跳过末尾空行和代码围栏，仍取最近一行有内容的文字', () => {
    expect(getThinkingPreview('第一段\n\n最新这句\n\n\n  \n', 90, 'last')).toBe('最新这句')
    expect(getThinkingPreview('说明\n```\n', 90, 'last')).toBe('说明')
  })

  test('最新一行：空文本或只有换行时没有预览，不会死循环', () => {
    expect(getThinkingPreview('', 90, 'last')).toBe('')
    expect(getThinkingPreview('\n', 90, 'last')).toBe('')
    expect(getThinkingPreview('\n\n\n', 90, 'last')).toBe('')
  })

  test('最新一行过长时同样截断', () => {
    expect(getThinkingPreview('开头\n' + '想'.repeat(200), 10, 'last')).toBe('想'.repeat(10) + '…')
  })
})

describe('命令输出错误行识别', () => {
  test('识别常见错误与测试失败行，普通行不误伤', () => {
    expect(classifyBashOutputLine('error: expect(received).toBe(expected)')).toBe('stderr')
    expect(classifyBashOutputLine('  Traceback (most recent call last):')).toBe('stderr')
    expect(classifyBashOutputLine(' 1 fail')).toBe('stderr')
    expect(classifyBashOutputLine('(fail) 某个测试')).toBe('stderr')
    expect(classifyBashOutputLine(' 2 pass')).toBe('normal')
    expect(classifyBashOutputLine('scene-01.png')).toBe('normal')
  })
})

describe('Pi 内置的 LS / PowerShell / MultiEdit', () => {
  test('LS 显示为「列出 目录」，不再是扳手图标加原始名', () => {
    expect(rowFor('LS', { path: '.', file_path: '.' })).toEqual({ verb: '列出', target: '.', mono: true })
  })

  test('PowerShell 与 Bash 同样展示命令', () => {
    expect(rowFor('PowerShell', { command: 'Get-ChildItem' })).toEqual({ verb: '运行', target: 'Get-ChildItem', mono: true })
    expect(rowFor('PowerShell', { command: 'dir', description: '列出文件' })).toEqual({ verb: '列出文件', target: 'dir', mono: true })
  })

  test('MultiEdit 显示为编辑文件', () => {
    expect(rowFor('MultiEdit', { file_path: 'C:/a/b.ts' })).toEqual({ verb: '编辑', target: 'b.ts', mono: true })
  })
})
