import { describe, expect, test } from 'bun:test'
import { TabEvidence } from './tab-evidence'

const unseen = () => false
const task = '按需求更新本地文件。'
const draft = (request: string, answer: string) => new TabEvidence(process.cwd(), true).candidates(request, answer, unseen)

function edited(path = 'src/feature.ts') {
  const evidence = new TabEvidence(process.cwd(), true)
  evidence.record({ toolName: 'write' }, { path, content: 'PRIVATE_TOOL_TEXT 上限是 999' })
  return evidence
}

describe('给定只有公开问答的会话', () => {
  test.each([
    ['比较两条路线的成本和速度。', '甲便宜但慢，乙贵一些，出结果更快。', '成本和耗时', '改选'],
    ['我想写一段产品介绍。', '初稿写的是团队可以更好地管理项目。', '已有事实', '原句'],
    ['把刚才讨论的内容整理成会议纪要。', '大家同意先做小范围试用，再复盘。', '负责人', '留空'],
    ['帮我整理项目周报。', '这周调整了引导流程，新用户启动率还没测。', '数字', '判断有效'],
    ['页面加载太慢，怎么提速？', '可以延后加载非首屏图片，减少同步请求。', '计时', '缓存'],
    ['页面打开比较慢。', '把非关键操作移出启动流程。', '计时', '缓存'],
    ['给首页设计一个首屏布局。', '把搜索作为入口，最近打开的内容放在下方。', '点击前后', '窗口变窄'],
    ['帮我排查偶发闪退。', '可能是同时打开了两份资源。', '复现', '排除'],
    ['解释这段原理。', '通过对称布局稳定画面。', '例子', '一个条件'],
    ['这件事应该怎么做？', '从用户第一次遇到的问题入手。', '步骤', '结果'],
  ])('当「%s」回答未给出下一步时，草稿给出行动和判断方式', (request, answer, action, criterion) => {
    const options = draft(request, answer)
    expect(options).toHaveLength(1)
    const [choice] = options
    expect(choice).toMatchObject({ automatic: false, instruction: '', gapKeys: [] })
    expect(choice!.suggestion).toContain(action)
    expect(choice!.suggestion).toContain(criterion)
    expect(choice!.suggestion.length).toBeGreaterThanOrEqual(45)
    expect(choice!.suggestion.length).toBeLessThanOrEqual(95)
    expect(choice!.suggestion.match(/。/g)).toHaveLength(2)
  })

  test.each([
    ['怎么选？', '方案 A 便宜，方案 B 更快。我推荐 B。'],
    ['比较两种路线', '首选第一种，只有预算更低时再选第二种。'],
    ['把文案改得自然一点。', '原句和改写已并排标出。'],
    ['整理会议纪要。', '已经列出行动项和负责人。'],
    ['怎么提速？', '先分段计时，再对照改动前后耗时的中位数。'],
    ['性能提高了多少？', '耗时从 5 秒降到了 3 秒。'],
    ['帮我写一段代码。', 'const total = a + b'],
    ['帮我总结这篇文章。', '技术团队重新审视了定价方式。'],
    ['首页布局怎么改？', '标题和按钮放同一行，窄窗时按钮换到下一行。'],
    ['解释一下原理。', '比如用固定参照物来判断位置变化。'],
    ['怎么做？', '第一步，核对范围。第二步，选择样本。'],
    ['只要结论，比较 A 和 B。', 'A 成本更低。'],
    ['现在版本是多少？', '当前版本是 1.2.3。'],
    ['What is 6 times 7?', '42.'],
    ['谢谢', '不客气！'],
  ])('当「%s」已有明确答案或没有继续价值时，保持安静', (request, answer) => {
    expect(draft(request, answer)).toEqual([])
  })
})

describe('给定本轮交付和检查回执', () => {
  test.each([
    ['提高处理性能', '中位数', '输出是否一致'],
    ['列表滚动卡顿', '最慢的一帧', '帧耗时'],
    ['启动太慢，想让首屏更快', '首次打开', '再次打开'],
    ['实现页面改版', '首屏', '换行和遮挡'],
    ['修复偶发报错', '复现', '正常路径'],
    ['改善键盘补全', '输入法', '原草稿'],
    ['补全出现太慢，能提速吗', '回复结束', '建议是否完整'],
    ['调整日历方格，保持正方形', '宽高', '选中框'],
  ])('当刚改过代码，针对「%s」给出具体检查，细节只进手动草稿', (request, emphasis, detail) => {
    const evidence = edited()
    const [option] = evidence.candidates(request, 'PRIVATE_REPLY', unseen)
    expect(option).toMatchObject({ key: 'source', automatic: true })
    expect(option!.suggestion).toContain(emphasis)
    expect(option!.suggestion).toContain(detail)
    expect(option!.instruction).toContain('改过代码')
    expect(option!.instruction).not.toContain(detail)
    expect(option!.suggestion + option!.instruction).not.toMatch(/PRIVATE_|999|feature\.ts/)
    expect(evidence.candidates(request, '改完了。', () => true)).toEqual([])
    evidence.record({ toolName: 'bash', content: '1 pass\n0 fail' }, { command: 'bun test' })
    expect(evidence.candidates(request, '改完了。', unseen)).toEqual([])
  })

  test('上限的数字只来自原任务的明确边界，不能取工具输出、标识符或路径', () => {
    const evidence = edited()
    const [option] = evidence.candidates('将上限改到 6.5，保留边界值。', '已经更新到 888。', unseen)
    for (const text of [option!.suggestion, option!.instruction]) {
      expect(text).toContain('略高于 6.5')
      expect(text).not.toMatch(/PRIVATE_|999|888/)
    }
    expect(option!.suggestion).toContain('等于 6.5 时按要求保留')
    expect(evidence.candidates('将上限改到 6.5，排除边界值。', '改完了。', unseen)[0]?.suggestion).toContain('按要求排除')
    for (const wording of ['不保留边界值', '是否保留边界值？', '保留边界值还是排除', '不用排除边界值']) {
      expect(evidence.candidates('上限改到 6.5，' + wording, '已更新。', unseen)[0]?.suggestion).not.toContain('按要求')
    }
    for (const value of ['123456789', '123.4.5', '123/secret.log', '123-456', '123abcdef']) {
      const [other] = evidence.candidates('上限设为 ' + value, '已更新。', unseen)
      expect(other!.suggestion + other!.instruction).not.toContain('123')
    }
  })

  test('只做静态检查、实际空跑、执行失败和原项通过时，依次替换并撤回建议', () => {
    const evidence = edited()
    const check = (command: string, content: string, isError = false) => {
      evidence.record({ toolName: 'bash', content, isError }, { command })
      return evidence.candidates(task, '已处理。', unseen)[0]
    }
    expect(check('bun run typecheck', 'OK')?.suggestion).toContain('静态检查')
    expect(check('bun test', '0 pass\n0 fail')?.suggestion).toContain('筛选')
    expect(check('bun test', '1 fail', true)?.suggestion).toContain('原条件')
    expect(check('bun test', '1 pass\n0 fail')).toBeUndefined()
  })

  test('回读完整的实际成稿后不再给出文案建议，也不引用文件内容或名称', () => {
    const path = 'PRIVATE_COPY.md'
    const evidence = edited(path)
    const request = '改写产品介绍，写入 PRIVATE_COPY.md。'
    const [copy] = evidence.candidates(request, '已写入。', unseen)
    expect(copy!.suggestion).toContain('成稿')
    expect(copy!.suggestion).toContain('关键事实')
    expect(copy!.instruction).not.toContain('成稿')
    expect(copy!.suggestion + copy!.instruction).not.toContain('PRIVATE_')
    evidence.record({ toolName: 'read', content: 'PRIVATE_TOOL_TEXT' }, { path })
    expect(evidence.candidates(request, '已回读。', unseen)).toEqual([])
  })

  test('只看过当前项目内的参考材料时可以提示如何取舍，不引用文件名和内容', () => {
    for (const path of ['PRIVATE.md', '../PRIVATE.md', '.private/PRIVATE.md', 'work/progress.md']) {
      const evidence = new TabEvidence(process.cwd(), true)
      evidence.record({ toolName: 'read', content: 'PRIVATE_MATERIAL' }, { path })
      const result = evidence.candidates('对比一下两套方案。', '方案 A 投入低，方案 B 易维护。', unseen)
      if (path === 'PRIVATE.md') {
        expect(result[0]).toMatchObject({ automatic: false, key: 'recommendation', instruction: '' })
        expect(result[0]!.suggestion).not.toContain('PRIVATE')
      } else expect(result).toEqual([])
    }
  })

  test('只有末尾逗号是唯一语法错误时才指出具体位置，更换副本后撤回旧判断', () => {
    const path = 'PRIVATE.json'
    const evidence = edited(path)
    const read = (content: string) => {
      evidence.record({ toolName: 'read', content }, { path })
      return evidence.candidates(task, '已检查。', unseen)[0]
    }
    const first = read('{"PRIVATE":true,\n}')
    expect(first?.suggestion).toContain('逗号')
    expect(first?.suggestion).toContain('解析')
    expect(first?.suggestion).not.toContain('PRIVATE')
    expect(first?.instruction).not.toContain('逗号')
    const second = read('{"PRIVATE":,}')
    expect(second?.suggestion).not.toContain('逗号')
    expect(second?.suggestion).toContain('解析')
    expect(read('{"PRIVATE":true}')).toBeUndefined()
  })

  test('只根据已有清单的未勾选数量提示，结果已交代或等待用户决定时不重复', () => {
    const evidence = new TabEvidence(process.cwd(), false)
    evidence.record({ toolName: 'read', content: '- [ ] PRIVATE_TASK\n- [x] OK' }, { path: 'work/plan.md' })
    const [option] = evidence.candidates('核对项目进度。', '已查看。', unseen)
    expect(option).toMatchObject({ key: 'checklist', automatic: false, instruction: '' })
    expect(option!.suggestion).toContain('1 个未勾选项')
    expect(option!.suggestion).not.toMatch(/PRIVATE_TASK|plan\.md/)
    expect(evidence.candidates('核对项目进度。', '还有一个未勾选项。', unseen)).toEqual([])
    evidence.record({ toolName: 'AskUserQuestion' }, {})
    expect(evidence.candidates('核对项目进度。', '已查看。', unseen)).toEqual([])
  })
})
