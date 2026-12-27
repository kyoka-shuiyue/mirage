/** Windows 交付只以桌面 package.json 为准，不依赖安装目录或当前运行的应用。 */
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { gunzipSync } from 'node:zlib'
import { extractFile } from '@electron/asar'

interface ReleaseFile {
  url: string
  size: number
  sha512: string
}

interface UpdateManifest {
  version: string
  path: string
  sha512: string
  files: ReleaseFile[]
}

interface BlockMap {
  files: { sizes: number[], checksums: string[] }[]
}

const appDir = resolve(import.meta.dir, '..')
const repoDir = resolve(appDir, '../..')

export function verifyWorkspaceVersions(root: string): string {
  const read = (name: string): string => readFileSync(join(root, name), 'utf8')
  const version: string = JSON.parse(read('apps/electron/package.json')).version
  assert.match(version, /^\d+\.\d+\.\d+(?:-[\w.\-]+)?$/, '桌面版本无效')
  const lock = Bun.JSONC.parse(read('bun.lock')) as { workspaces: Record<string, {version?: string}> }
  assert.equal(lock.workspaces['apps/electron']?.version, version, '桌面版本与 bun.lock 不符')
  for (const [dir, workspace] of Object.entries(lock.workspaces)) {
    if (!dir || !/^(apps|packages)\/[\w-]+$/.test(dir)) continue
    assert.equal(workspace.version, JSON.parse(read(dir + '/package.json')).version, dir + ' 与 bun.lock 不符')
  }
  return version
}

export function verifyDelivery(version: string, packaged: string, update: UpdateManifest, file: ReleaseFile, map: BlockMap): void {
  assert.equal(packaged, version, '包内版本与桌面源码不符')
  assert.equal(update.version, version, '更新清单版本与桌面源码不符')
  assert.equal(file.url, `Mirage-Setup-${version}.exe`, '安装器文件名与版本不符')
  assert.equal(update.path, file.url, '更新清单路径与安装器不符')
  assert.equal(update.sha512, file.sha512, '安装器 SHA-512 不符')
  assert.equal(update.files.length, 1, '只支持 Windows x64 单包清单')
  const [entry] = update.files
  assert(entry && entry.url === file.url && entry.size === file.size && entry.sha512 === file.sha512, '更新条目的文件名、大小或校验值不符')
  assert.equal(map.files.length, 1, '差分清单文件数量不符')
  const [part] = map.files
  assert(part && part.sizes.length > 0 && part.sizes.length === part.checksums.length, '差分块数量不符')
  assert.equal(part.sizes.reduce((sum, size) => sum + size, 0), file.size, '差分清单大小与安装器不符')
}

function fileVersion(file: string): string {
  // 使用环境变量传路径，兼容空格、中文和单引号。
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '[System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:MIRAGE_VERSION_FILE).FileVersion'],
  { env: { ...process.env, MIRAGE_VERSION_FILE: file }, windowsHide: true, encoding: 'utf8' }).trim()
}

async function verify(): Promise<void> {
  const version = verifyWorkspaceVersions(repoDir)
  console.log('源码和锁文件版本一致', version)
  if (process.argv.includes('--source')) return
  const out = join(appDir, 'out')
  const unpacked = join(out, 'win-unpacked')
  const name = `Mirage Setup ${version}.exe`
  const exe = join(out, name)
  const size = statSync(exe).size
  const hash = createHash('sha512')
  for await (const data of createReadStream(exe)) hash.update(data)
  const archive = join(unpacked, 'resources/app.asar')
  const packaged = JSON.parse(extractFile(archive, 'package.json').toString('utf8'))
  assert.equal(packaged.name, '@proma/electron', '应用身份不符')
  const update = Bun.YAML.parse(readFileSync(join(out, 'latest.yml'), 'utf8')) as UpdateManifest
  const blockmap = JSON.parse(gunzipSync(readFileSync(exe + '.blockmap')).toString('utf8'))
  verifyDelivery(version, packaged.version, update, { url: name.replaceAll(' ', '-'), size, sha512: hash.digest('base64') }, blockmap)
  if (process.platform === 'win32') {
    assert.equal(fileVersion(exe), version, 'Windows 安装器版本不符')
    assert.equal(fileVersion(join(unpacked, 'Mirage.exe')), version, 'Windows 程序版本不符')
  }
  console.log('安装器、应用与更新清单校验通过', version, size, 'bytes')
}

if (import.meta.main) await verify()
