import { describe, expect, test } from 'bun:test'
import { getPierreTheme } from './pierre-styles'

describe('代码结果的着色主题', () => {
  test('深色界面只用深色主题着色，浅色界面只用浅色主题（不再同时分词两遍）', () => {
    expect(getPierreTheme('dark')).toBe('one-dark-pro')
    expect(getPierreTheme('light')).toBe('one-light')
  })

  test('返回的是单个主题名而不是 { dark, light } 双主题对象', () => {
    expect(typeof getPierreTheme('dark')).toBe('string')
    expect(typeof getPierreTheme('light')).toBe('string')
  })
})
