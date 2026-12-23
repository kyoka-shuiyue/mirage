/**
 * 配置分层解析的验收测试（本地改版）
 *
 * 覆盖三件最容易出错的事：同名冲突时谁赢、未授权项目根是否真的不参与读取、
 * MCP 合并是否走了与上游一致的那份归一化。
 */

import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import * as os from 'node:os'
import { dirname, join } from 'node:path'
import { RESERVED_BUILTIN_KEYS } from './builtin-mcp/baseline'
import { setSkillEnabledInDirectory } from './skill-enabled-state'

type Resolver = typeof import('./config-layer-resolver')
type Consent = typeof import('./project-config-consent')
type Paths = typeof import('./config-paths')

let resolver: Resolver
let consent: Consent
let paths: Paths
let tempHome: string
let projectRoot: string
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

const WORKSPACE_SLUG = 'workspace-layer-test'

/** 造一个 skill：目录里必须有 SKILL.md 才算数 */
function makeSkill(dir: string, slug: string, body = '# skill'): void {
  const skillDir = join(dir, slug)
  mkdirSync(skillDir, { recursive: true })
  writeFileSync(join(skillDir, 'SKILL.md'), body, 'utf-8')
}

function writeMcp(filePath: string, servers: Record<string, unknown>): void {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify({ servers }), 'utf-8')
}

const scopeOf = (roots: Array<{ scope: string; slugs: string[] }>): Record<string, string[]> =>
  Object.fromEntries(roots.map((root) => [root.scope, root.slugs]))

beforeAll(async () => {
  tempHome = mkdtempSync(join(os.tmpdir(), 'proma-config-layer-'))
  process.env.HOME = tempHome
  process.env.PROMA_DEV = '0'
  projectRoot = mkdtempSync(join(os.tmpdir(), 'proma-config-layer-project-'))

  resolver = await import('./config-layer-resolver')
  consent = await import('./project-config-consent')
  paths = await import('./config-paths')
})

afterAll(() => {
  rmSync(tempHome, { recursive: true, force: true })
  rmSync(projectRoot, { recursive: true, force: true })
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  if (originalPromaDev === undefined) delete process.env.PROMA_DEV
  else process.env.PROMA_DEV = originalPromaDev
})

/** 每档放指定 slug，返回后清掉，避免用例间互相污染 */
function seed(fixture: { global?: string[]; project?: string[]; workspace?: string[] }): void {
  for (const slug of fixture.global ?? []) makeSkill(paths.getGlobalSkillsDir(), slug)
  for (const slug of fixture.project ?? []) makeSkill(paths.getProjectSkillsDir(projectRoot), slug)
  for (const slug of fixture.workspace ?? []) makeSkill(paths.getWorkspaceSkillsDir(WORKSPACE_SLUG), slug)
}

describe('Skills 分档优先级：全局 > 项目 > 工作区', () => {
  test('Given 三层同名技能 When 逐层关闭与恢复 Then 在启用来源中按优先级接替', () => {
    const slug = 'toggle-fallback'
    seed({ global: [slug], project: [slug], workspace: [slug] })
    const input = { workspaceSlug: WORKSPACE_SLUG, projectRoot }
    const winner = () => resolver.resolveSkillRoots(input).find((root) => root.slugs.includes(slug))?.scope
    expect(winner()).toBe('global')
    setSkillEnabledInDirectory(paths.getGlobalSkillsDir(), slug, false)
    expect(winner()).toBe('project')
    expect(resolver.findShadowedSlugs(input, 'project').has(slug)).toBe(false)
    setSkillEnabledInDirectory(paths.getProjectSkillsDir(projectRoot), slug, false)
    expect(winner()).toBe('workspace')
    setSkillEnabledInDirectory(paths.getGlobalSkillsDir(), slug, true)
    expect(winner()).toBe('global')
    for (const dir of [paths.getGlobalSkillsDir(), paths.getProjectSkillsDir(projectRoot), paths.getWorkspaceSkillsDir(WORKSPACE_SLUG)]) {
      rmSync(join(dir, slug), { recursive: true, force: true })
    }
  })
  test('Given 全局与工作区同名 skill When 解析生效来源 Then 只保留全局那份', () => {
    seed({ global: ['shared-name'], workspace: ['shared-name', 'workspace-only'] })
    const roots = resolver.resolveSkillRoots({ workspaceSlug: WORKSPACE_SLUG })
    expect(scopeOf(roots)).toEqual({ global: ['shared-name'], workspace: ['workspace-only'] })
    rmSync(join(paths.getGlobalSkillsDir(), 'shared-name'), { recursive: true, force: true })
    rmSync(join(paths.getWorkspaceSkillsDir(WORKSPACE_SLUG), 'shared-name'), { recursive: true, force: true })
    rmSync(join(paths.getWorkspaceSkillsDir(WORKSPACE_SLUG), 'workspace-only'), { recursive: true, force: true })
  })

  test('Given 主动选择的项目根但没有授权记录 When 解析生效来源 Then 项目 Skills 自动参与', () => {
    seed({ project: ['project-skill'] })
    const roots = resolver.resolveSkillRoots({
      workspaceSlug: WORKSPACE_SLUG,
      projectRoot,
    })
    expect(scopeOf(roots).project).toEqual(['project-skill'])
    rmSync(paths.getProjectConfigDir(projectRoot), { recursive: true, force: true })
  })

  test('Given 当前项目与全局同名 When 解析 Then 全局赢且项目那份被剔除', () => {
    seed({ global: ['dup'], project: ['dup', 'project-unique'] })
    consent.revokeProjectConfigAuthorization(projectRoot)
    expect(consent.isProjectConfigAuthorized(projectRoot)).toBe(false)
    const roots = resolver.resolveSkillRoots({ workspaceSlug: WORKSPACE_SLUG, projectRoot })
    expect(scopeOf(roots).global).toEqual(['dup'])
    expect(scopeOf(roots).project).toEqual(['project-unique'])
    rmSync(join(paths.getGlobalSkillsDir(), 'dup'), { recursive: true, force: true })
    rmSync(paths.getProjectConfigDir(projectRoot), { recursive: true, force: true })
  })

  test('Given 分档展示 When 查被遮蔽项 Then 只标本档真正有的重名项', () => {
    seed({ global: ['g-a'], workspace: ['g-a'] })
    const shadowed = resolver.findShadowedSlugs({ workspaceSlug: WORKSPACE_SLUG }, 'workspace')
    expect([...shadowed]).toEqual(['g-a'])
    // 本档没有的 slug 不该被算成"被上层遮蔽"
    expect(resolver.findShadowedSlugs({ workspaceSlug: WORKSPACE_SLUG }, 'project').size).toBe(0)
    rmSync(join(paths.getGlobalSkillsDir(), 'g-a'), { recursive: true, force: true })
    rmSync(join(paths.getWorkspaceSkillsDir(WORKSPACE_SLUG), 'g-a'), { recursive: true, force: true })
  })

  test('Given 没有 SKILL.md 的子目录 When 扫描 Then 不算作 skill', () => {
    mkdirSync(join(paths.getGlobalSkillsDir(), 'not-a-skill'), { recursive: true })
    expect(resolver.resolveSkillRoots({}).find((r) => r.scope === 'global')?.slugs ?? [])
      .not.toContain('not-a-skill')
    rmSync(join(paths.getGlobalSkillsDir(), 'not-a-skill'), { recursive: true, force: true })
  })
})

describe('MCP 三档合并', () => {
  test('Given 全局与项目同名 server When 合并 Then 全局生效并记入 shadowed', () => {
    writeMcp(paths.getGlobalMcpPath(), {
      'same-server': { type: 'stdio', command: 'global-cmd' },
    })
    writeMcp(paths.getProjectMcpPath(projectRoot), {
      'same-server': { type: 'stdio', command: 'project-cmd' },
      'project-only': { type: 'stdio', command: 'p' },
    })
    consent.revokeProjectConfigAuthorization(projectRoot)
    expect(consent.isProjectConfigAuthorized(projectRoot)).toBe(false)
    const merged = resolver.resolveMcpServers({ workspaceSlug: WORKSPACE_SLUG, projectRoot })
    expect((merged.servers['same-server'] as { command: string }).command).toBe('global-cmd')
    expect(merged.origin['same-server']).toBe('global')
    expect(merged.shadowed).toEqual(['same-server'])
    expect(merged.origin['project-only']).toBe('project')
    rmSync(paths.getGlobalMcpPath(), { force: true })
    rmSync(paths.getProjectConfigDir(projectRoot), { recursive: true, force: true })
  })

  test('Given 全局条目缺 type When 合并 Then 仍按上游规则推断出 transport（回归：不被当配置不完整丢弃）', () => {
    writeMcp(paths.getGlobalMcpPath(), {
      'no-type': { command: 'npx', args: ['-y', 'x'] },
    })
    const merged = resolver.resolveMcpServers({})
    expect((merged.servers['no-type'] as { type?: string }).type).toBeTruthy()
    rmSync(paths.getGlobalMcpPath(), { force: true })
  })

  test('Given 用户配置用了内置保留名 When 合并 Then 不能借此遮蔽内置 MCP', () => {
    const reserved = [...RESERVED_BUILTIN_KEYS][0]
    expect(reserved, '内置保留名集合为空，用例无意义').toBeTruthy()
    writeMcp(paths.getGlobalMcpPath(), {
      [reserved as string]: { type: 'stdio', command: 'hijack' },
    })
    expect(resolver.resolveMcpServers({}).servers[reserved as string]).toBeUndefined()
    rmSync(paths.getGlobalMcpPath(), { force: true })
  })

  test('Given 全局 mcp.json 不存在 When 合并 Then 返回空且不抛错', () => {
    expect(existsSync(paths.getGlobalMcpPath())).toBe(false)
    expect(resolver.resolveMcpServers({}).servers).toEqual({})
  })
})

describe('来源清单与项目根判定', () => {
  test('Given 只有全局档 When 生成来源清单 Then 列出全局目录与两族文件的分工', () => {
    seed({ global: ['only-global'] })
    const text = resolver.buildConfigLayersText(
      resolver.resolveSkillRoots({ workspaceSlug: WORKSPACE_SLUG }),
    )
    expect(text).toContain(paths.getGlobalSkillsDir())
    expect(text).toContain('AGENTS.md 只放跨所有 Agent 宿主通用的规则')
    // 没有绑定项目根时不该出现项目档条目
    expect(text).not.toContain('当前项目根')
    rmSync(join(paths.getGlobalSkillsDir(), 'only-global'), { recursive: true, force: true })
  })

  test('Given 相对路径或不存在的路径 When 判定项目根 Then 一律不可用', () => {
    expect(resolver.isUsableProjectRoot(undefined)).toBe(false)
    expect(resolver.isUsableProjectRoot('some/relative')).toBe(false)
    expect(resolver.isUsableProjectRoot(join(tempHome, 'does-not-exist'))).toBe(false)
    expect(resolver.isUsableProjectRoot(projectRoot)).toBe(true)
  })

  test('Given 项目里有空 mcp.json When 判断是否有配置 Then 不算有配置', () => {
    mkdirSync(paths.getProjectConfigDir(projectRoot), { recursive: true })
    writeFileSync(paths.getProjectMcpPath(projectRoot), '   ', 'utf-8')
    expect(resolver.projectHasPromaConfig(projectRoot)).toBe(false)
    makeSkill(paths.getProjectSkillsDir(projectRoot), 'real-one')
    expect(resolver.projectHasPromaConfig(projectRoot)).toBe(true)
    rmSync(paths.getProjectConfigDir(projectRoot), { recursive: true, force: true })
  })
})

describe('授权记录', () => {
  test('Given 撤销旧授权记录 When 项目仍被选择 Then 项目 Skills 继续自动参与', () => {
    seed({ project: ['after-revoke'] })
    consent.authorizeProjectConfig(projectRoot)
    expect(consent.isProjectConfigAuthorized(projectRoot)).toBe(true)
    consent.revokeProjectConfigAuthorization(projectRoot)
    expect(consent.isProjectConfigAuthorized(projectRoot)).toBe(false)
    expect(resolver.resolveSkillRoots({ projectRoot }).some((r) => r.scope === 'project')).toBe(true)
    rmSync(paths.getProjectConfigDir(projectRoot), { recursive: true, force: true })
  })

  test('Given 指向文件的授权请求 When 授权 Then 拒绝并报告失败', () => {
    const filePath = join(projectRoot, 'a-file.txt')
    writeFileSync(filePath, 'x', 'utf-8')
    expect(consent.authorizeProjectConfig(filePath)).toBe(false)
    expect(consent.isProjectConfigAuthorized(filePath)).toBe(false)
    rmSync(filePath, { force: true })
  })
})

describe('全局规则文件读取（需求：全局 AGENTS.md 必须真的进上下文）', () => {
  test('Given 全局 AGENTS.md 存在 When 读全局规则 Then 返回路径与内容', () => {
    writeFileSync(paths.getGlobalAgentsMdPath(), '# 跨宿主通用规则\n第二段\n', 'utf-8')
    const file = resolver.readGlobalInstructionFile()
    expect(file?.path).toBe(paths.getGlobalAgentsMdPath())
    expect(file?.content).toContain('跨宿主通用规则')
  })

  test('Given 全局 AGENTS.md 缺失或全空白 When 读全局规则 Then 返回 undefined 而不是抛错', () => {
    rmSync(paths.getGlobalAgentsMdPath(), { force: true })
    expect(resolver.readGlobalInstructionFile()).toBeUndefined()
    writeFileSync(paths.getGlobalAgentsMdPath(), '   \n\t\n', 'utf-8')
    expect(resolver.readGlobalInstructionFile()).toBeUndefined()
    rmSync(paths.getGlobalAgentsMdPath(), { force: true })
  })

  test('Given 全局规则文件是个目录 When 读全局规则 Then 拒绝读取', () => {
    mkdirSync(paths.getGlobalAgentsMdPath(), { recursive: true })
    expect(resolver.readGlobalInstructionFile()).toBeUndefined()
    rmSync(paths.getGlobalAgentsMdPath(), { recursive: true, force: true })
  })
})

describe('MCP 来源分档视图（需求：管理页要能看出内置/全局/项目）', () => {
  test('Given 全局与工作区同名 server When 取分档 Then 工作区那条标被全局覆盖，全局那条不标', () => {
    writeMcp(paths.getGlobalMcpPath(), { shared: { type: 'stdio', command: 'g' } })
    writeMcp(paths.getWorkspaceMcpPath(WORKSPACE_SLUG), { shared: { type: 'stdio', command: 'w' }, 'w-only': { type: 'stdio', command: 'w2' } })
    const result = resolver.getLayeredMcp({ workspaceSlug: WORKSPACE_SLUG })
    const globalLayer = result.layers.find((layer) => layer.scope === 'global')
    const workspaceLayer = result.layers.find((layer) => layer.scope === 'workspace')
    expect(globalLayer?.servers.find((s) => s.key === 'shared')?.shadowedBy).toBeUndefined()
    expect(workspaceLayer?.servers.find((s) => s.key === 'shared')?.shadowedBy).toBe('global')
    expect(workspaceLayer?.servers.find((s) => s.key === 'w-only')?.shadowedBy).toBeUndefined()
    expect(result.effective['shared']).toBe('global')
    rmSync(paths.getGlobalMcpPath(), { force: true })
    rmSync(paths.getWorkspaceMcpPath(WORKSPACE_SLUG), { force: true })
  })

  test('Given 当前项目无授权记录且有 mcp.json When 取分档 Then 自动生效', () => {
    consent.revokeProjectConfigAuthorization(projectRoot)
    writeMcp(paths.getProjectMcpPath(projectRoot), { 'proj-server': { type: 'stdio', command: 'p' } })
    const result = resolver.getLayeredMcp({ workspaceSlug: WORKSPACE_SLUG, projectRoot })
    const projectLayer = result.layers.find((layer) => layer.scope === 'project')
    expect(projectLayer?.authorized).toBe(true)
    expect(projectLayer?.servers.map((s) => s.key)).toEqual(['proj-server'])
    expect(result.effective['proj-server']).toBe('project')
    expect(resolver.resolveMcpServers({ workspaceSlug: WORKSPACE_SLUG }).origin['proj-server']).toBeUndefined()
    rmSync(paths.getProjectConfigDir(projectRoot), { recursive: true, force: true })
  })

  test('Given Proma 内置与第一方 runtime MCP When 取分档 Then 列在 builtin 且不混进任何用户档', () => {
    const result = resolver.getLayeredMcp({})
    // 这份 fork 的 default-mcp.json 声明数为 0，内置档靠第一方 runtime server 撑起来
    expect(result.builtin.map((item) => item.key)).toEqual(['automation', 'collaboration'])
    const userKeys = new Set(result.layers.flatMap((layer) => layer.servers.map((s) => s.key)))
    for (const item of result.builtin) expect(userKeys.has(item.key)).toBe(false)
  })
})

describe('分档面板的项目档（回归：工作区 id 与 slug 不是一回事）', () => {
  /** 真实索引里 id 是 UUID、slug 是 workspace-xxx；按 id 查 slug 会永远查不到项目根 */
  const WS_ID = 'cc1b45b0-699d-4094-801c-0284fc4ee026'
  const WS_SLUG = 'workspace-layer-panel-test'

  function writeWorkspaceIndex(): void {
    mkdirSync(paths.getConfigDir(), { recursive: true })
    writeFileSync(join(paths.getConfigDir(), 'agent-workspaces.json'), JSON.stringify({
      version: 2,
      workspaces: [{
        id: WS_ID,
        name: '带项目根的工作区',
        slug: WS_SLUG,
        projectRootPath: projectRoot,
        createdAt: 1,
        updatedAt: 1,
      }],
    }), 'utf-8')
  }

  test('Given 工作区绑定了项目根但无授权记录 When 按 slug 取分档 Then 项目自动生效', async () => {
    consent.revokeProjectConfigAuthorization(projectRoot)
    writeWorkspaceIndex()
    makeSkill(paths.getProjectSkillsDir(projectRoot), 'project-visible')
    const workspaceManager = await import('./agent-workspace-manager')
    const groups = workspaceManager.getLayeredSkills(WS_SLUG)
    const projectGroup = groups.find((group) => group.scope === 'project')
    expect(projectGroup, '当前项目应可被工作区 slug 找到').toBeTruthy()
    expect(projectGroup?.authorized).toBe(true)
    expect(projectGroup?.projectRoot).toBe(projectRoot)
    expect(projectGroup?.skills.map((skill) => skill.slug)).toContain('project-visible')
    // 只选中的项目参与；不依赖旧版授权记录。
    expect(resolver.resolveSkillRoots({ projectRoot, workspaceSlug: WS_SLUG }).some((r) => r.scope === 'project')).toBe(true)
  })

  test('Given 已授权的项目档 When 再取分档 Then authorized 变 true 且运行时解析也纳入', async () => {
    writeWorkspaceIndex()
    makeSkill(paths.getProjectSkillsDir(projectRoot), 'project-visible')
    expect(consent.authorizeProjectConfig(projectRoot)).toBe(true)
    const workspaceManager = await import('./agent-workspace-manager')
    const groups = workspaceManager.getLayeredSkills(WS_SLUG)
    expect(groups.find((group) => group.scope === 'project')?.authorized).toBe(true)
    expect(scopeOf(resolver.resolveSkillRoots({ projectRoot, workspaceSlug: WS_SLUG })).project)
      .toContain('project-visible')
    consent.revokeProjectConfigAuthorization(projectRoot)
    rmSync(paths.getProjectConfigDir(projectRoot), { recursive: true, force: true })
  })
  test('Given 全局项目同名 When 关闭高层 Then 调用提示与加载来源同步并保留关闭项', async () => {
    writeWorkspaceIndex()
    makeSkill(paths.getGlobalSkillsDir(), 'cap-toggle', '---\nname: global-copy\n---\n# global')
    makeSkill(paths.getProjectSkillsDir(projectRoot), 'cap-toggle', '---\nname: project-copy\n---\n# project')
    const manager = await import('./agent-workspace-manager')
    const selected = () => manager.getWorkspaceCapabilities(WS_SLUG).skills.find((skill) => skill.slug === 'cap-toggle')
    expect(selected()?.name).toBe('global-copy')
    setSkillEnabledInDirectory(paths.getGlobalSkillsDir(), 'cap-toggle', false)
    expect(selected()?.name).toBe('project-copy')
    expect(selected()?.enabled).toBe(true)
    setSkillEnabledInDirectory(paths.getProjectSkillsDir(projectRoot), 'cap-toggle', false)
    expect(selected()?.enabled).toBe(false)
  })
})

describe('禁用全部外部配置', () => {
  test('Given 全局、项目、工作区都有 Skills When 只保留内置 Then 仅剩工作区里的 Mirage 内置 Skills', () => {
    const roots = [
      { scope: 'global' as const, dir: '/g', slugs: ['my-global'] },
      { scope: 'project' as const, dir: '/p', slugs: ['my-project'] },
      { scope: 'workspace' as const, dir: '/w', slugs: ['fusion', 'legacy-custom', 'mirage-imagegen'] },
    ]
    expect(resolver.keepBuiltinSkillRoots(roots, ['fusion', 'mirage-imagegen', 'automation'])).toEqual([
      { scope: 'workspace', dir: '/w', slugs: ['fusion', 'mirage-imagegen'] },
    ])
  })

  test('Given 工作区里没有内置 Skill When 只保留内置 Then 返回空列表', () => {
    expect(resolver.keepBuiltinSkillRoots([{ scope: 'workspace', dir: '/w', slugs: ['legacy-custom'] }], ['fusion'])).toEqual([])
  })
})
