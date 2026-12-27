import { expect, test } from 'bun:test'
import { Type } from 'typebox'
import { piToolFactory } from './pi-tool-definition'

test('主进程声明器与当前 Pi 的工具定义和实参推断相同，保留原有回调', async () => {
  const sdk = await import('@earendil-works/pi-coding-agent')
  const tool = piToolFactory.defineTool({
    name: 'check_tool',
    label: '核对测试',
    description: '本地检查',
    parameters: Type.Object({ value: Type.Number() }),
    async execute(_id, { value }) {
      return { content: [{ type: 'text', text: String(value + 1) }], details: { value } }
    },
  })
  expect(sdk.defineTool(tool)).toBe(tool)
  expect(piToolFactory.defineTool(tool)).toBe(tool)
  expect(tool.parameters.properties.value.type).toBe('number')
})
