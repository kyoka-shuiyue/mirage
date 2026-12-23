import { afterAll, expect, mock, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Entirely synthetic roots: never access the real profile or an actual project.
const home = mkdtempSync(join(tmpdir(), 'mirage-skill-browser-'))
const global = join(home, 'config', 'skills')
const project = join(home, 'selected')
const other = join(home, 'other')
const projectSkills = join(project, '.proma', 'skills')
for (const folder of [join(global, 'alpha', 'references'), join(projectSkills, 'alpha'), join(other, '.proma', 'skills', 'alpha')]) mkdirSync(folder, { recursive: true })
for (const root of [global, projectSkills, join(other, '.proma', 'skills')]) writeFileSync(join(root, 'alpha', 'SKILL.md'), `---\nname: ${root}\n---\n# body`)
writeFileSync(join(global, 'alpha', 'references', 'note.md'), '# global resource')
writeFileSync(join(projectSkills, 'alpha', 'notes.txt'), 'project resource')
writeFileSync(join(other, '.proma', 'skills', 'alpha', 'private.txt'), 'private')
mock.module('./agent-workspace-manager', () => ({
  getLayeredSkills: (slug: string) => slug === 'wrong-root'
    ? [{ scope: 'project', dir: join(other, '.proma', 'skills'), projectRoot: project, skills: [{ slug: 'alpha' }] }]
    : slug === 'selected' ? [
    { scope: 'global', dir: global, skills: [{ slug: 'alpha' }] },
    { scope: 'project', dir: projectSkills, projectRoot: project, skills: [{ slug: 'alpha' }] },
  ] : [],
}))
const { listLayeredSkillFiles, readLayeredSkillFile, readLayeredSkillContent, resolveLayeredSkillRoot, setLayeredSkillEnabled } = await import('./scoped-skill-files')
afterAll(() => rmSync(home, { recursive: true, force: true }))

test('Given 已绑定来源 When 开关同名技能 Then 只修改目标来源且拒绝其他项目', () => {
  setLayeredSkillEnabled('selected', 'project', 'alpha', false, true)
  expect(JSON.parse(readFileSync(join(projectSkills, '.mirage-enabled.json'), 'utf8')).disabled).toEqual(['alpha'])
  expect(() => setLayeredSkillEnabled('wrong-root', 'project', 'alpha', false, true)).toThrow()
  expect(() => setLayeredSkillEnabled('other', 'project', 'alpha', false, true)).toThrow()
  setLayeredSkillEnabled('selected', 'project', 'alpha', true, false)
})

test('same slug in two sources reads the correct files without modifying either', () => {
  expect(readLayeredSkillContent('selected', 'global', 'alpha')).toContain('name: ' + global)
  expect(readLayeredSkillContent('selected', 'project', 'alpha')).toContain('name: ' + projectSkills)
  expect(listLayeredSkillFiles('selected', 'global', 'alpha')[0]?.name).toBe('references')
  expect(listLayeredSkillFiles('selected', 'project', 'alpha')[0]?.name).toBe('notes.txt')
  expect(readLayeredSkillFile('selected', 'global', 'alpha', 'references/note.md').content).toBe('# global resource')
  expect(readLayeredSkillFile('selected', 'project', 'alpha', 'notes.txt').content).toBe('project resource')
  expect(readFileSync(join(projectSkills, 'alpha', 'notes.txt'), 'utf8')).toBe('project resource')
})

test('rejects unselected workspace, guessed skill, traversal, SKILL.md and other-project files', () => {
  expect(() => resolveLayeredSkillRoot('wrong-root', 'project', 'alpha')).toThrow()
  expect(() => listLayeredSkillFiles('other', 'project', 'alpha')).toThrow()
  expect(() => readLayeredSkillFile('selected', 'global', 'another', 'note.md')).toThrow()
  for (const path of ['../SKILL.md', 'SKILL.md', 'notes.txt/../../SKILL.md', 'references\\note.md', '']) {
    expect(() => readLayeredSkillFile('selected', 'global', 'alpha', path)).toThrow()
  }
  expect(() => readLayeredSkillFile('selected', 'project', 'alpha', 'private.txt')).toThrow()
  expect(() => resolveLayeredSkillRoot('selected', 'workspace' as 'project', 'alpha')).toThrow()
})

test('does not follow resource symlinks or reveal linked files in the tree', () => {
  const link = join(projectSkills, 'alpha', 'linked.txt')
  try {
    symlinkSync(join(other, '.proma', 'skills', 'alpha', 'private.txt'), link, 'file')
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'EPERM') return
    throw error
  }
  expect(listLayeredSkillFiles('selected', 'project', 'alpha').map((item) => item.name)).not.toContain('linked.txt')
  expect(() => readLayeredSkillFile('selected', 'project', 'alpha', 'linked.txt')).toThrow()
})
