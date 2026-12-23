import { afterAll, expect, mock, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Only isolated temporary files; never touch the installed Mirage profile or real projects.
const home = mkdtempSync(join(tmpdir(), 'mirage-scoped-memory-'))
const project = join(home, 'bound-project')
const other = join(home, 'other-project')
mkdirSync(project)
mkdirSync(other)
mock.module('node:os', () => ({ homedir: () => home }))
mock.module('./config-paths', () => ({
  getConfigDirName: () => '.mirage-test',
  getProjectMemoryDir: (root: string) => join(root, '.proma', 'memory'),
}))
mock.module('./agent-workspace-manager', () => ({
  getAgentWorkspaceBySlug: (slug: string) => slug === 'bound' ? { slug, projectRootPath: project } : undefined,
}))
mock.module('./config-layer-resolver', () => ({ isUsableProjectRoot: (root: unknown) => root === project }))
const { listScopedKnowledge, readScopedKnowledge, writeScopedKnowledge, resolveScopedKnowledgeForReveal } = await import('./scoped-memory')
afterAll(() => rmSync(home, { recursive: true, force: true }))

test('global read creates nothing; explicit save creates only selected layer', () => {
  const config = join(home, '.mirage-test')
  expect(existsSync(config)).toBe(false)
  const groups = listScopedKnowledge('bound')
  expect(groups.map((g) => g.scope)).toEqual(['global', 'project'])
  expect(readScopedKnowledge('bound', 'global', 'memory', 'MEMORY.md')).toBe('')
  expect(existsSync(config)).toBe(false)
  writeScopedKnowledge('bound', 'global', 'memory', 'MEMORY.md', 'global note', '')
  expect(readFileSync(join(config, 'memory', 'MEMORY.md'), 'utf8')).toBe('global note')
  expect(existsSync(join(project, '.proma'))).toBe(false)
})

test('selected project only, legacy read-only, no migration', () => {
  const legacy = join(home, '.mirage-test', 'agent-workspaces', 'bound', 'memory')
  mkdirSync(legacy, { recursive: true })
  writeFileSync(join(legacy, 'MEMORY.md'), 'old note')
  mkdirSync(join(other, '.proma', 'memory'), { recursive: true })
  writeFileSync(join(other, '.proma', 'memory', 'PRIVATE.md'), 'other note')
  expect(listScopedKnowledge('bound').map((g) => g.scope)).toEqual(['global', 'project', 'legacy'])
  expect(readScopedKnowledge('bound', 'legacy', 'memory', 'MEMORY.md')).toBe('old note')
  expect(() => writeScopedKnowledge('bound', 'legacy', 'memory', 'MEMORY.md', 'overwrite', 'old note')).toThrow()
  expect(() => writeScopedKnowledge('bound', 'global', 'agents', 'AGENTS.md', 'rule', '')).toThrow()
  writeScopedKnowledge('bound', 'project', 'memory', 'MEMORY.md', 'project note', '')
  expect(readFileSync(join(project, '.proma', 'memory', 'MEMORY.md'), 'utf8')).toBe('project note')
  expect(readFileSync(join(legacy, 'MEMORY.md'), 'utf8')).toBe('old note')
  expect(resolveScopedKnowledgeForReveal('bound', 'legacy', 'memory', 'MEMORY.md')).toBe(join(legacy, 'MEMORY.md'))
  expect(() => resolveScopedKnowledgeForReveal('bound', 'project', 'memory', 'PRIVATE.md')).toThrow()
  expect(() => resolveScopedKnowledgeForReveal('bound', 'project', 'agents', 'AGENTS.md')).toThrow()
  expect(listScopedKnowledge('bound').flatMap((g) => g.files).map((f) => f.name)).not.toContain('PRIVATE.md')
})

test('disallows outside path, unexpected file, stale write and symlink escape', () => {
  expect(() => readScopedKnowledge('bound', 'project', 'memory', '../MEMORY.md')).toThrow()
  expect(() => readScopedKnowledge('bound', 'project', 'memory', 'PRIVATE.md')).toThrow()
  expect(() => writeScopedKnowledge('bound', 'project', 'memory', 'MEMORY.md', 'new', 'wrong original')).toThrow()
  expect(readScopedKnowledge('bound', 'project', 'memory', 'MEMORY.md')).toBe('project note')
  const link = join(project, '.proma', 'memory', 'escape.md')
  try {
    symlinkSync(join(other, '.proma', 'memory', 'PRIVATE.md'), link, 'file')
    expect(() => readScopedKnowledge('bound', 'project', 'memory', 'escape.md')).toThrow()
  } catch (error) {
    // Windows without symlink privileges may reject setup; no change to real files.
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'EPERM') throw error
  }
})
