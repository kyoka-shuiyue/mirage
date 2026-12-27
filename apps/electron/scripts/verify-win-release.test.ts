import { describe, expect, test } from 'bun:test'
import { verifyDelivery, verifyWorkspaceVersions } from './verify-win-release'
import { resolve } from 'node:path'

describe('Windows 同版交付', () => {
  const version = '0.19.41-mk.41'
  const file = { url: 'Mirage-Setup-' + version + '.exe', size: 37, sha512: 'fixture-digest' }
  const manifest = { version, path: file.url, sha512: file.sha512, files: [file] }
  const map = { files: [{ sizes: [17, 20], checksums: ['a', 'b'] }] }

  test('桌面、工作区与实际锁文件版本一致', () => {
    expect(verifyWorkspaceVersions(resolve(import.meta.dir, '../../..'))).toBeTruthy()
  })
  test('源码与包体、清单和差分块一致时通过', () => {
    expect(() => verifyDelivery(version, version, manifest, file, map)).not.toThrow()
  })
  test('旧包改名或旧清单混入时拒绝', () => {
    expect(() => verifyDelivery(version, '0.19.40-mk.40', manifest, file, map)).toThrow('包内版本')
    expect(() => verifyDelivery(version, version, { ...manifest, version: '0.19.40-mk.40' }, file, map)).toThrow('更新清单版本')
    expect(() => verifyDelivery(version, version, manifest, { ...file, url: 'old.exe' }, map)).toThrow('安装器文件名')
  })
  test('摘要或文件长度不符时拒绝', () => {
    expect(() => verifyDelivery(version, version, manifest, { ...file, sha512: 'bad' }, map)).toThrow('SHA-512')
    expect(() => verifyDelivery(version, version, { ...manifest, files: [{ ...file, size: 9 }] }, file, map)).toThrow('更新条目')
    expect(() => verifyDelivery(version, version, manifest, file, { files: [{ sizes: [15], checksums: ['a'] }] })).toThrow('差分清单大小')
  })
})
