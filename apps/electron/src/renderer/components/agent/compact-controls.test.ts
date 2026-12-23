import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const agent = readFileSync(join(import.meta.dir, 'ChatModeSelector.tsx'), 'utf-8')
const skills = readFileSync(join(import.meta.dir, '../agent-skills/AgentSkillsView.tsx'), 'utf-8')

test('三种对话模式收进一个显示当前模式的菜单，仍调用原切换逻辑', () => {
  expect(agent).toContain('<DropdownMenuTrigger asChild>')
  expect(agent).toContain('<DropdownMenuItem')
  expect(agent).toContain('PROMA_CHAT_MODE_ORDER.map')
  expect(agent).toContain('selectMode(value)')
  expect(agent).toContain('inline-flex h-8 min-w-max w-auto shrink-0 flex-row items-center')
  expect(agent).toContain('whitespace-nowrap')
  expect(agent).not.toContain('role="group"')
})

test('Skills 顶栏显示技能参与详情，排行与复杂配置来源不再占据主页面', () => {
  expect(skills).toContain('查看技能参与详情')
  expect(skills).toContain('<SkillUsageLeaderboard')
  expect(skills.slice(skills.indexOf('function SkillsTab('))).not.toContain('<SkillUsageLeaderboard')
  expect(skills).not.toContain('AI 分类')
  expect(skills).not.toContain('<SkillLayerPanel')
  expect(skills).not.toContain('<McpLayerPanel')
})

test('全局与当前项目技能依次显示，详情不误用工作区的写入开关', () => {
  const hook = readFileSync(join(import.meta.dir, '../agent-skills/useAgentSkillsData.ts'), 'utf-8')
  expect(hook).toContain('getLayeredSkills(workspaceSlug)')
  expect(hook).toContain("group.scope === 'global'")
  expect(hook).toContain("group.scope === 'project'")
  expect(skills).toContain("(['global', 'project'] as const).map")
  const card = skills.slice(skills.indexOf("(['global', 'project'] as const).map"), skills.indexOf('{customSkills.length > 0 && ('))
  expect(card).toContain('onOpenLayered(scope, skill.slug)')
  expect(card).toContain('<SkillCard')
  expect(card).toContain('onToggleLayered')
  expect(hook).toContain('setLayeredSkillEnabled')
  expect(skills.indexOf('title="Mirage 内置"')).toBeGreaterThan(skills.indexOf("(['global', 'project'] as const).map"))
})
