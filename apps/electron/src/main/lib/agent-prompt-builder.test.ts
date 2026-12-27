/**
 * 系统提示按对话模式分叉的验收测试（本地改版：Build / 计划模式 / 目标模式）
 *
 * 需求"加对话模式"的实际落点就是这份提示词：模式没改变提示，等于没做。
 * 这里不跑模型，只验证注入内容；顺带守住一条被刻意删掉的排他指令不被改回来。
 */

import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'
import type { PromaChatMode, PromaPermissionMode, SessionGoal } from '@proma/shared'
import { DEFAULT_PRODUCTIVITY_TOOLS_SETTINGS } from '../../types/settings'

type PromptBuilder = typeof import('./agent-prompt-builder')

let builder: PromptBuilder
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

beforeAll(async () => {
  // 空临时目录：getSettings() 走默认值，测试不去读用户真实设置
  tempHome = mkdtempSync(join(os.tmpdir(), 'proma-prompt-builder-'))
  process.env.HOME = tempHome
  process.env.PROMA_DEV = '0'
  builder = await import('./agent-prompt-builder')
})

afterAll(() => {
  rmSync(tempHome, { recursive: true, force: true })
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  if (originalPromaDev === undefined) delete process.env.PROMA_DEV
  else process.env.PROMA_DEV = originalPromaDev
})

function promptFor(chatMode: PromaChatMode, extra?: { sessionGoal?: SessionGoal; configLayersText?: string; permissionMode?: PromaPermissionMode; ultraMode?: boolean; persistentMode?: boolean; fusionWorkerLabel?: string | null; collaborationAvailable?: boolean; allowFirstResult?: boolean; externalConfigDisabled?: boolean }): string {
  return builder.buildSystemPrompt({
    sessionId: 'session-prompt-test',
    workspaceSlug: 'default',
    workspaceName: '默认工作区',
    chatMode,
    permissionMode: extra?.permissionMode ?? (chatMode === 'plan' ? 'plan' : 'bypassPermissions'),
    productivityTools: DEFAULT_PRODUCTIVITY_TOOLS_SETTINGS,
    sessionGoal: extra?.sessionGoal,
    configLayersText: extra?.configLayersText,
    ultraMode: extra?.ultraMode,
    persistentMode: extra?.persistentMode,
    fusionWorkerLabel: extra?.fusionWorkerLabel,
    collaborationAvailable: extra?.collaborationAvailable,
    allowFirstResult: extra?.allowFirstResult,
    externalConfigDisabled: extra?.externalConfigDisabled,
  })
}

describe('回复风格', () => {
  test('Given 任意模式 When 构建提示 Then 要求信息密、严谨、用日常说法而非堆术语', () => {
    const text = promptFor('build')
    expect(text).toContain('## 回复')
    expect(text).toContain('先说结论')
    expect(text).toContain('用日常说法讲清楚')
    expect(text).toContain('推测要标明是推测')
    expect(text).not.toContain('保持专业术语')
    const style = text.match(/## 回复\n([\s\S]*?)$/)?.[1]
    expect(style).toBeDefined()
    expect(style!.length).toBeLessThan(230)
    expect(style).toContain('关键验证')
    expect(style).toContain('未验证的不要说成已完成')
    expect(style).toContain('最多三句')
    expect(style).toContain('短答无标题')
    expect(style).toContain('过程流水账')
    expect(style).not.toContain('####')
  })
})

// 验证各模式收到同一执行说明契约；真实模型是否遵守需另做行为验证。
describe('关键节点的简短执行说明', () => {
  const modes: Array<{ mode: PromaChatMode; ultraMode?: boolean; persistentMode?: boolean; collaborationAvailable?: boolean }> = [
    { mode: 'build' },
    { mode: 'plan' },
    { mode: 'goal' },
    { mode: 'fusion', collaborationAvailable: true },
    { mode: 'fusion', collaborationAvailable: false },
    { mode: 'build', ultraMode: true, collaborationAvailable: true },
    { mode: 'build', ultraMode: true, collaborationAvailable: false },
    { mode: 'build', persistentMode: true, collaborationAvailable: true },
  ]
  for (const mode of modes) {
    test(`Given ${mode.mode} / Ultra=${Boolean(mode.ultraMode)} / 协作=${Boolean(mode.collaborationAvailable)} When 构建提示 Then 过程短句与完整交付边界均生效`, () => {
      const text = promptFor(mode.mode, mode)
      const progress = text.match(/## 进度\n([\s\S]*?)(?=\n\n## )/)?.[1]
      expect(progress).toBeDefined()
      expect(text.match(/## 进度\n/g)).toHaveLength(1)
      expect(progress).toContain('每条只写一个短句')
      expect(progress).toContain('只在开始、阶段切换、关键发现、实际读取 Skill 或遇到阻碍时说明')
      expect(progress).toContain('不逐条播报，不重复计划')
      expect(progress).toContain('不限制最终回答、交付内容或用户明确要求的解释与计划')
      expect(text.match(/## 回复\n/g)).toHaveLength(1)
      expect(text).toContain('简单问题一两句答完')
      expect(text).toContain('简洁只约束回复，不减少思考、执行和验证')
      expect(text).toContain('用户指定的格式、详细解释和完整成品优先')
      expect(text).not.toContain('每次只说一两句')
      expect(text).not.toContain('不为省事压缩步骤或答案')
    })
  }
})

describe('禁用全部外部配置', () => {
  test('Given 项目禁用外部配置 When 构建提示 Then 告知模型这是隔离测试、不要自行读取规则和记忆', () => {
    const text = promptFor('build', { externalConfigDisabled: true })
    expect(text).toContain('## 隔离测试')
    expect(text).toContain('不要主动去读全局或项目的规则、记忆文件')
    expect(promptFor('build')).not.toContain('## 隔离测试')
  })
})

describe('Fusion 模式提示词', () => {
  test('Given Fusion 模式且可派子 Agent When 构建 Then 主模型只负责判断与沟通，并说明默认子 Agent 模型', () => {
    const text = builder.buildFusionModePrompt(true, 'DeepSeek V4.1 Flash · DeepSeek')
    expect(text).toContain('## Fusion 模式')
    expect(text).toContain('「DeepSeek V4.1 Flash · DeepSeek」')
    expect(text).toContain('思考强度最高档')
    expect(text).toContain('用你自己的话汇报')
  })

  test('Given Fusion 模式但没有子 Agent 工具 When 构建 Then 报告阻塞且不悄悄接管实现', () => {
    const text = builder.buildFusionModePrompt(false)
    expect(text).toContain('没有可用的子 Agent 工具')
    expect(text).toContain('不接管实现')
    expect(text).not.toContain('按普通方式自己完成')
  })

  test('Given Fusion 模式 When 构建完整提示 Then 用 Fusion 段替换普通协作段', () => {
    const text = promptFor('fusion', { collaborationAvailable: true })
    expect(text).toContain('## Fusion 模式')
    expect(text).not.toContain('## 协作')
    expect(text).not.toContain('委派默认复用当前模型')
    expect(text).toContain('主模型的当前型号不能覆盖该选择')
  })
})

describe('Ultra 模式提示词', () => {
  test('协作目标已明确可直接校验派发，不影响普通会话和 Fusion 的模型选择', () => {
    const context = {
      sessionId: 'dispatch',
      chatMode: 'build' as const,
      permissionMode: 'bypassPermissions' as const,
      productivityTools: DEFAULT_PRODUCTIVITY_TOOLS_SETTINGS,
      currentModelId: 'model-a',
      collaborationAvailable: true,
    }
    for (const flags of [{ ultraMode: true }, { persistentMode: true }]) {
      const text = builder.buildSystemPrompt({ ...context, ...flags })
      expect(text).toContain('可直接派发，由工具核验')
      expect(text).toContain('不猜测或替换')
      expect(text).toContain('标识不全时先查')
      expect(builder.buildSystemPrompt({ ...context, ...flags, chatMode: 'fusion' })).not.toContain('可直接派发')
    }
    expect(builder.buildSystemPrompt(context)).toContain('先查询可用模型')
  })

  test('Given Ultra 开启且可派子 Agent When 构建提示 Then 出现 Ultra 段落与派发要求', () => {
    expect(promptFor('build', { ultraMode: true, collaborationAvailable: true })).not.toContain('waitForFirst=true')
    const text = promptFor('build', { ultraMode: true, collaborationAvailable: true, allowFirstResult: true })
    expect(text).toContain('## Ultra 模式')
    expect(text).not.toContain('不要节省 token')
    expect(text).not.toContain('内部测试模型')
    expect(text).toContain('mcp__collaboration__delegate_agents')
    expect(text).toContain('waitForCompletion=true')
    expect(text).toContain('wait_for_delegations')
    expect(text).not.toContain('仅在独立并行探索或对抗审查时')
    expect(text).toContain('thinkingLevel 固定请求 max')
    expect(text).toContain('子 Agent 不开启 Ultra')
    expect(text).toContain('保留一位主创')
    expect(text).toContain('分工明确就直接发')
    expect(text).toContain('一次本地批处理')
    expect(text).toContain('waitForFirst=true')
    expect(text).toContain('remainingIds')
    expect(text).toContain('第一步直接并行派发')
    expect(text).toContain('无需重复填标题')
    expect(text).toContain('开放创作')
    expect(text).not.toContain('复杂开发任务先拆分')
    expect(text).toContain('未达标就继续做')
  })

  test('Given Ultra 开启但无子 Agent When 构建提示 Then 不要求派发', () => {
    const text = promptFor('build', { ultraMode: true, collaborationAvailable: false })
    expect(text).toContain('## Ultra 模式')
    expect(text).not.toContain('delegate_agents')
    expect(text).not.toContain('waitForCompletion')
    expect(text).toContain('没有可用的子 Agent')
  })

  test('Given 关闭 Ultra When 下一轮重建提示 Then 不再含 Ultra 段落', () => {
    expect(promptFor('build', { ultraMode: true, collaborationAvailable: true })).toContain('## Ultra 模式')
    expect(promptFor('build', { ultraMode: false, collaborationAvailable: true })).not.toContain('Ultra')
  })
})

describe('内置模式 Skill 的组合与来源', () => {
  test('Given 关闭外部配置的 Fusion + Persistent When 组装 Then 各内置正文只出现一次，仍由指定模型执行', () => {
    const text = promptFor('fusion', {
      externalConfigDisabled: true, collaborationAvailable: true, persistentMode: true, fusionWorkerLabel: '已选模型',
    })
    for (const name of ['fusion', 'persistent']) {
      const body = readFileSync(join(import.meta.dir, '../../../default-skills', name, 'SKILL.md'), 'utf8')
        .split(/^---\s*$/m).at(-1)!.trim()
      expect(text.split(body)).toHaveLength(2)
    }
    expect(text).toContain('「已选模型」')
    expect(text).not.toContain('## Ultra 模式')
    expect(text).toContain('creativeStage')
    expect(text).toContain('分工严格遵守 Fusion')
    expect(text).toContain('references/field-checks.md')
    expect(text).not.toContain('disable-model-invocation')
    expect(text).not.toContain('## 协作')
  })
  test('Given 已选执行模型失效 When 同时启用持久模式 Then 不给备用模型或越权执行建议', () => {
    const text = promptFor('fusion', { collaborationAvailable: true, fusionWorkerLabel: null, persistentMode: true })
    expect(text).toContain('子 Agent 模型不可用')
    expect(text).toContain('不接管实现')
    expect(text).not.toContain('本轮执行模型为当前主模型')
    expect(text).not.toContain('creativeStage')
    expect(text).not.toContain('mcp__collaboration__delegate_agents')
  })
  test('Given 计划 + Persistent When 生成提示 Then 限定只读委派，关闭后撤掉附录', () => {
    const text = promptFor('plan', { persistentMode: true, collaborationAvailable: true })
    expect(text).toContain('只可派发只读调研和审查')
    expect(text).not.toContain('creativeStage')
    expect(text).toContain('只读或禁止记录')
    expect(text).toContain('不要创建自动化')
    const plain = promptFor('build')
    expect(plain).not.toContain('## Persistent')
    expect(plain).not.toContain('references/plan.md')
    expect(promptFor('build', { ultraMode: true })).not.toContain('## Persistent')
  })
  test('Given 运行时同时标记增强和持久 When 组装 Then 只用持久策略并保留单层协作和文件验证', () => {
    const text = promptFor('build', { ultraMode: true, persistentMode: true, collaborationAvailable: true })
    expect(text.match(/## Persistent 持久模式/g)).toHaveLength(1)
    expect(text).not.toContain('## Ultra 模式')
    expect(text).toContain('两倍起步')
    expect(text).toContain('约三倍')
    expect(text).toContain('默认相机')
    expect(text).toContain('无明显收益可以早停')
    expect(text).toContain('别在一次推理里预演整份实现')
    expect(text).toContain('启动、主体和基本操作一起落地')
    expect(text).toContain('用相同条件比较得失')
    expect(text).toContain('严谨、精进、探索')
    expect(text).toContain('没有连续画面')
    expect(text).toContain('不覆盖原稿')
    expect(text).toContain('实用内容让人能照着做')
    expect(text).not.toContain('一两千 Token')
    expect(text).not.toContain('第一次动手只做')
    expect(text).toContain('不把小样当成品交付')
    expect(text).toContain('sameKeysAs')
    expect(text).toContain('文稿按原意通读')
    expect(text).toContain('waitForCompletion=true')
    expect(text).toContain('wait_for_delegations')
    expect(text).toContain('不能再次派发')
    expect(text).not.toContain('先找出一种能骗过普通检查的错误')
    for (const ordinary of [promptFor('build'), promptFor('build', { ultraMode: true })]) {
      expect(ordinary).not.toContain('creativeStage')
      expect(ordinary).not.toContain('约三倍')
    }
  })
  test('Given 目标 + Persistent When 生成提示 Then 未承诺背景续跑或绕过目标限制', () => {
    const text = promptFor('goal', { persistentMode: true })
    expect(text).toContain('目标轮次和停止条件照常生效')
    expect(text).toContain('不要声称自己在后台继续工作')
  })
})

const goal = (overrides: Partial<SessionGoal> = {}): SessionGoal => ({
  objective: '把设置页方正的卡片改成圆角，并验证没有回归',
  status: 'active',
  roundsStarted: 2,
  maxRounds: 24,
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
})

describe('对话模式对系统提示的影响', () => {
  test('Given Build 模式 When 构建提示 Then 不出现目标模式段落', () => {
    const text = promptFor('build')
    expect(text).not.toContain('## 目标模式')
    expect(text).toContain('## 计划模式')
  })

  test('Given 计划模式 When 构建提示 Then 明确要求只调研和规划并等待批准', () => {
    const text = promptFor('plan')
    expect(text).toContain('只调研和规划')
    expect(text).toContain('先展示摘要并等待用户批准')
    expect(text).not.toContain('## 目标模式')
  })

  test('Given 目标模式且已钉目标 When 构建提示 Then 目标原文与轮次 N/M 每轮直接给出', () => {
    const text = promptFor('goal', { sessionGoal: goal() })
    expect(text).toContain('## 目标模式')
    // 模型不必先调工具才能知道自己要干什么：状态块直接注入
    expect(text).toContain('把设置页方正的卡片改成圆角，并验证没有回归')
    expect(text).toContain('2 / 24')
    expect(text).toContain('阶段：进行中')
    expect(text).not.toContain('受阻原因：')
  })

  test('Given 目标模式但还没钉目标 When 构建提示 Then 要求先整理成可判定目标再动手', () => {
    const text = promptFor('goal')
    expect(text).toContain('当前还没有钉住目标')
    expect(text).toContain('proma_goal_create')
  })

  test('Given 目标已受阻 When 构建提示 Then 受阻原因随状态一起注入', () => {
    const text = promptFor('goal', { sessionGoal: goal({ status: 'blocked', blockerReason: '缺少项目方的接口文档' }) })
    expect(text).toContain('阶段：受阻')
    expect(text).toContain('受阻原因：缺少项目方的接口文档')
  })

  test('Given 目标模式 When 构建提示 Then 声明不会自动续跑，避免模型声称在后台工作', () => {
    const text = promptFor('goal', { sessionGoal: goal() })
    expect(text).toContain('不会替你自动续跑')
    expect(text).toContain('到达上限会自动转为受阻')
  })
})

describe('记忆与规则的分层职责', () => {
  test('Given 未绑定本地项目 When 构建提示 Then 全局记忆可用且旧工作区只读', () => {
    const text = promptFor('build')
    expect(text).toContain('全局记忆')
    expect(text).toContain('当前项目记忆：未绑定本地项目，不写入')
    expect(text).toContain('旧工作区规则及记忆：')
    expect(text).toContain('只读兼容；不创建、不搬迁、不删除')
    expect(text).not.toContain('长期记忆根固定为工作区')
  })

  test('Given 全局规则的内容边界 When 检查 Then 仍须单独授权', () => {
    const text = promptFor('build')
    const globalRuleRow = text.split('\n').find((line) => line.startsWith('- 全局规则：')) ?? ''
    expect(globalRuleRow).toContain('跨所有 Agent 宿主通用')
    expect(globalRuleRow).toContain('只在用户明确要求改动时修改')
  })
})

describe('配置来源注入与既有约束', () => {
  test('Given 编排层给出的来源清单 When 构建提示 Then 原样进入提示词', () => {
    const layers = '- 全局 Skills：`C:\\Users\\ExampleUser\\.proma\\skills`（生效项：diagnose）\n- 全局规则文件：`C:\\Users\\ExampleUser\\.proma\\AGENTS.md`\n'
    const text = promptFor('build', { configLayersText: layers })
    expect(text).toContain('全局 Skills')
    expect(text).toContain('.proma\\skills')
  })

  test('Given 已改成分档描述 When 构建提示 Then 不再出现"只用工作区配置"的排他指令', () => {
    // 这条在改动前的版本里存在；留着会让模型不去读全局层与项目层
    expect(promptFor('build')).not.toContain('只使用 Proma 工作区')
    expect(promptFor('goal', { sessionGoal: goal() })).not.toContain('只使用 Proma 工作区')
  })
})
