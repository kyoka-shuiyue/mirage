import { describe, expect, test } from 'bun:test'
import { compactModelName } from './compact-model-name'

describe('输入栏模型简称', () => {
  test('短名称保持原样，长路径优先展示模型和变体', () => {
    expect(compactModelName('GPT-6.1 Sol')).toBe('GPT-6.1 Sol')
    expect(compactModelName('workbuddy/deepseek-v4.1-pro')).toBe('deepseek-v4.1-pro')
    expect(compactModelName('workbuddy/deepseek-v4.1-flash')).toBe('deepseek-v4.1-flash')
    expect(compactModelName('gateway/team/deepseek-v4.1-pro')).toBe('deepseek-v4.1-pro')
  })

  test('超长名称保留开头与末尾，同系列的变体可以区分', () => {
    const prefix = 'workbuddy/deepseek-v4.1-preview-'
    expect(compactModelName(prefix + 'fast')).toBe('deepseek-v4.1-…ew-fast')
    expect(compactModelName(prefix + 'latest')).toBe('deepseek-v4.1-…-latest')
  })

  test('带空格的斜线显示名保留其开头，Unicode 字符不拆开代理对', () => {
    expect(compactModelName('我的 / 自选模型')).toBe('我的 / 自选模型')
    const result = compactModelName('🌙'.repeat(30))
    expect(Array.from(result)).toHaveLength(22)
    expect(result).toBe('🌙'.repeat(14) + '…' + '🌙'.repeat(7))
  })
})
