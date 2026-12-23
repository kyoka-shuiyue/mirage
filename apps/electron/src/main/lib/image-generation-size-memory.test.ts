import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  describeModelSizeMemory,
  getModelSizeMemory,
  recordImageSizeAccepted,
  recordImageSizeRejectedIfRelevant,
} from './image-generation-size-memory'

const dir = mkdtempSync(join(tmpdir(), 'mirage-size-memory-'))
const file = join(dir, 'image-generation-sizes.json')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('生图尺寸实测记录', () => {
  test('成功的尺寸记为可用，并从拒绝列表移除', () => {
    expect(recordImageSizeRejectedIfRelevant('m1', '4096x4096', 'Invalid size. Supported sizes: 1024x1024, 1792x1024', file)).toBe(true)
    recordImageSizeAccepted('m1', '1792x1024', file)
    recordImageSizeAccepted('m1', '4096x4096', file)
    const memory = getModelSizeMemory('m1', file)
    expect(memory.verified).toEqual(['4096x4096', '1792x1024'])
    expect(memory.rejected).toEqual([])
    expect(memory.allowedFromError).toEqual(['1024x1024', '1792x1024'])
  })

  test('与尺寸无关的报错不记录', () => {
    expect(recordImageSizeRejectedIfRelevant('m2', '2048x2048', 'insufficient quota', file)).toBe(false)
    expect(getModelSizeMemory('m2', file)).toEqual({ verified: [], rejected: [] })
  })

  test('说明文字汇总实测、报错提示与拒绝', () => {
    recordImageSizeRejectedIfRelevant('m3', '8000x8000', 'size too large', file)
    expect(describeModelSizeMemory(getModelSizeMemory('m3', file))).toBe('接口拒绝过：8000x8000')
    expect(describeModelSizeMemory({ verified: [], rejected: [] })).toBe('')
  })
})
