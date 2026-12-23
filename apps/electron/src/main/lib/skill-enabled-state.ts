/** 来源内的启用状态独立保存；不移动或改写用户的 Skill。 */
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeTextFileAtomic } from './safe-file'

interface SkillEnabledState {
  version: 1
  disabled: string[]
}
const STATE_NAME = '.mirage-enabled.json'
const VALID_SKILL_SLUG = /^[^./\\][^/\\]*$/

function statePath(skillsDir: string): string {
  if (lstatSync(skillsDir).isSymbolicLink() || lstatSync(dirname(skillsDir)).isSymbolicLink()) {
    throw new Error('不能通过链接修改技能状态')
  }
  const path = join(skillsDir, STATE_NAME)
  if (existsSync(path)) {
    const info = lstatSync(path)
    if (!info.isFile() || info.isSymbolicLink() || info.nlink > 1 || info.size > 1024 * 1024) {
      throw new Error('技能状态必须是独立的普通文件')
    }
  }
  return path
}

export function getDisabledSkillSlugs(skillsDir: string): Set<string> {
  if (!existsSync(skillsDir)) return new Set()
  const path = statePath(skillsDir)
  if (!existsSync(path)) return new Set()
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1
    || !('disabled' in value) || !Array.isArray(value.disabled)
    || !value.disabled.every((slug: unknown) => typeof slug === 'string' && VALID_SKILL_SLUG.test(slug))) {
    throw new Error('技能状态文件无效，请检查后重试')
  }
  return new Set(value.disabled as string[])
}

export function setSkillEnabledInDirectory(skillsDir: string, slug: string, enabled: boolean, expectedEnabled?: boolean): void {
  if (typeof slug !== 'string' || !VALID_SKILL_SLUG.test(slug) || typeof enabled !== 'boolean') {
    throw new Error('无效的技能状态请求')
  }
  const path = statePath(skillsDir)
  const skill = join(skillsDir, slug)
  if (!existsSync(skill) || lstatSync(skill).isSymbolicLink() || !lstatSync(skill).isDirectory()
    || !existsSync(join(skill, 'SKILL.md'))) throw new Error('当前来源没有这个技能')
  const disabled = getDisabledSkillSlugs(skillsDir)
  if (expectedEnabled !== undefined && expectedEnabled !== !disabled.has(slug)) throw new Error('技能状态已被其他操作修改，请刷新后重试')
  if (enabled) disabled.delete(slug)
  else disabled.add(slug)
  const state: SkillEnabledState = { version: 1, disabled: [...disabled].sort() }
  writeTextFileAtomic(path, JSON.stringify(state, null, 2) + '\n')
}
