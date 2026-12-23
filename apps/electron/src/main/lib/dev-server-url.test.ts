import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getDevServerOrigin, getDevServerPort } from './dev-server-url'

describe('源码预览端口', () => {
  test('显式端口与开发窗口同源，避免误连别的程序', () => {
    expect(getDevServerPort('5197')).toBe(5197)
    expect(getDevServerOrigin('5197')).toBe('http://127.0.0.1:5197')
  })

  test('非法端口直接拒绝，不能悄悄退回已被占用的默认端口', () => {
    for (const value of ['abc', '0', '65536', '5197/other']) {
      expect(() => getDevServerPort(value)).toThrow('开发服务器端口')
    }
  })
})

test('所有开发窗口不再指向可能属于别的程序的固定端口', () => {
  const sourceRoot = join(import.meta.dir, '..')
  const windows = [
    'index.ts',
    'agent-status-hover-window.ts',
    'lib/detached-preview-window.ts',
    'lib/quick-task-window.ts',
    'lib/workspace-memory-window.ts',
  ]
  for (const file of windows) {
    expect(readFileSync(join(sourceRoot, file), 'utf8')).not.toContain('http://127.0.0.1:5173')
  }
  expect(readFileSync(join(sourceRoot, '../../vite.config.ts'), 'utf8')).not.toContain('port: 5173')
})
