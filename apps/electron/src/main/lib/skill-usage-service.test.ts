/**
 * Skill 调用排行统计的验收测试（本地改版）
 *
 * 最关键的性质是"重扫是替换不是累加"：会话被追加后重新扫描，老行不能被再算一遍，
 * 否则排行榜数字会随打开次数虚增。
 */

import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'

type Usage = typeof import('./skill-usage-service')
type Paths = typeof import('./config-paths')

let usage: Usage
let paths: Paths
let tempHome: string
const originalHome = process.env.HOME
const originalPromaDev = process.env.PROMA_DEV

mock.module('electron', () => ({
  app: {
    isPackaged: true,
    getPath: () => join(process.env.HOME ?? tempHome, 'AppData'),
  },
  BrowserWindow: class {},
  clipboard: {},
  dialog: {},
  nativeImage: { createFromPath: () => ({}) },
  nativeTheme: {},
  powerMonitor: {},
  powerSaveBlocker: {},
  screen: {},
  shell: {},
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString('utf-8'),
  },
}))

mock.module('node:os', () => ({
  ...os,
  homedir: () => tempHome,
}))

const sessionFile = (name: string): string => join(paths.getAgentSessionsDir(), `${name}.jsonl`)

/** 一条带 skill_activations 的 user 消息 */
const userLine = (...slugs: string[]): string =>
  `${JSON.stringify({ type: 'user', skill_activations: slugs.map((slug) => ({ slug })) })}\n`

function writeSession(name: string, lines: string[]): void {
  writeFileSync(sessionFile(name), lines.join(''), 'utf-8')
}

beforeAll(async () => {
  tempHome = mkdtempSync(join(os.tmpdir(), 'proma-skill-usage-'))
  process.env.HOME = tempHome
  process.env.PROMA_DEV = '0'
  paths = await import('./config-paths')
  usage = await import('./skill-usage-service')
  mkdirSync(paths.getAgentSessionsDir(), { recursive: true })
})

afterAll(() => {
  rmSync(tempHome, { recursive: true, force: true })
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  if (originalPromaDev === undefined) delete process.env.PROMA_DEV
  else process.env.PROMA_DEV = originalPromaDev
})

describe('Skill 调用排行', () => {
  test('Given 两个会话文件 When 首次扫描 Then 次数跨文件汇总并按次数降序', () => {
    writeSession('a', [userLine('hot-skill'), userLine('hot-skill', 'cold-skill')])
    writeSession('b', [userLine('hot-skill')])
    const ranking = usage.getSkillUsageRanking(10)
    expect(ranking.map((item) => [item.slug, item.count])).toEqual([
      ['hot-skill', 3],
      ['cold-skill', 1],
    ])
    expect(ranking[0]?.rank).toBe(1)
    expect(ranking[0]?.sharePercent).toBe(75)
    expect(usage.getSkillUsageTotal()).toBe(4)
  })

  test('Given 会话被追加 When 再次扫描 Then 该会话按新内容替换而不是累加', () => {
    const before = usage.getSkillUsageRanking(10).find((item) => item.slug === 'hot-skill')?.count
    appendFileSync(sessionFile('a'), userLine('hot-skill'))
    const after = usage.getSkillUsageRanking(10).find((item) => item.slug === 'hot-skill')?.count
    expect(after).toBe((before ?? 0) + 1)
    // 连续多次读取不应继续虚增
    expect(usage.getSkillUsageRanking(10).find((item) => item.slug === 'hot-skill')?.count).toBe(after)
    expect(usage.getSkillUsageTotal()).toBe(5)
  })

  test('Given 同一轮里同一 skill 出现两次 When 统计 Then 只算一次', () => {
    writeSession('dedup', [userLine('twice', 'twice')])
    const entry = usage.getSkillUsageRanking(20).find((item) => item.slug === 'twice')
    expect(entry?.count).toBe(1)
  })

  test('Given 非 user/result 类型或坏行 When 统计 Then 忽略而不让整次扫描失败', () => {
    writeFileSync(
      sessionFile('noisy'),
      `${JSON.stringify({ type: 'assistant', skill_activations: [{ slug: 'should-not-count' }] })}\n{坏掉的 json\n\n${userLine('noisy-ok')}`,
      'utf-8',
    )
    const ranking = usage.getSkillUsageRanking(50)
    expect(ranking.some((item) => item.slug === 'should-not-count')).toBe(false)
    expect(ranking.find((item) => item.slug === 'noisy-ok')?.count).toBe(1)
  })

  test('Given 会话被删除 When 重新扫描 Then 它的明细从总数里剔除', () => {
    const totalBefore = usage.getSkillUsageTotal()
    rmSync(sessionFile('b'), { force: true })
    expect(usage.getSkillUsageTotal()).toBeLessThan(totalBefore)
    expect(usage.getSkillUsageRanking(50).find((item) => item.slug === 'hot-skill')?.count).toBe(3)
  })

  test('Given limit 为 0 When 取排行 Then 返回空列表不抛错', () => {
    expect(usage.getSkillUsageRanking(0)).toEqual([])
  })
})
