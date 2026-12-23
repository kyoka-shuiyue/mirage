/**
 * 一键引入的验收测试（本地改版）
 *
 * 这个功能往用户自己的仓库里写文件，所以最要紧的是钉住几条护栏：
 * 不接受相对路径、不写进 Mirage 自己的配置目录、绝不覆盖仓库已有的 AGENTS.md。
 */

import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'

type Importer = typeof import('./project-config-import')
type Paths = typeof import('./config-paths')

let importer: Importer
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

function makeGlobalSkill(slug: string, extraFile = false): void {
  const dir = join(paths.getGlobalSkillsDir(), slug)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'SKILL.md'), `# ${slug}\n`, 'utf-8')
  if (extraFile) {
    mkdirSync(join(dir, 'references'), { recursive: true })
    writeFileSync(join(dir, 'references', 'note.md'), '内容', 'utf-8')
  }
}

beforeAll(async () => {
  tempHome = mkdtempSync(join(os.tmpdir(), 'proma-import-'))
  process.env.HOME = tempHome
  process.env.PROMA_DEV = '0'
  paths = await import('./config-paths')
  importer = await import('./project-config-import')
  projectRoot = mkdtempSync(join(os.tmpdir(), 'proma-import-project-'))
})

afterAll(() => {
  rmSync(tempHome, { recursive: true, force: true })
  rmSync(projectRoot, { recursive: true, force: true })
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  if (originalPromaDev === undefined) delete process.env.PROMA_DEV
  else process.env.PROMA_DEV = originalPromaDev
})

/** 清掉全局 skill 与项目里的引入结果，让每个用例从干净状态开始 */
function resetProject(files: Record<string, string> = {}): void {
  rmSync(paths.getGlobalSkillsDir(), { recursive: true, force: true })
  mkdirSync(paths.getGlobalSkillsDir(), { recursive: true })
  rmSync(join(projectRoot, '.proma'), { recursive: true, force: true })
  rmSync(join(projectRoot, 'AGENTS.md'), { force: true })
  rmSync(join(projectRoot, '.gitignore'), { force: true })
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(projectRoot, name), content, 'utf-8')
  }
}

describe('一键引入的护栏', () => {
  test('Given 相对路径 When 引入 Then 直接拒绝', () => {
    expect(() => importer.importGlobalConfigToProject({ projectRoot: 'some/relative' })).toThrow('绝对路径')
  })

  test('Given 路径不存在 When 引入 Then 拒绝并说明', () => {
    expect(() => importer.importGlobalConfigToProject({ projectRoot: join(tempHome, 'nope') }))
      .toThrow('项目根不存在或不是目录')
  })

  test('Given 目标就是 Mirage 自己的配置目录 When 引入 Then 拒绝（避免自己拷自己）', () => {
    expect(() => importer.importGlobalConfigToProject({ projectRoot: paths.getConfigDir() }))
      .toThrow('不能把配置引入 Mirage 自己的目录')
    expect(existsSync(join(paths.getConfigDir(), '.proma'))).toBe(false)
  })
})

describe('一键引入的实际内容', () => {
  test('Given 全局有两个 skill When 全量引入 Then 连子目录一起复制且不动全局', () => {
    resetProject()
    makeGlobalSkill('alpha')
    makeGlobalSkill('beta', true)
    const result = importer.importGlobalConfigToProject({ projectRoot })
    expect(result.copiedSkills.sort()).toEqual(['alpha', 'beta'])
    expect(readFileSync(join(paths.getProjectSkillsDir(projectRoot), 'beta', 'references', 'note.md'), 'utf-8')).toBe('内容')
  })

  test('Given 项目里已有同名 skill When 再次引入 Then 默认跳过并说明，显式覆盖才写入', () => {
    resetProject()
    makeGlobalSkill('alpha')
    const mine = join(paths.getProjectSkillsDir(projectRoot), 'alpha')
    mkdirSync(mine, { recursive: true })
    writeFileSync(join(mine, 'SKILL.md'), '我自己的版本', 'utf-8')

    const first = importer.importGlobalConfigToProject({ projectRoot })
    expect(first.skippedSkills).toEqual(['alpha'])
    expect(first.copiedSkills).toEqual([])
    expect(readFileSync(join(mine, 'SKILL.md'), 'utf-8')).toBe('我自己的版本')
    expect(first.notes.join('\n')).toContain('未覆盖')

    importer.importGlobalConfigToProject({ projectRoot, replaceExisting: true })
    expect(readFileSync(join(mine, 'SKILL.md'), 'utf-8')).toContain('alpha')
  })

  test('Given 项目自己已有仓库根 AGENTS.md When 引入 Then 全局内容写到 .proma/AGENTS.md，绝不覆盖仓库那份', () => {
    resetProject({ 'AGENTS.md': '# 这个仓库自己的规则\n' })
    writeFileSync(paths.getGlobalAgentsMdPath(), '# 跨宿主通用规则\n', 'utf-8')
    const result = importer.importGlobalConfigToProject({ projectRoot })
    expect(result.agentsMdCopied).toBe(true)
    expect(result.agentsMdTargetPath).toBe(join(projectRoot, '.proma', 'AGENTS.md'))
    expect(readFileSync(join(projectRoot, 'AGENTS.md'), 'utf-8')).toBe('# 这个仓库自己的规则\n')
    expect(readFileSync(result.agentsMdTargetPath, 'utf-8')).toContain('跨宿主通用规则')
  })

  test('Given 项目没有 AGENTS.md When 引入 Then 写到仓库根', () => {
    resetProject()
    writeFileSync(paths.getGlobalAgentsMdPath(), '# 跨宿主通用规则\n', 'utf-8')
    const result = importer.importGlobalConfigToProject({ projectRoot })
    expect(result.agentsMdTargetPath).toBe(join(projectRoot, 'AGENTS.md'))
    expect(existsSync(join(projectRoot, 'AGENTS.md'))).toBe(true)
  })

  test('Given 全局没有 mcp.json 与 AGENTS.md When 引入 Then 说明未引入而不是造空文件', () => {
    resetProject()
    rmSync(paths.getGlobalMcpPath(), { force: true })
    rmSync(paths.getGlobalAgentsMdPath(), { force: true })
    const result = importer.importGlobalConfigToProject({ projectRoot })
    expect(result.mcpCopied).toBe(false)
    expect(result.agentsMdCopied).toBe(false)
    expect(result.notes.join('\n')).toContain('全局没有 mcp.json')
    expect(existsSync(paths.getProjectMcpPath(projectRoot))).toBe(false)
  })

  test('Given 项目已有 .proma/mcp.json When 引入 Then 默认保留项目那份', () => {
    resetProject()
    mkdirSync(join(projectRoot, '.proma'), { recursive: true })
    writeFileSync(paths.getGlobalMcpPath(), JSON.stringify({ servers: { g: { type: 'stdio', command: 'g' } } }), 'utf-8')
    writeFileSync(paths.getProjectMcpPath(projectRoot), JSON.stringify({ servers: { p: { type: 'stdio', command: 'p' } } }), 'utf-8')
    const result = importer.importGlobalConfigToProject({ projectRoot })
    expect(result.mcpCopied).toBe(false)
    expect(readFileSync(paths.getProjectMcpPath(projectRoot), 'utf-8')).toContain('"p"')
  })
})

describe('项目记忆不入版本历史', () => {
  test('Given 干净的仓库 When 引入 Then 追加 .proma/memory 到 .gitignore', () => {
    resetProject()
    const result = importer.importGlobalConfigToProject({ projectRoot })
    const gitignore = readFileSync(join(projectRoot, '.gitignore'), 'utf-8')
    expect(result.gitignoreUpdated).toBe(true)
    expect(gitignore).toContain('.proma/memory')
    expect(existsSync(paths.getProjectMemoryDir(projectRoot))).toBe(true)
  })

  test('Given .gitignore 已有该条 When 再次引入 Then 不重复追加也不破坏原有内容', () => {
    resetProject({ '.gitignore': 'node_modules\n.proma/memory\nbuild\n' })
    const result = importer.importGlobalConfigToProject({ projectRoot })
    const gitignore = readFileSync(join(projectRoot, '.gitignore'), 'utf-8')
    expect(result.gitignoreUpdated).toBe(false)
    expect(gitignore).toBe('node_modules\n.proma/memory\nbuild\n')
  })

  test('Given .gitignore 末尾没有换行 When 引入 Then 补换行而不是把两条粘在一起', () => {
    resetProject({ '.gitignore': 'node_modules' })
    importer.importGlobalConfigToProject({ projectRoot })
    const lines = readFileSync(join(projectRoot, '.gitignore'), 'utf-8').split(/\r?\n/)
    expect(lines).toContain('node_modules')
    expect(lines).toContain('.proma/memory')
    expect(lines.some((line) => line.includes('node_modules.proma'))).toBe(false)
  })
})
