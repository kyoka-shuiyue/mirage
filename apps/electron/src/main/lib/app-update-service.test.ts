import { describe, expect, test } from 'bun:test'
import type { AppUpdateState } from '@proma/shared'
import { AppUpdateService, isMirageRelease, type ReleaseInfo } from './app-update-service'

const version = '0.19.125-mk.125'
const release: ReleaseInfo = {
  tag: 'v' + version, version,
  files: [{ url: 'Mirage-Setup-' + version + '.exe', sha512: 'A'.repeat(86) + '==' }],
}
const newer = { isUpdateAvailable: true, updateInfo: release }
const flush = () => new Promise<void>(resolve => setImmediate(resolve))

function fixture(overrides: Partial<ConstructorParameters<typeof AppUpdateService>[0]> = {}) {
  const states: AppUpdateState[] = []
  const calls = { checks: 0, downloads: 0, installs: 0, saved: [] as boolean[] }
  const updater = new AppUpdateService({
    supported: true, platform: 'win32', automatic: true,
    saveAutomatic: enabled => { calls.saved.push(enabled) },
    check: async () => { calls.checks++; return newer },
    download: async () => { calls.downloads++; return ['mirage.exe'] },
    install: () => { calls.installs++ },
    blocked: () => undefined,
    cancel: () => {},
    publish: state => { states.push(state) },
    ...overrides,
  })
  return { updater, calls, states, state: () => updater.request('status') }
}

describe('仅获取 Mirage 的公开正式版本', () => {
  test('支持本项目与正式版版本号，拒绝其他产品、外部路径、测试版、缺少校验信息或错配标签的清单', () => {
    expect(isMirageRelease(release, 'win32')).toBe(true)
    const stable = { version: '1.0.0', tag: 'v1.0.0', files: [{ ...release.files[0]!, url: 'Mirage Setup 1.0.0.exe' }] }
    expect(isMirageRelease(stable, 'win32')).toBe(true)
    for (const change of [
      { tag: 'v0.19.123' }, { tag: undefined }, { files: [] },
      { version: '1.0.1-beta', tag: 'v1.0.1-beta', files: [{ ...stable.files[0]!, url: 'Mirage-Setup-1.0.1-beta.exe' }] },
      { files: [{ ...stable.files[0]!, sha512: '' }] },
      ...['Proma-Setup-1.0.0.exe', '../Mirage-Setup-1.0.0.exe', 'https://example.org/Mirage-Setup-1.0.0.exe',
        'Mirage-Setup-1.0.1.exe', 'Mirage-1.0.0.zip'].map(url => ({ files: [{ ...stable.files[0]!, url }] })),
    ]) expect(isMirageRelease({ ...stable, ...change }, 'win32')).toBe(false)
    const zip = { ...stable, files: [{ ...stable.files[0]!, url: 'Mirage-1.0.0-arm64-mac.zip' }] }
    expect(isMirageRelease(zip, 'darwin')).toBe(true)
    expect(isMirageRelease(zip, 'linux')).toBe(false)
  })

  test('开发环境不发起请求，关闭自动获取后仅按手动操作下载', async () => {
    const dev = fixture({ supported: false })
    dev.updater.autoCheck()
    dev.updater.request('check')
    expect(dev.state().phase).toBe('unsupported')
    expect(dev.calls.checks).toBe(0)
    const { updater, calls, state } = fixture()
    updater.request('disable')
    updater.autoCheck()
    expect(calls.checks).toBe(0)
    expect(calls.saved).toEqual([false])
    updater.request('check')
    await flush()
    expect(state().phase).toBe('available')
    expect(calls.downloads).toBe(0)
    updater.request('download')
    await flush()
    expect(state().phase).toBe('ready')
    expect(calls.downloads).toBe(1)
    expect(calls.installs).toBe(0)
  })

  test('仓库未公开、无正式版、缺包、断网和已是最新版的反馈准确，均不下载', async () => {
    for (const [error, status] of [
      [{ statusCode: 404 }, { phase: 'unpublished' }],
      [{ code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' }, { phase: 'unpublished' }],
      [{ code: 'ERR_UPDATER_INVALID_RELEASE_FEED', message: 'GET /latest 404 Not Found' }, { phase: 'unpublished' }],
      [{ code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' }, { phase: 'error', reason: 'manifest' }],
      [{ statusCode: 403 }, { phase: 'error', reason: 'check' }],
      [new Error('offline'), { phase: 'error', reason: 'check' }],
    ] as const) {
      const { updater, state, calls } = fixture({ check: async () => { throw error } })
      updater.autoCheck()
      await flush()
      expect(state()).toMatchObject(status)
      expect(calls.downloads).toBe(0)
    }
    const current = fixture({ check: async () => ({ ...newer, isUpdateAvailable: false }) })
    current.updater.autoCheck()
    await flush()
    expect(current.state().phase).toBe('current')
    expect(current.calls.downloads).toBe(0)
  })

  test('手动检查与自动检查只请求一次，检查期间关闭自动获取会阻止下载', async () => {
    const { calls, state, updater } = fixture()
    updater.autoCheck()
    updater.request('check')
    updater.request('disable')
    await flush()
    expect(calls.checks).toBe(1)
    expect(calls.downloads).toBe(0)
    expect(state().phase).toBe('available')
  })

  test('进度单调且校验前不到 100%，取消后不自动重试，可以手动重新检查', async () => {
    let stop: () => void = () => {}
    const { updater, calls, state, states } = fixture({
      download: () => new Promise<string[]>((_, reject) => { stop = () => reject(new Error('cancelled')) }),
      cancel: () => stop(),
    })
    updater.autoCheck()
    await flush()
    for (const n of [32.4, 12, 32.8, 100, Number.NaN]) updater.progress(n)
    expect(states.flatMap(s => s.phase === 'downloading' ? [s.percent] : [])).toEqual([0, 32, 99])
    updater.request('cancel')
    await flush()
    updater.autoCheck()
    expect(state().phase).toBe('cancelled')
    expect(calls.checks).toBe(1)
    updater.request('check')
    await flush()
    expect(calls.checks).toBe(2)
    updater.request('cancel')
    await flush()
  })

  test('下载校验失败不能安装，重试成功后任务或终端未结束时不会退出', async () => {
    let blocked: 'active' | 'terminal' | undefined = 'active'
    let attempts = 0
    const { updater, calls, state } = fixture({
      blocked: () => blocked,
      download: async () => {
        if (!attempts++) throw new Error('checksum mismatch')
        return ['package.exe']
      },
    })
    updater.autoCheck()
    await flush()
    expect(updater.request('install')).toMatchObject({ phase: 'error', reason: 'download' })
    updater.request('check')
    await flush()
    expect(updater.request('install')).toMatchObject({ phase: 'ready', blocked: 'active' })
    blocked = 'terminal'
    expect(updater.request('install')).toMatchObject({ phase: 'ready', blocked: 'terminal' })
    expect(calls.installs).toBe(0)
    blocked = undefined
    updater.request('install')
    updater.request('install')
    expect(calls.installs).toBe(1)
    updater.installFailed()
    expect(state()).toMatchObject({ phase: 'error', reason: 'install' })
  })
})
