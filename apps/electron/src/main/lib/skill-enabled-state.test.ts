import { afterEach, describe, expect, test } from 'bun:test'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getDisabledSkillSlugs, setSkillEnabledInDirectory } from './skill-enabled-state'

const roots: string[] = []
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'mirage-skill-toggle-'))
  roots.push(root)
  mkdirSync(join(root, 'alpha'))
  mkdirSync(join(root, 'beta'))
  writeFileSync(join(root, 'alpha', 'SKILL.md'), '# original')
  writeFileSync(join(root, 'beta', 'SKILL.md'), '# beta')
  return root
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

describe('来源内的技能开关', () => {
  test('Given 默认启用 When 关闭后重新读取及恢复 Then 状态持久化且正文不变', () => {
    const root = fixture()
    expect(getDisabledSkillSlugs(root).size).toBe(0)
    setSkillEnabledInDirectory(root, 'alpha', false, true)
    expect([...getDisabledSkillSlugs(root)]).toEqual(['alpha'])
    expect(readFileSync(join(root, 'alpha', 'SKILL.md'), 'utf8')).toBe('# original')
    setSkillEnabledInDirectory(root, 'alpha', true, false)
    expect(getDisabledSkillSlugs(root).size).toBe(0)
  })
  test('Given 两个来源同名技能 When 修改一个来源 Then 另一个来源保持启用', () => {
    const global = fixture(), project = fixture()
    setSkillEnabledInDirectory(global, 'alpha', false)
    expect(getDisabledSkillSlugs(project).size).toBe(0)
  })
  test('Given 外部已修改状态 When 旧界面保存 Then 拒绝覆盖并保留其他技能状态', () => {
    const root = fixture()
    setSkillEnabledInDirectory(root, 'alpha', false)
    setSkillEnabledInDirectory(root, 'beta', false)
    expect(() => setSkillEnabledInDirectory(root, 'alpha', false, true)).toThrow('其他操作')
    expect([...getDisabledSkillSlugs(root)]).toEqual(['alpha', 'beta'])
  })
  test('Given 损坏文件或越界 slug When 读取或保存 Then 失败且不改写文件', () => {
    const root = fixture()
    writeFileSync(join(root, '.mirage-enabled.json'), '{broken')
    expect(() => getDisabledSkillSlugs(root)).toThrow()
    expect(() => setSkillEnabledInDirectory(root, 'alpha', false)).toThrow()
    expect(readFileSync(join(root, '.mirage-enabled.json'), 'utf8')).toBe('{broken')
    for (const slug of ['../alpha', 'a/b', 'a\\b', '', '.hidden']) {
      expect(() => setSkillEnabledInDirectory(root, slug, false)).toThrow()
    }
  })
  test('Given 状态文件为硬链接 When 保存 Then 不修改共享副本', () => {
    const root = fixture()
    const original = join(root, 'original.json')
    writeFileSync(original, '{"version":1,"disabled":[]}')
    linkSync(original, join(root, '.mirage-enabled.json'))
    expect(() => setSkillEnabledInDirectory(root, 'alpha', false)).toThrow('独立')
    expect(readFileSync(original, 'utf8')).toContain('"disabled":[]')
  })
  test('Given 技能目录是 junction When 保存 Then 拒绝链接', () => {
    const root = fixture()
    symlinkSync(join(root, 'alpha'), join(root, 'linked'), 'junction')
    expect(() => setSkillEnabledInDirectory(root, 'linked', false)).toThrow()
  })
})
