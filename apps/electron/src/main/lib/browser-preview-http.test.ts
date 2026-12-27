import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { BrowserPreviewHttpServer } from './browser-preview-http'

describe('授权 HTTP 网页预览', () => {
  let directory: string
  let server: BrowserPreviewHttpServer
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'mirage-preview-test-'))
    server = new BrowserPreviewHttpServer()
    await writeFile(join(directory, 'index.html'), '<h1>Mirage</h1><script src="app.js"></script>')
    await writeFile(join(directory, 'app.js'), 'document.title = "预览"')
    await writeFile(join(directory, '.env'), 'PRIVATE=hidden')
  })
  afterEach(async () => {
    await server.close()
    if (dirname(directory) !== tmpdir() || !basename(directory).startsWith('mirage-preview-test-')) throw new Error('拒绝清理范围外目录')
    await rm(directory, { recursive: true, force: true })
  })
  test('给定已授权网页，提供 HTTP 地址并加载相对脚本；再次打开保持同一地址', async () => {
    const url = await server.register(join(directory, 'index.html'))
    expect(url).toStartWith('http://127.0.0.1:')
    expect(await (await fetch(url)).text()).toContain('<h1>Mirage</h1>')
    expect(await (await fetch(new URL('app.js', url))).text()).toBe(await readFile(join(directory, 'app.js'), 'utf8'))
    expect(await server.register(join(directory, 'index.html'))).toBe(url)
    expect(server.owns(url)).toBe(true)
    expect(server.owns('https://example.com')).toBe(false)
    expect((await fetch(url)).headers.get('referrer-policy')).toBe('no-referrer')
  })
  test('并发打开网页共用一个高位回环监听，关闭重开仍可在浏览器读取', async () => {
    for (let i = 0; i < 4; i++) {
      const urls = await Promise.all(Array.from({ length: 6 }, () => server.register(join(directory, 'index.html'))))
      expect(new Set(urls).size).toBe(1)
      const url = new URL(urls[0]!)
      expect(url.hostname).toBe('127.0.0.1')
      expect(Number(url.port)).toBeGreaterThanOrEqual(49152)
      expect(Number(url.port)).toBeLessThan(65536)
      expect((await fetch(url)).status).toBe(200)
      await server.close()
      expect(server.owns(url.href)).toBe(false)
    }
  })
  test('给定单文件授权，不开放同目录其他文件', async () => {
    const url = await server.register(join(directory, 'index.html'), false)
    expect((await fetch(url)).status).toBe(200)
    expect((await fetch(new URL('app.js', url))).status).toBe(403)
  })
  test('给定有效预览，画布只匹配授权 HTML 文件，核验不为过期授权续期', async () => {
    const file = await realpath(join(directory, 'index.html'))
    const now = Date.now()
    const clock = spyOn(Date, 'now').mockReturnValue(now)
    try {
      const url = await server.register(file)
      expect(server.matchesPreviewFile(url, file)).toBe(true)
      expect(server.matchesPreviewFile('https://example.com/', file)).toBe(false)
      expect(server.matchesPreviewFile(new URL('other.html', url).href, file)).toBe(false)
      expect(server.matchesPreviewFile(new URL('app.js', url).href, join(directory, 'app.js'))).toBe(false)
      expect(server.matchesPreviewFile(url, join(directory, 'other.html'))).toBe(false)
      expect(server.matchesPreviewFile(url, join(directory, 'other', 'index.html'))).toBe(false)
      clock.mockReturnValue(now + 3_600_000)
      expect(server.matchesPreviewFile(url, file)).toBe(true)
      clock.mockReturnValue(now + 3_600_001)
      expect(server.matchesPreviewFile(url, file)).toBe(false)
    } finally { clock.mockRestore() }
  })
  test('给定关闭后重新打开，撤销旧 URL 且可重新提供网页；重复关闭保持幂等', async () => {
    const old = await server.register(join(directory, 'index.html'))
    await server.close()
    await server.close()
    expect(server.owns(old)).toBe(false)
    const url = await server.register(join(directory, 'index.html'))
    expect(url).not.toBe(old)
    expect((await fetch(url, { method: 'HEAD' })).status).toBe(200)
    expect(await (await fetch(url, { method: 'HEAD' })).text()).toBe('')
  })
  test('拒绝未知 token、隐藏文件、写请求与伪造 Host', async () => {
    const url = await server.register(join(directory, 'index.html'))
    expect((await fetch(new URL('/unknown/index.html', url))).status).toBe(404)
    expect((await fetch(new URL('.env', url))).status).toBe(403)
    expect((await fetch(url, { method: 'POST', body: 'change' })).status).toBe(405)
    expect((await fetch(url, { headers: { host: 'untrusted.example' } })).status).toBe(403)
    expect(await readFile(join(directory, 'index.html'), 'utf8')).toContain('<h1>Mirage</h1>')
  })
  test('拒绝通过目录链接读取授权根之外的资源', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'mirage-preview-test-'))
    try {
      await writeFile(join(outside, 'private.js'), 'secret')
      await symlink(outside, join(directory, 'escape'), process.platform === 'win32' ? 'junction' : 'dir')
      const url = await server.register(join(directory, 'index.html'))
      expect((await fetch(new URL('escape/private.js', url))).status).toBe(403)
    } finally {
      if (dirname(outside) !== tmpdir() || !basename(outside).startsWith('mirage-preview-test-')) throw new Error('拒绝清理范围外目录')
      await rm(outside, { recursive: true, force: true })
    }
  })
})
