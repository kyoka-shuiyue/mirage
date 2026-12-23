import { describe, expect, test } from 'bun:test'
import {
  getGeneratedImageSummary,
  getToolImagePreview,
  isImageToolCall,
  parseGeneratedImageResult,
} from './tool-image-preview'
import { getToolPhrase, getToolResultSummary } from './tool-phrase'

const generated = JSON.stringify({
  path: 'C:\\work\\outputs\\images\\scene-01-ab12cd34.png',
  mimeType: 'image/png',
  width: 1024,
  height: 576,
  model: 'gpt-image-1',
  attempt: 2,
  retriesLeft: 1,
  review: 'image-attached',
  next: '…',
})

describe('执行过程中的图片步骤', () => {
  test('生成图片完成后按返回路径展示缩略图', () => {
    expect(getToolImagePreview('GenerateImage', { prompt: '海边' }, generated, false)).toEqual({
      path: 'C:\\work\\outputs\\images\\scene-01-ab12cd34.png',
      kind: 'generated',
    })
  })

  test('Read 图片文件与视觉助手视为查看图片，普通文件不展示', () => {
    expect(getToolImagePreview('Read', { file_path: '/a/photo.JPG' }, 'Read image file [image/jpeg]', false)).toEqual({ path: '/a/photo.JPG', kind: 'viewed' })
    expect(getToolImagePreview('VisionRelay', { imagePath: '/a/b.webp' }, '{}', false)?.kind).toBe('viewed')
    expect(getToolImagePreview('Read', { file_path: '/a/index.ts' }, 'code', false)).toBeNull()
    expect(isImageToolCall('Read', { file_path: '/a/index.ts' })).toBe(false)
  })

  test('失败、未完成或结果无法解析时不展示缩略图', () => {
    expect(getToolImagePreview('GenerateImage', {}, generated, true)).toBeNull()
    expect(getToolImagePreview('Read', { file_path: '/a/b.png' }, undefined, false)).toBeNull()
    expect(getToolImagePreview('GenerateImage', {}, '接口认证失败', false)).toBeNull()
    expect(parseGeneratedImageResult(JSON.stringify({ path: '/a/b.txt' }))).toBeNull()
  })

  test('主行摘要显示尺寸、重生序号与未自检', () => {
    expect(getGeneratedImageSummary(generated)).toBe('1024×576 · 第 2 张')
    expect(getToolResultSummary('GenerateImage', JSON.stringify({ path: '/a.png', width: 8, height: 8, attempt: 1, review: 'unavailable' }))).toBe('8×8 · 未自检')
    expect(getToolResultSummary('GenerateImage', 'x', true)).toBe('失败')
  })

  test('短语区分生成、重生与查看', () => {
    expect(getToolPhrase('GenerateImage', { prompt: '海边', filename: 'scene-01' }).label).toBe('生成图片 scene-01')
    expect(getToolPhrase('GenerateImage', { prompt: '海边', retryOf: '/a.png' }).label).toBe('重新生成图片 海边')
    expect(getToolPhrase('GenerateImage', {}).loadingLabel).toBe('正在生成图片...')
    expect(getToolPhrase('Read', { file_path: 'C:\\x\\image.png' }).label).toBe('查看图片 image.png')
    expect(getToolPhrase('Read', { file_path: '/x/a.ts' }).label).toBe('读取 a.ts')
    expect(getToolPhrase('VisionRelay', { imagePath: '/x/shot.png' }).label).toBe('视觉助手查看 shot.png')
  })
})
