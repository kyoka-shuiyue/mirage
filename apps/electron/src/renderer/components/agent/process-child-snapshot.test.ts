import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import type { SDKContentBlock } from '@proma/shared'
import { getProcessChildSnapshot } from './ProcessBlockGroup'

/** 与 SDKMessageRenderer 的结构一致：Fragment 里放一个带 block / isLastBlock 属性的内容块元素 */
function ProcessChild(_props: { block: SDKContentBlock; isLastBlock?: boolean }): null {
  return null
}

function childOf(block: SDKContentBlock, isLastBlock?: boolean): React.ReactNode {
  return React.createElement(React.Fragment, { key: '0' }, React.createElement(ProcessChild, { block, isLastBlock }))
}

const thinking = { type: 'thinking', thinking: '先看一下构建脚本' } as SDKContentBlock

describe('过程组冻结快照', () => {
  test('同一个思考块：仍是最后一块与已被后续块取代，快照不同（冻结的旧子树不能继续显示「正在思考」）', () => {
    const asTail = getProcessChildSnapshot(childOf(thinking, true))
    const asDone = getProcessChildSnapshot(childOf(thinking, false))
    expect(asTail).not.toBeNull()
    expect(asDone).not.toBeNull()
    expect(asTail).not.toBe(asDone)
  })

  test('未传 isLastBlock 时按「最后一块」处理，与默认行为一致', () => {
    expect(getProcessChildSnapshot(childOf(thinking))).toBe(getProcessChildSnapshot(childOf(thinking, true)))
  })

  test('文字变化时快照随之变化（流式增量仍会触发刷新）', () => {
    const longer = { type: 'thinking', thinking: '先看一下构建脚本，再看打包配置' } as SDKContentBlock
    expect(getProcessChildSnapshot(childOf(thinking, true))).not.toBe(getProcessChildSnapshot(childOf(longer, true)))
  })

  test('工具调用块没有快照（不冻结）', () => {
    const tool = { type: 'tool_use', id: 't1', name: 'Read', input: {} } as SDKContentBlock
    expect(getProcessChildSnapshot(childOf(tool, true))).toBeNull()
  })
})
