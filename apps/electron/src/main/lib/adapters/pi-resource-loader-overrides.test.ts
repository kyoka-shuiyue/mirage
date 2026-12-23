/**
 * 指令文件注入顺序的验收测试（本地改版：配置分层）
 *
 * 全局层只是"多一个文件"是不够的：顺序决定模型先读到哪一份规则，
 * 且任一层缺失都不能把后面的层一起带走。
 */

import { describe, expect, test } from 'bun:test'
import { combinePromaInstructionFiles } from './pi-resource-loader-overrides'

const file = (name: string): { path: string; content: string } => ({ path: name, content: name })

describe('AGENTS.md 注入顺序', () => {
  test('Given 三层都有 When 组装 Then 全局 → 工作区 → 项目', () => {
    const result = combinePromaInstructionFiles(file('global'), file('workspace'), [file('project-a'), file('project-b')])
    expect(result.map((item) => item.path)).toEqual(['global', 'workspace', 'project-a', 'project-b'])
  })

  test('Given 只有项目层 When 组装 Then 不因缺全局或工作区而丢掉项目规则', () => {
    expect(combinePromaInstructionFiles(undefined, undefined, [file('project-a')]).map((i) => i.path))
      .toEqual(['project-a'])
  })

  test('Given 只有全局层 When 组装 Then 全局规则单独成立', () => {
    expect(combinePromaInstructionFiles(file('global'), undefined, []).map((i) => i.path)).toEqual(['global'])
  })

  test('Given 三层都缺 When 组装 Then 返回空数组而不是 undefined 或 null 项', () => {
    const result = combinePromaInstructionFiles(undefined, undefined, [])
    expect(result).toEqual([])
  })
})
