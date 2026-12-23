import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DefaultResourceLoader, formatSkillsForPrompt, SettingsManager } from '@earendil-works/pi-coding-agent'
import { createPromaManagedResourceLoaderOptions } from './pi-resource-loader-overrides'
import { parseSkillVersion } from '../config-paths'

test('Given 同目录含关闭技能及环境技能 When 只传生效 SKILL.md Then Pi 仅加载精确清单，重新加载后不会恢复关闭项', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mirage-pi-skills-'))
  try {
    const first = join(root, 'skills', 'first', 'SKILL.md')
    for (const [folder, name] of [['skills/first', 'first'], ['skills/disabled', 'disabled'], ['.pi/skills/ambient', 'ambient']]) {
      const dir = join(root, folder!)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: test skill\n---\n# fixture`)
    }
    const create = (paths: string[]) => new DefaultResourceLoader({
      cwd: root, agentDir: join(root, 'isolated-agent'), settingsManager: SettingsManager.inMemory(),
      ...createPromaManagedResourceLoaderOptions(), additionalSkillPaths: paths,
    })
    const enabled = create([first])
    await enabled.reload()
    expect(enabled.getSkills().skills.map((skill) => skill.name)).toEqual(['first'])
    const disabled = create([])
    await disabled.reload()
    expect(disabled.getSkills().skills).toEqual([])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('Mirage 模式技能在 Pi 可按名引用，普通提示只列主动发现的协作技能', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mirage-pi-mode-skills-'))
  try {
    const names = ['agent-collaboration', 'fusion', 'persistent', 'ultra']
    const loader = new DefaultResourceLoader({
      cwd: root, agentDir: join(root, 'isolated-agent'), settingsManager: SettingsManager.inMemory(),
      ...createPromaManagedResourceLoaderOptions(),
      additionalSkillPaths: names.map(name => join(import.meta.dir, '../../../../default-skills', name, 'SKILL.md')),
    })
    await loader.reload()
    const { skills, diagnostics } = loader.getSkills()
    expect(diagnostics).toEqual([])
    expect(skills.map(skill => skill.name).sort()).toEqual(names)
    const listing = formatSkillsForPrompt(skills)
    expect(listing).toContain('<name>agent-collaboration</name>')
    for (const name of names.slice(1)) expect(listing).not.toContain('<name>' + name + '</name>')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('内置文档能力升级后，Pi 能发现四项入口，原版许可和引用的脚本随包可读', async () => {
  const names = ['docx', 'pdf', 'pptx', 'xlsx']
  const root = mkdtempSync(join(tmpdir(), 'mirage-document-skills-'))
  try {
    const paths = names.map(name => join(import.meta.dir, '../../../../default-skills', name))
    const loader = new DefaultResourceLoader({
      cwd: root, agentDir: join(root, 'isolated-agent'), settingsManager: SettingsManager.inMemory(),
      ...createPromaManagedResourceLoaderOptions(),
      additionalSkillPaths: paths.map(dir => join(dir, 'SKILL.md')),
    })
    await loader.reload()
    const { skills, diagnostics } = loader.getSkills()
    expect(diagnostics).toEqual([])
    expect(skills.map(skill => skill.name).sort()).toEqual(names)
    for (const dir of paths) {
      const text = readFileSync(join(dir, 'SKILL.md'), 'utf8')
      const version = parseSkillVersion(dir)
      expect(version).toMatch(/^\d+\.\d+\.\d+$/)
      expect(version).not.toBe('0.0.0')
      expect(text).toContain('license: Complete terms in LICENSE.txt')
      expect(readFileSync(join(dir, 'LICENSE.txt'), 'utf8')).toMatch(/Apache License\s+Version 2\.0/)
      const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).map(file => file.toString().replaceAll('\\', '/'))
      // 实际文件名逐字比对，Windows 下也能发现 Linux 区分大小写导致的断链。
      for (const [file] of text.matchAll(/\b(?:scripts\/[\w/-]+\.py|(?:forms|reference)\.md)\b/gi)) {
        expect(files).toContain(file)
      }
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
})
