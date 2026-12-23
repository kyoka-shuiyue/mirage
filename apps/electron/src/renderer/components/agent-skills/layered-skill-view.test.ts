import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const source = (name: string): string => readFileSync(join(import.meta.dir, name), 'utf8')

test('all Skill sources use the same card and full detail; scoped content stays read-only while its switch is available', () => {
  const view = source('AgentSkillsView.tsx')
  const card = source('SkillCard.tsx')
  const detail = source('SkillDetailView.tsx')
  expect(view).toContain('<SkillCard key={skill.slug} skill={skill} sourceScope={scope}')
  expect(view).toContain('return <SkillDetailView key={`${data.workspaceSlug}:${selectedSkillScope}')
  expect(card).toContain('disabled={!onToggle || toggling}')
  expect(view).toContain('onToggleLayered')
  expect(card).toContain('skill.shadowedBy')
  expect(detail).toContain('window.electronAPI.readLayeredSkillContent(workspaceSlug, sourceScope, skill.slug)')
  expect(detail).toContain('if (sourceScope || !contentRef.current')
  expect(detail).toContain('readOnly={Boolean(sourceScope)}')
  expect(detail).toContain('sourceScope={sourceScope}')
  expect(detail).toContain('<SkillFilesPanel')
})

test('resources use scoped read IPC and cannot call workspace write handlers in read-only view', () => {
  const panel = source('../settings/SkillFilesPanel.tsx')
  expect(panel).toContain('window.electronAPI.listLayeredSkillFiles(workspaceSlug, sourceScope, skillSlug)')
  expect(panel).toContain('window.electronAPI.readLayeredSkillFile(workspaceSlug, sourceScope, skillSlug, relativePath)')
  expect(panel).toContain('if (sourceScope || !fileContent')
  expect(panel).toContain('if (sourceScope || !creating) return')
  expect(panel).toContain('if (sourceScope) return')
  expect(panel).toContain('readOnly={Boolean(sourceScope)}')
})

test('layered memory reuses the original tree and Markdown editor without legacy writes', () => {
  const memory = source('ScopedMemoryTab.tsx')
  expect(memory).toContain('<MemoryTreeNode')
  expect(memory).toContain('<SettingsCard')
  expect(memory).toContain('<LiveMarkdownEditor')
  expect(memory).toContain('readOnly={readOnly || saving}')
  expect(memory).toContain('window.electronAPI.writeScopedKnowledge(')
  expect(memory).not.toContain('window.electronAPI.writeWorkspaceAutoMemoryFile(')
})
