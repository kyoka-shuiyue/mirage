import { randomInt, randomUUID } from 'node:crypto'
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, extname, resolve, sep } from 'node:path'

interface PreviewGrant {
  root: string
  file: string | null
  touchedAt: number
}

const PREVIEW_GRANT_TTL_MS = 3_600_000

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.map': 'application/json; charset=utf-8',
}

/** 仅提供已授权网页及静态资源，不执行服务端代码，也不提供目录列表。 */
export class BrowserPreviewHttpServer {
  private readonly grants = new Map<string, PreviewGrant>()
  private readonly keys = new Map<string, string>()
  private server: Server | null = null
  private starting: Promise<string> | null = null
  private origin = ''

  private async start(): Promise<string> {
    if (this.origin) return this.origin
    if (this.starting) return this.starting
    this.starting = new Promise<string>((resolveStart, reject) => {
      // 部分 Windows 环境的动态端口包含浏览器禁用的 6665–6669 等端口。
      // 从高位动态端口直接绑定，遇到占用或系统保留再重试，避免探测与真正绑定之间的竞争。
      const listen = (attemptsLeft: number): void => {
        const server = createServer((request, response) => {
          void this.serve(request, response).catch(() => {
            if (!response.headersSent) response.writeHead(404)
            response.end()
          })
        })
        const onError = (error: NodeJS.ErrnoException): void => {
          if (attemptsLeft > 1 && (error.code === 'EADDRINUSE' || error.code === 'EACCES')) {
            listen(attemptsLeft - 1)
          } else reject(error)
        }
        server.once('error', onError)
        server.listen(randomInt(49152, 65536), '127.0.0.1', () => {
          server.removeListener('error', onError)
          const address = server.address()
          if (!address || typeof address === 'string') {
            server.close()
            reject(new Error('无法启动本地网页预览'))
            return
          }
          this.server = server
          this.origin = `http://127.0.0.1:${address.port}`
          server.unref()
          resolveStart(this.origin)
        })
      }
      listen(6)
    }).finally(() => { this.starting = null })
    return this.starting
  }

  async register(filePath: string, allowSiblingAssets = true): Promise<string> {
    const file = await realpath(filePath)
    if (!(await stat(file)).isFile()) throw new Error('预览目标不是文件')
    const root = dirname(file)
    const key = `${allowSiblingAssets ? 'directory' : 'file'}:${allowSiblingAssets ? root : file}`
    const now = Date.now()
    for (const [token, grant] of this.grants) {
      if (now - grant.touchedAt > PREVIEW_GRANT_TTL_MS) this.grants.delete(token)
    }
    for (const [previousKey, token] of this.keys) if (!this.grants.has(token)) this.keys.delete(previousKey)
    const token = this.keys.get(key) ?? randomUUID()
    if (!this.grants.has(token) && this.grants.size >= 500) throw new Error('本地预览数量已达上限，请关闭不再使用的预览后重试')
    this.grants.set(token, { root, file: allowSiblingAssets ? null : file, touchedAt: now })
    this.keys.set(key, token)
    return `${await this.start()}/${token}/${encodeURIComponent(basename(file))}`
  }

  owns(url: string): boolean {
    try {
      const value = new URL(url)
      return value.origin === this.origin && this.grants.has(value.pathname.split('/')[1] ?? '')
    } catch { return false }
  }

  /** 操作已打开的画布时只核对原文件授权，不续期，也不为失效预览重新签发地址。 */
  matchesPreviewFile(url: string, file: string): boolean {
    try {
      const value = new URL(url)
      if (value.origin !== this.origin || value.username || value.password || !/\.html?$/i.test(file)) return false
      const token = value.pathname.split('/')[1] ?? ''
      const grant = this.grants.get(token)
      return !!grant && Date.now() - grant.touchedAt <= PREVIEW_GRANT_TTL_MS
        && grant.root === dirname(file) && (!grant.file || file === grant.file)
        && value.pathname === `/${token}/${encodeURIComponent(basename(file))}`
    } catch { return false }
  }

  private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.headers.host !== new URL(this.origin).host) { response.writeHead(403).end(); return }
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405, { Allow: 'GET, HEAD' }).end(); return }
    const url = new URL(request.url ?? '/', this.origin)
    const [, token, ...parts] = url.pathname.split('/')
    const grant = this.grants.get(token ?? '')
    if (!grant || Date.now() - grant.touchedAt > PREVIEW_GRANT_TTL_MS) { response.writeHead(404).end(); return }
    const relativePath = decodeURIComponent(parts.join('/'))
    if (!relativePath || relativePath.includes('\0') || relativePath.split(/[\\/]/).some(part => part.startsWith('.'))) { response.writeHead(403).end(); return }
    const target = await realpath(resolve(grant.root, relativePath))
    if (target !== grant.root && !target.startsWith(grant.root.endsWith(sep) ? grant.root : grant.root + sep)) { response.writeHead(403).end(); return }
    if (grant.file && target !== grant.file) { response.writeHead(403).end(); return }
    const mime = MIME[extname(target).toLowerCase()]
    if (!mime || !(await stat(target)).isFile()) { response.writeHead(404).end(); return }
    grant.touchedAt = Date.now()
    const data = await readFile(target)
    response.writeHead(200, { 'Content-Type': mime, 'Content-Length': data.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' })
    response.end(request.method === 'HEAD' ? undefined : data)
  }

  async close(): Promise<void> {
    if (this.starting) await this.starting
    const server = this.server
    this.server = null
    this.origin = ''
    this.grants.clear()
    this.keys.clear()
    if (server) {
      await new Promise<void>((resolveClose, reject) => {
        server.close(error => {
          // Bun 在最后一条连接关闭后可能先结束监听；重复关闭仍应幂等。
          if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') reject(error)
          else resolveClose()
        })
        server.closeAllConnections()
      })
    }
  }
}

export const browserPreviewHttpServer = new BrowserPreviewHttpServer()
