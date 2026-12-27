import { afterEach, describe, expect, test } from 'bun:test'
import { linkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { PiTabReview, type TabCompletion, type TabConsult } from './pi-tab-review'
import { WorkModeCheck } from './pi-work-mode'
import type { WorkResult } from './pi-delivery-check'
import type { TabReviewMaterial } from '../tab-review-material'

const folders: string[] = []
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const root = () => {
  const dir = mkdtempSync(join(tmpdir(), 'mirage-review-evidence-'))
  folders.push(dir)
  return dir
}
const html = '<!DOCTYPE html><body>查看星图</body>'
const memo = '雨后的街面照出橱窗，河岸上只剩一个远去的脚步声。'
const story = [memo, '光从报亭里一点点移过来。'.repeat(11), memo].join('\n\n')
const noStop = () => false
const advise = (approach: string, focus = 'hierarchy') => JSON.stringify({
  action: 'quality', approach, focus, location: 'center', gain: 'high',
  suggestion: '标题和星图的亮度太接近，先只把主标题附近的星点压暗，再对照第一眼能否认出标题。',
})
async function screenshot(color: string) {
  const data = await sharp({ create: { width: 300, height: 168, channels: 3, background: color } }).png().toBuffer()
  return { type: 'image', mimeType: 'image/png', data: data.toString('base64') }
}
function run(overrides: Partial<TabCompletion> = {}, reviewer?: TabConsult, canContinue?: () => boolean) {
  const cwd = root()
  const work = new WorkModeCheck({ persistent: true, enhanced: true, fusion: false, collaboration: false }, cwd)
  const review = new PiTabReview({ task: '做一版有创意的展馆网页。', auto: false, suggest: true, consult: !!reviewer,
    ...overrides }, cwd, true, work, reviewer, canContinue)
  review.beginUserTurn()
  const tool = (result: WorkResult, args: Record<string, unknown> = {}) => {
    work.record(result, args)
    review.record(result, 'step', args)
  }
  const write = (path: string, content: string) => {
    writeFileSync(join(cwd, path), content)
    tool({ toolName: 'write' }, { path, content })
  }
  const read = (path: string, text: string, extra: Record<string, unknown> = {}) =>
    tool({ toolName: 'read', content: [{ type: 'text', text }] }, { path, ...extra })
  const view = (path = 'index.html') => ({
    url: 'http://127.0.0.1:1234/1d89e274-e2ae-49ae-980d-abd5889f61c1/' + path, tabId: 'p', documentGeneration: 3,
  })
  const open = (path = 'index.html', loaded = true) => {
    const { url, tabId } = view(path)
    tool({ toolName: 'BrowserPreviewOpen', details: { previewLoaded: loaded, agentTabId: tabId, tabs: [{ url, tabId }] } }, { path })
  }
  const screen = async (color = '#191b20', path = 'index.html', extra: Record<string, unknown> = {}) => {
    const image = await screenshot(color)
    tool({ toolName: 'BrowserScreenshot', details: { ...view(path), ...extra, bytes: 512 },
      content: [{ type: 'text', text: '受管预览地址（不得外发）' }, image] }, { tabId: 'p' })
    return image
  }
  const finish = async () => {
    work.instruction = undefined
    return review.finish('已制作并核对成品。', noStop)
  }
  return { cwd, work, review, tool, write, read, open, screen, finish }
}

describe('只有本轮项目内真实的、仍然有效的输出可作为独立审阅材料', () => {
  test('任务登记的原有文件也能逐份接续，读回后换稿保留待核对数', async () => {
    for (const changed of [false, true]) {
      const r = run({ task: '逐份回读交接单，核对编号。', suggest: false, auto: true })
      const deliverables = ['Part A.txt', 'Part B.txt']
      for (const path of deliverables) writeFileSync(join(r.cwd, path), '资料')
      r.tool({ toolName: 'TaskCreate', details: { task: { id: '1', status: 'pending' } } }, { deliverables, reviewRounds: 5 })
      r.tool({ toolName: 'TaskUpdate', details: { task: { id: '1', status: 'completed' } } }, { taskId: '1', status: 'completed' })
      for (const path of deliverables) {
        expect(await r.finish()).toBe(true)
        r.review.beginAssistantTurn()
        r.read(path, '资料')
      }
      if (changed) writeFileSync(join(r.cwd, deliverables[0]!), '另一份材料')
      expect(await r.finish()).toBe(false)
      expect(r.review.report?.remainingFiles).toEqual([2, 1, changed ? 1 : 0])
      if (changed) expect(r.review.report?.stop).not.toBe('reviewed')
    }
  })

  test('登记后准备接续时文件被外部改写，过期检查不入队', async () => {
    const r = run({ task: '逐份回读交接单，核对编号。', auto: true }, undefined, () => {
      writeFileSync(join(r.cwd, '清单.txt'), '已在别处更新')
      return true
    })
    writeFileSync(join(r.cwd, '清单.txt'), '初稿')
    r.tool({ toolName: 'TaskCreate', details: { task: { id: '1', status: 'pending' } } }, { deliverables: ['清单.txt'] })
    r.tool({ toolName: 'TaskUpdate', details: { task: { id: '1', status: 'completed' } } }, { taskId: '1', status: 'completed' })
    expect(await r.finish()).toBe(false)
    expect(r.work.instruction).toBeUndefined()
  })

  test('未授权时传回执概要，启用后只发送重新编码的图，不附路径、去重键和工具消息', async () => {
    for (const shareArtifacts of [false, true]) {
      let sent: TabReviewMaterial | undefined
      let prompt = ''
      const item = run({ shareArtifacts }, async (body, _signal, evidence) => {
        prompt = body
        sent = evidence
        return advise('refine')
      })
      item.write('index.html', html)
      item.open()
      const img = await item.screen()
      expect(await item.finish()).toBe(false)
      expect(prompt).toContain('独立审阅者')
      expect(prompt).toContain('"width":300')
      for (const secret of ['index.html', '127.0.0.1', '受管预览地址', '1d89e274', 'digest', img.data]) expect(prompt).not.toContain(secret)
      if (shareArtifacts) {
        expect(sent?.images).toHaveLength(1)
        expect(sent?.images?.[0]?.data).not.toBe(img.data)
        expect(item.review.suggestion).toContain('标题和星图')
      } else {
        expect(sent).toBeUndefined()
        expect(item.review.suggestion).not.toContain('标题和星图')
      }
    }
  })

  test.each(['外站', '非工作标签', '复用旧页', '不同代际', '发生表单输入', '页面包含敏感字段', '旧版本', '只有参考资料'] as const)(
    '%s 不把画面发给独立模型', async scenario => {
      let seen = false
      const item = run({ shareArtifacts: true }, async (_p, _s, supplied) => { seen ||= !!supplied; return null })
      if (scenario !== '只有参考资料') item.write('index.html', scenario === '页面包含敏感字段' ? '<input type="password">' : html)
      item.open('index.html', scenario !== '复用旧页')
      if (scenario === '发生表单输入') item.tool({ toolName: 'BrowserFill' }, { tabId: 'p' })
      if (scenario === '不同代际') await item.screen()
      await item.screen('#ededed', 'index.html', scenario === '外站' ? { url: 'https://example.invalid/index.html' }
        : scenario === '非工作标签' ? { tabId: 'foreign' } : scenario === '不同代际' ? { documentGeneration: 4 } : {})
      if (scenario === '旧版本') writeFileSync(join(item.cwd, 'index.html'), html + '个人临时改稿')
      await item.finish()
      expect(seen).toBe(false)
    },
  )

  test('只看过当前工作页面的两个不同角度才允许建议探索，不把同图反复拍摄当作改版', async () => {
    let audit: [boolean, number | undefined] | undefined
    const item = run({ task: '给展馆设计一个更有创意的 3D 网页。', shareArtifacts: true }, async (body, _s, payload) => {
      audit = [body.includes('"afterInteraction":true'), payload?.images?.length]
      return advise('explore', 'material')
    })
    item.write('index.html', html)
    item.open()
    await item.screen()
    await item.screen()
    item.tool({ toolName: 'BrowserDrag', details: { tabId: 'p', url: 'http://127.0.0.1:1234/1d89e274-e2ae-49ae-980d-abd5889f61c1/index.html', documentGeneration: 3 } }, { tabId: 'p', canvasDirection: 'right' })
    await item.screen('#f4f4f4')
    await item.finish()
    expect(audit).toEqual([true, 2])
    expect(item.review.suggestion).toContain('星点')
  })

  test('列数检查未通过时，文件在咨询前、咨询中或再次核对权限时改变，旧建议和自动接续一并放弃', async () => {
    for (const when of ['before', 'during', 'guard', 'never']) {
      for (const auto of [false, true]) {
        if (when === 'guard' && !auto) continue
        let calls = 0
        let privateData = false
        const file = '复核副本.csv'
        const content = 'id,name\n1'
        const change = () => writeFileSync(join(r.cwd, file), 'id,name\n1,已由用户补齐')
        const r = run({ task: '整理并核对表格。', auto, shareArtifacts: true }, async (prompt, _signal, material) => {
          calls++
          privateData ||= prompt.includes(file) || material !== undefined
          if (when === 'during') change()
          return JSON.stringify({ action: 'mismatch', suggestion: '先按实际文件核对列数，修复后读回，再核对表头。' })
        }, () => {
          if (when === 'guard') change()
          return true
        })
        r.write(file, content)
        const artifactCheck = { status: 'mismatch', issues: ['第 1 条数据的列数与表头不符'] }
        r.tool({ toolName: 'read', details: { artifactCheck },
          content: [{ type: 'text', text: content }, { type: 'text', text: 'Mirage 文件核对（仅限所列条件）\n' + JSON.stringify(artifactCheck) }] }, { path: file })
        if (when === 'before') change()
        expect(await r.finish()).toBe(when === 'never' && auto)
        expect(calls).toBe(when === 'before' ? 0 : 1)
        expect(privateData).toBe(false)
        expect(!!r.review.suggestion).toBe(when === 'never' && !auto)
        expect(!!r.work.instruction).toBe(when === 'never' && auto)
      }
    }
  })

  test('两表在不同行出现错列，手动卡片分开标明，自动指令和咨询摘要都不套用首个行号', async () => {
    for (const auto of [false, true]) {
      const prompts: string[] = []
      const r = run({ task: '整理并核对本轮两份日结。', auto }, async prompt => {
        prompts.push(prompt)
        return '{"action":"mismatch"}'
      })
      for (const [file, content, line] of [['东站.csv', 'a,b\n1', 2], ['西站.csv', 'a,b\n1,2\n3,4\n5', 4]] as const) {
        r.write(file, content)
        const artifactCheck = { status: 'mismatch', issues: ['列数与表头不符'], columnDifference: { line, expected: 2, observed: 1 } }
        r.tool({ toolName: 'read', details: { artifactCheck },
          content: [{ type: 'text', text: content }, { type: 'text', text: 'Mirage 文件核对（仅限所列条件）\n' + JSON.stringify(artifactCheck) }] }, { path: file })
      }
      expect(await r.finish()).toBe(auto)
      const suggestion = auto ? r.work.instruction : r.review.suggestion
      expect(suggestion).toContain('2 份表格')
      expect(prompts).toHaveLength(1)
      expect(prompts.join('') + suggestion).not.toMatch(/东站|西站|第 [24] 行/)
      if (!auto) expect(r.review.suggestionEvidence).toEqual({ kind: 'columns', source: 'local',
        batch: { total: 2, items: [{ file: '东站.csv', line: 2 }, { file: '西站.csv', line: 4 }] },
      })
    }
  })

  test('两份 JSON 的错误不同，不把第一份的尾逗号说成两份共同的问题', async () => {
    const r = run({ task: '生成两份 JSON 并检查格式。' })
    for (const [file, content] of [['一.json', '{\n"a":1,\n}'], ['二.json', '{"a":}']] as const) {
      r.write(file, content)
      r.read(file, content)
    }
    expect(await r.finish()).toBe(false)
    expect(r.review.suggestion).toContain('2 份 JSON')
    expect(r.review.suggestion).not.toContain('逗号')
    expect(r.review.suggestionEvidence?.batch?.items).toEqual([{ file: '一.json', line: 2 }, { file: '二.json', line: undefined }])
  })

  test('工具使用规范路径比对，界面仍保留文件名和扩展名原有的大小写', async () => {
    const r = run({ task: '整理两站的日报，保存并检查各列格式。' })
    for (const file of ['Branch A.csv', 'Branch B.CSV']) {
      r.write(file, '编号,数量\nA')
      r.read(file, '编号,数量\nA')
    }
    await r.finish()
    expect(r.review.suggestionEvidence?.batch?.items).toEqual([
      { file: 'Branch A.csv', line: 2 }, { file: 'Branch B.CSV', line: 2 },
    ])
    const json = run({ task: '生成 JSON 并检查格式。' })
    json.write('Branch A.JSON', '{\n"count":1,\n}')
    json.read('Branch A.JSON', '{\n"count":1,\n}')
    await json.finish()
    expect(json.review.suggestionEvidence?.file).toBe('Branch A.JSON')
  })

  test('超出完整回读的缓存范围时，不能把最后几份表当成全部', async () => {
    const r = run({ task: '整理十七份日报并逐份回读检查列数。' })
    for (let index = 0; index < 17; index++) {
      const name = '日报' + index + '.csv'
      r.write(name, '编号,数量\n订单')
      r.read(name, '编号,数量\n订单')
    }
    await r.finish()
    expect(r.review.suggestionEvidence?.batch).toBeUndefined()
    expect(r.review.suggestion).toBeUndefined()
  })

  test('不附加额外核对参数的普通读回也逐份保留位置，后读的正确文件不盖住前一份', async () => {
    for (const cleanLast of [false, true]) {
      const r = run({ task: '整理两站的日报，回读后检查各列格式。' })
      const a = '编号,数量\nA'
      const b = '编号,数量\nB,1\nC,2\n' + (cleanLast ? 'D,3' : 'D')
      r.write('东.csv', a)
      r.read('东.csv', a)
      r.write('西.csv', b)
      r.read('西.csv', b)
      expect(await r.finish()).toBe(false)
      expect(r.review.suggestion).toContain('2 份表格中，有 ' + (cleanLast ? 1 : 2) + ' 行')
      const items = [{ file: '东.csv', line: 2 }]
      if (!cleanLast) items.push({ file: '西.csv', line: 4 })
      expect(r.review.suggestionEvidence).toEqual({ source: 'local', kind: 'columns', batch: { total: 2, items } })
    }
  })

  test('重读一批时只改动第一份，仍须在最后从两个原入口分别完整回读', async () => {
    const r = run({ task: '整理两站日报，检查表头与记录，修正缺列。', auto: true })
    const write = (name: string, text: string) => {
      r.write(name, text)
      r.read(name, text)
    }
    write('east.csv', 'id,n\nA')
    write('west.csv', 'id,n\nB,1')
    expect(await r.finish()).toBe(true)
    r.review.beginAssistantTurn()
    write('east.csv', 'id,n\nA,2')
    expect(await r.finish()).toBe(true)
    r.review.beginAssistantTurn()
    r.read('east.csv', 'id,n\nA,2')
    expect(await r.finish()).toBe(true)
    expect(r.review.checkedEntry).toBe('unverified')
    expect(r.review.report?.comparison).toMatchObject({ tableCount: 2, entryReads: 1 })
    expect(r.work.instruction).toContain('分别完整读回 2 份原表')
    r.review.beginAssistantTurn()
    r.read('west.csv', 'id,n\nB,1')
    r.read('east.csv', 'id,n\nA,2')
    expect(await r.finish()).toBe(false)
    expect(r.review.report).toMatchObject({ stop: 'entry', comparison: { tableCount: 2, entryReads: 2, metric: 'columns', before: 1, after: 0, records: 2, atEntry: 0 } })
  })

  test.each([false, true])('再次纠错后不能沿用上一轮的核验，重新读齐=%p', async complete => {
    const r = run({ task: '检查净额等于实收减退款。只修正净额错误。', auto: true })
    const row = (id: string, net: number) => '编号,实收元,退款元,净额元\n' + id + ',35,1,' + net
    const first = (net: number) => {
      r.write('东.csv', row('A', net))
      r.read('东.csv', row('A', net))
    }
    const other = () => r.read('西.csv', row('B', 34))
    first(41)
    r.write('西.csv', row('B', 34))
    other()
    expect(await r.finish()).toBe(true)
    r.review.beginAssistantTurn()
    first(35)
    expect(await r.finish()).toBe(true)
    r.review.beginAssistantTurn()
    r.read('东.csv', row('A', 35))
    other()
    expect(await r.finish()).toBe(true)
    r.review.beginAssistantTurn()
    first(34)
    if (complete) other()
    expect(await r.finish()).toBe(false)
    expect(r.review.report?.comparison?.entryReads).toBe(complete ? 2 : 1)
    expect(r.review.checkedEntry).toBe(complete ? 'recalculated' : 'unverified')
    expect(r.review.report?.comparison?.atEntry).toBe(complete ? 0 : undefined)
  })

  test.each([false, true])('表内重排可比，跨表换单不能凭总数相同判定一致。换单=%p', async swapped => {
    const prompts: string[] = []
    const r = run({ task: '整理两站的日结，检查净额等于实收减退款，复核明细。', auto: true, shareArtifacts: true }, async (prompt, _signal, material) => {
      prompts.push(prompt)
      expect(material).toBeUndefined()
      return null
    })
    const csv = (id: string, net: string) => '编号,实收元,退款元,净额元\n' + id + ',520,20,' + net
    const pair = (fix: boolean, readOnly = false) => {
      for (const [name, id] of [['东.csv', 'A'], ['西.csv', 'B']] as const) {
        const content = csv(fix && swapped ? (id === 'A' ? 'B' : 'A') : id, !fix && id === 'A' ? '635.79' : '500')
        if (!readOnly) r.write(name, content)
        r.read(name, content)
      }
    }
    pair(false)
    expect(await r.finish()).toBe(true)
    expect(r.work.instruction).toContain('2 份表格中，有 1 条净额')
    r.review.beginAssistantTurn()
    pair(true)
    expect(await r.finish()).toBe(true)
    r.review.beginAssistantTurn()
    pair(true, true)
    expect(await r.finish()).toBe(false)
    expect(r.review.report?.stop).toBe(swapped ? 'scope' : 'entry')
    expect(r.review.report?.comparison?.differentScope).toBe(swapped ? true : undefined)
    expect(prompts).toHaveLength(2)
    expect(prompts.join('') + JSON.stringify(r.review.report)).not.toMatch(/东\.csv|西\.csv|635\.79|135\.79|[0-9a-f]{64}/)
  })

  test('咨询期间早读的那一份被改写，不能用最后一份的有效性代替整批', async () => {
    const r = run({ task: '整理两份日报并检查表格。', auto: true }, async () => {
      writeFileSync(join(r.cwd, 'east.csv'), 'id,n\nA,1')
      return null
    })
    for (const name of ['east.csv', 'west.csv']) {
      r.write(name, 'id,n\nA')
      r.read(name, 'id,n\nA')
    }
    expect(await r.finish()).toBe(false)
    expect(r.review.suggestion).toBeUndefined()
    expect(r.work.instruction).toBeUndefined()
  })

  test('合并检查两份同类文件时，任一副本变更都不继续，未发生变化的单独任务仍可检查', async () => {
    const r = run({ task: '生成两份数据并核对。', auto: true }, async () => {
      writeFileSync(join(r.cwd, 'second.json'), '{"ok":true}')
      return '{"action":"invalidJson"}'
    })
    for (const name of ['first.json', 'second.json']) {
      r.write(name, '{"ok":}')
      r.read(name, '{"ok":}')
    }
    expect(await r.finish()).toBe(false)
    expect(r.work.instruction).toBeUndefined()
    expect(r.review.suggestion).toBeUndefined()
  })

  test('咨询异步返回前文件变化或用户插话都作废，拒绝复核授权不触发自动执行', async () => {
    for (const reason of ['现场变化', '改向', '撤销']) {
      const item = run({ auto: true, shareArtifacts: true }, async () => {
        if (reason === '现场变化') writeFileSync(join(item.cwd, 'index.html'), '用户改稿')
        if (reason === '改向') item.review.queueUserTurn('新目标', '停止改动')
        return advise('explore')
      }, () => reason !== '撤销')
      item.write('index.html', html)
      item.open()
      await item.screen()
      expect(await item.finish()).toBe(false)
      expect(item.review.suggestion).toBeUndefined()
      expect(item.work.instruction).toBeUndefined()
    }
  })

  test('只抽取本轮亲自写出、完整回读且未变化的文稿，未授权、越界或含敏感内容时都不附文', async () => {
    for (const scenario of ['原稿', '未授权', '截断', '只读节选', '换稿', '硬链接', '隐藏目录', '敏感项', '目录外']) {
      const sent: TabReviewMaterial[] = []
      const item = run({ task: '打磨一篇文章。', shareArtifacts: scenario !== '未授权' },
        async (_p, _s, material) => { if (material) sent.push(material); return advise('refine', 'repetition') })
      const path = scenario === '隐藏目录' ? '.cache/draft.md' : scenario === '目录外' ? join(root(), 'draft.md') : 'draft.md'
      if (scenario === '隐藏目录') mkdirSync(join(item.cwd, '.cache'))
      const text = story.repeat(23) + (scenario === '敏感项' ? '\n凭据字段 密码' : '')
      if (scenario === '目录外') {
        writeFileSync(path, text)
        item.tool({ toolName: 'write' }, { path, content: text })
      } else item.write(path, text)
      if (scenario === '硬链接') linkSync(join(item.cwd, path), join(item.cwd, 'backup.md'))
      if (scenario === '截断') {
        item.tool({ toolName: 'read', details: { truncation: { truncated: true } }, content: [{ type: 'text', text }] }, { path })
      } else item.read(path, text, scenario === '只读节选' ? { limit: 12 } : {})
      if (scenario === '换稿') writeFileSync(join(item.cwd, path), '换稿')
      await item.finish()
      if (scenario !== '原稿') expect(sent).toHaveLength(0)
      else {
        expect(sent).toHaveLength(1)
        expect(sent[0]?.text).toContain('节选')
        expect(sent[0]?.text?.length).toBeLessThanOrEqual(1850)
        expect(sent[0]?.text).toContain(memo)
      }
    }
  })

  test('保留首稿、另试一版、对照选回原稿。模型的话不能直接进入自动执行', async () => {
    const materials: TabReviewMaterial[] = []
    const item = run({ auto: true, shareArtifacts: true }, async (_p, _s, supplied) => {
      if (supplied) materials.push(supplied)
      return materials.length === 1 ? advise('explore') : advise('original', 'legibility')
    })
    item.write('index.html', html)
    item.open()
    await item.screen()
    expect(await item.finish()).toBe(true)
    expect(item.work.instruction).toContain('.candidate')
    expect(item.work.instruction).not.toContain('星点')
    item.review.beginAssistantTurn()
    item.write('index.candidate.html', html.replace('星图', '星座'))
    item.open('index.candidate.html')
    await item.screen('#ebebeb', 'index.candidate.html')
    expect(await item.finish()).toBe(true)
    expect(item.work.instruction).toContain('原稿 A')
    expect(item.work.instruction).not.toContain('星点')
    item.review.beginAssistantTurn()
    item.open()
    await item.screen()
    expect(await item.finish()).toBe(false)
    expect(item.review.checkedEntry).toBe('original')
    expect(item.review.report).toMatchObject({ stop: 'entry', preference: 'original', comparison: { metric: 'views', before: 1, after: 1 } })
    expect(materials.map(value => value.images?.length)).toEqual([1, 2])
    expect(materials[1]?.images?.[0]).toEqual(materials[0]?.images?.[0])
    expect(materials[1]?.images?.[1]).not.toEqual(materials[0]?.images?.[0])
    expect(item.review.takeContinuations()).toEqual(['explore', 'compare'])
  })

  test.each([
    '精修这篇文章，成品仅限本机，禁止分享给其他模型。', '请优化文章，但不要向外发送任何材料。',
    'Keep this local, do not share. Please polish the article.', 'Review the article offline only.',
  ])('本次指令优先于以前的分享设置。%s', async task => {
    let calls = 0
    const item = run({ task, shareArtifacts: true }, async () => { calls++; return advise('refine', 'story') })
    item.write('draft.md', story)
    item.read('draft.md', story)
    await item.finish()
    expect(calls).toBe(0)
  })

  test.each([
    '<img src="./other.png"/>', '<div contenteditable>笔记</div>', '<form><textarea>内容</textarea></form>',
    '<iframe srcdoc="个人信息"></iframe>', '<svg><image href="file.png"/></svg>',
    '<style>div{background:url(other.png)}</style>', '<script>fetch("cache.json")</script>', '<div onload="run()">图</div>',
  ])('未能证明页面资源全部来自本轮时，不分享画面 %s', async element => {
    let sent = false
    let calls = 0
    const item = run({ shareArtifacts: true }, async (_body, _signal, payload) => {
      sent ||= !!payload
      calls++
      return JSON.stringify({ action: 'next', suggestion: '画面中心有一艘红色的船，可以把船尾的灯打开。' })
    })
    item.write('index.html', html + element)
    item.open()
    await item.screen()
    await item.finish()
    expect(calls).toBe(1)
    expect(sent).toBe(false)
    expect(item.review.suggestion ?? '').not.toContain('红色的船')
  })

  test.each(['比较前', '咨询中', '同一稿重拍', '直接覆盖'] as const)('比较所需原稿受保护，%s 不执行择优', async change => {
    let calls = 0
    const item = run({ shareArtifacts: true, auto: true }, async () => {
      calls++
      if (calls === 1) return advise('explore')
      if (change === '咨询中') writeFileSync(join(item.cwd, 'index.html'), '新内容')
      return advise('candidate')
    })
    item.write('index.html', html)
    item.open()
    await item.screen()
    expect(await item.finish()).toBe(true)
    item.review.beginAssistantTurn()
    const file = change === '直接覆盖' ? 'index.html' : 'index.candidate.html'
    item.write(file, change === '同一稿重拍' ? html : html.replace('星图', '星辉'))
    item.open(file)
    await item.screen('#f2e7df', file)
    if (change === '比较前') writeFileSync(join(item.cwd, 'index.html'), '用户新改稿')
    expect(await item.finish()).toBe(false)
    expect(calls).toBe(change === '咨询中' ? 2 : 1)
    expect(item.review.takeContinuations()).toEqual(['explore'])
    expect(item.work.instruction).toBeUndefined()
  })

  test.each(['没有回读', '回读了错误版本', '复查后确认改稿', '复查后原稿获胜'] as const)(
    '最终交付记录按实物判断，最多提醒一次，不因审阅偏好直接覆盖。%s', async result => {
      let calls = 0
      const item = run({ auto: true, shareArtifacts: true }, async () => ++calls === 1 ? advise('explore') : advise('candidate'))
      const next = html.replace('星图', '星云')
      item.write('index.html', html)
      item.open()
      await item.screen()
      expect(await item.finish()).toBe(true)
      item.review.beginAssistantTurn()
      item.write('index.candidate.html', next)
      item.open('index.candidate.html')
      await item.screen('#eeeedd', 'index.candidate.html')
      expect(await item.finish()).toBe(true)
      item.review.beginAssistantTurn()
      if (result === '回读了错误版本') {
        item.open()
        await item.screen()
      }
      expect(await item.finish()).toBe(true)
      expect(item.work.instruction).toContain('只核对约定的原入口')
      expect(item.review.checkedEntry).toBe(result === '回读了错误版本' ? 'original' : 'unverified')
      item.review.beginAssistantTurn()
      if (result === '复查后确认改稿') {
        item.write('index.html', next)
        item.open()
        await item.screen('#eeeedd')
      } else if (result === '复查后原稿获胜') {
        item.open()
        await item.screen()
      }
      expect(await item.finish()).toBe(false)
      expect(item.review.checkedEntry).toBe(result === '复查后确认改稿' ? 'candidate' : result === '没有回读' ? 'unverified' : 'original')
      expect(item.review.takeContinuations()).toEqual(['explore', 'compare', 'inspect'])
      expect(calls).toBe(2)
    },
  )

  test('同一个请求中的禁发要求跨普通插话保留，旧授权不能替代新一轮明确选择', async () => {
    for (const phase of ['最初', '中途']) {
      let calls = 0
      const item = run({ task: phase === '最初' ? '精修文章，仅限本机。' : '精修文章。', shareArtifacts: true },
        async () => { calls++; return null })
      if (phase === '中途') {
        item.review.queueUserTurn('confidential', '接下来禁止分享给其它模型。')
        item.review.beginUserTurn('confidential')
      }
      item.review.queueUserTurn('shorter', '文章结尾再短一点。')
      item.review.beginUserTurn('shorter')
      item.write('draft.md', story)
      item.read('draft.md', story)
      await item.finish()
      expect(calls).toBe(0)
      expect(item.review.suggestion).toContain('行的文字相同')
    }
  })

  test('按真实行号提示。TSV 的行尾空列不能被清除，更不能拿一行空白来计数', async () => {
    const text = run({ task: '帮我打磨一下这篇随笔文章。' })
    text.write('draft.md', '\n' + story)
    text.read('draft.md', '\n' + story)
    expect(await text.finish()).toBe(false)
    expect(text.review.suggestion).toContain('第 2 行和第 6 行')
    expect(text.review.suggestionEvidence).toMatchObject({ kind: 'duplicate', line: 2, relatedLine: 6, file: 'draft.md' })
    const data = run({ task: '核对这张报表的口径。' })
    const table = ['站名\t温度\t时刻', '东\t2\t', '', '西\t3', ...Array(25).fill('北\t4\t17')].join('\n')
    data.write('report.tsv', table)
    data.read('report.tsv', table)
    await data.finish()
    expect(data.review.suggestion).toContain('第 4 行')
    expect(data.review.suggestionEvidence).toMatchObject({ kind: 'columns', line: 4, file: 'report.tsv', mismatches: 1, count: 27 })
  })

  test.each(['改稿残留', '回退原稿', '完整纠正', '更换订单', '漏读结果', '补读修正', '只改输入'] as const)(
    '对照后仍从交付入口复算，仅再核对一次，不用两稿身份代替实际正确性 %s', async kind => {
      const item = run({ auto: true, task: '按原始单核对这份日结报表，净额等于实收减退款，修正差错再整表验收。' })
      const rows = Array.from({ length: 31 }, (_, i) => [i + 1, 520, 20, 500].join(','))
      const render = () => ['日期,实收元,退款元,净额元', ...rows].join('\n')
      const observe = () => { item.write('day.csv', render()); item.read('day.csv', render()) }
      rows[3] = '4,520,20,635.79'
      rows[6] = '7,520,20,435.79'
      observe()
      expect(await item.finish()).toBe(true)
      item.review.beginAssistantTurn()
      rows[3] = '4,520,20,500'
      observe()
      expect(await item.finish()).toBe(true)
      item.review.beginAssistantTurn()
      const original = kind === '回退原稿'
      if (original) rows[3] = '4,520,20,635.79'
      if (original) observe()
      else item.read('day.csv', render())
      expect(await item.finish()).toBe(true)
      expect(item.work.instruction).toContain(original ? '仍有 2 条净额不符' : '仍有 1 条净额不符')
      expect(item.work.instruction).toContain(original ? '第 5 行' : '第 8 行')
      expect(item.work.instruction).not.toMatch(/day\.csv|635\.79|435\.79/)
      item.review.beginAssistantTurn()
      if (!original && kind !== '改稿残留') {
        rows[6] = '7,520,20,500'
        if (kind === '更换订单') rows[6] = '8,520,20,500'
        if (kind === '只改输入') rows[6] = '7,520,10,510'
        item.write('day.csv', render())
      }
      if (kind === '漏读结果' || kind === '补读修正') {
        // 文件核对独立于纠错。缺少读回动作时，允许补一次读回，途中不能套用上一版的读数。
        expect(await item.finish()).toBe(true)
        expect(item.review.report?.comparison?.atEntry).toBeUndefined()
        expect(item.review.checkedEntry).toBe('unverified')
        item.review.beginAssistantTurn()
      }
      if (kind !== '漏读结果') item.read('day.csv', render())
      expect(await item.finish()).toBe(false)
      if (kind === '完整纠正' || kind === '补读修正') {
        expect(item.review.checkedEntry).toBe('recalculated')
        expect(item.review.report).toMatchObject({ stop: 'entry', comparison: { before: 2, after: 1, atEntry: 0 } })
      } else if (kind === '改稿残留' || original) {
        expect(item.review.checkedEntry).toBe(original ? 'original' : 'candidate')
        expect(item.review.report).toMatchObject({ stop: 'issues', comparison: { before: 2, after: 1, atEntry: original ? 2 : 1 } })
      } else {
        expect(item.review.report?.stop).not.toBe('entry')
        expect(item.review.report?.comparison?.atEntry).not.toBe(0)
      }
      expect(JSON.stringify(item.review.report)).not.toMatch(/day\.csv|635\.79|435\.79|[0-9a-f]{64}/)
    })

  test.each(['原样更正', '乱序更正', '删除错行', '改了退款', '相同数量换单', '不再可算'] as const)(
    '原表和改稿按同一批记录比较，选中改稿也要说明实际覆盖范围 %s', async kind => {
      const messages: string[] = []
      const item = run({ auto: true, shareArtifacts: true, task: '核对日结报表。净额=实收-退款。修复差错并验收。' },
        async (prompt, _signal, material) => {
          messages.push(prompt)
          if (messages.length === 2 && !['原样更正', '乱序更正'].includes(kind)) expect(material).toBeUndefined()
          return null
        })
      const rows = Array.from({ length: 31 }, (_, i) => [i + 1, 520, 20, 500].join(','))
      const render = () => ['日期,实收元,退款元,净额元', ...rows].join('\n')
      const observe = () => { item.write('day.csv', render()); item.read('day.csv', render()) }
      rows[3] = '4,520,20,635.79'
      observe()
      expect(await item.finish()).toBe(true)
      item.review.beginAssistantTurn()
      rows[3] = '4,520,20,500'
      if (kind === '删除错行') rows.splice(3, 1)
      if (kind === '乱序更正') rows.reverse()
      if (kind === '改了退款') rows[3] = '4,520,10,510'
      if (kind === '相同数量换单') rows[3] = '5,520,20,500'
      if (kind === '不再可算') rows[3] = '4,520,20,未核算'
      observe()
      expect(await item.finish()).toBe(true)
      const safe = ['原样更正', '乱序更正'].includes(kind)
      expect(messages).toHaveLength(2)
      expect(messages[1]).not.toMatch(/day\.csv|635\.79|135\.79|[0-9a-f]{64}/)
      expect(item.work.instruction?.includes('不要按差错数择优')).toBe(!safe)
      item.review.beginAssistantTurn()
      item.read('day.csv', render())
      expect(await item.finish()).toBe(false)
      expect(item.review.checkedEntry).toBe('candidate')
      const report = item.review.report
      expect(report).toMatchObject({
        stop: safe ? 'entry' : 'scope',
        comparison: {
          metric: 'net', before: 1, after: 0, records: 31, checked: 31,
          nextRecords: kind === '删除错行' ? 30 : 31,
          nextChecked: kind === '删除错行' || kind === '不再可算' ? 30 : 31,
        },
      })
      expect(report?.comparison?.differentScope).toBe(safe ? undefined : true)
      expect(JSON.stringify(report)).not.toMatch(/day\.csv|635\.79|135\.79|[0-9a-f]{64}/)
    })

  test('多行记录的净额按物理行提示，具体差额只在本机手动灰字中可见', async () => {
    const csv = ['门店,实收元,退款元,净额元', '"城南\n一号",500,150,350', '', '城北,500,150,485.79',
      ...Array.from({ length: 8 }, (_, index) => '南' + index + ',500,10,490'), '城东,500,100,395'].join('\n')
    for (const auto of [false, true]) {
      const prompts: string[] = []
      const item = run({ auto, task: '核对这份报表的净额等于实收减退款，修正后复查。' }, async (prompt, _signal, material) => {
        prompts.push(prompt)
        expect(material).toBeUndefined()
        return null
      })
      item.write('city.csv', csv)
      item.read('city.csv', csv)
      expect(await item.finish()).toBe(auto)
      expect(prompts).toHaveLength(1)
      for (const value of [prompts[0], item.work.instruction, JSON.stringify(item.review.suggestionEvidence)]) {
        expect(value ?? '').not.toMatch(/135\.79|485\.79|城南|城北|城东/)
      }
      if (auto) {
        expect(item.review.suggestion).toBeUndefined()
        expect(item.review.suggestionEvidence).toBeUndefined()
        expect(item.work.instruction).toContain('第 5 行')
      } else {
        expect(item.review.suggestion).toContain('多 135.79 元')
        expect(item.review.suggestionEvidence).toEqual({
          source: 'local', kind: 'net', file: 'city.csv', line: 5, count: 11, mismatches: 2,
        })
      }
    }
  })

  test.each([
    ['不能判断实际节奏。', 1],
    ['不能仅凭截图证明材质好。', 1],
    ['不能判断实际节奏，还需要你提供原片。', 0],
    ['无法获取素材，等待你选择。', 0],
    ['不能继续。', 0],
    ['请你确认是否允许继续。', 0],
  ] as const)('区分观察限制与等待用户 %s', async (reply, expected) => {
    let calls = 0
    const item = run({ task: '制作一段星河动画。', shareArtifacts: true }, async () => {
      calls++
      return advise('inspect', 'sequence')
    })
    item.write('index.html', html)
    item.open()
    await item.screen()
    item.review.beforeStop(reply)
    await item.review.finish(reply, noStop)
    expect(calls).toBe(expected)
  })

  test('真正拍到三种画面才记录三次观察，时间仅代表截图间隔，第一帧不能判断节奏', async () => {
    const frames: number[] = []
    const intervals: number[][] = []
    const item = run({ task: '打磨星图动画的运镜节奏。', shareArtifacts: true, auto: true }, async (body, _signal, payload) => {
      frames.push(payload?.images?.length ?? 0)
      intervals.push(JSON.parse(/"sampleOffsetsMs":(\[[0-9,]+\])/.exec(body)?.[1] ?? '[]'))
      return frames.length === 1 ? advise('inspect', 'sequence') : '{"action":"stop"}'
    })
    item.write('index.html', html)
    item.open()
    await item.screen()
    expect(await item.finish()).toBe(true)
    expect(item.work.instruction).toContain('原速回看')
    item.review.beginAssistantTurn()
    await item.screen()
    await item.screen('#f7ccee')
    await item.screen('#eecccc')
    expect(await item.finish()).toBe(false)
    expect(frames).toEqual([1, 3])
    expect(intervals[0]).toEqual([0])
    expect(intervals[1]).toHaveLength(3)
    expect(intervals[1]![2]).toBeGreaterThanOrEqual(intervals[1]![1]!)
    expect(item.review.takeContinuations()).toEqual(['inspect'])
  })

  test.each(['left', 'right'])('两稿尺寸相同，必须用相同的旋转方向才对照，候选往 %s 转', async direction => {
    const decisions: number[] = []
    const item = run({ task: '设计一个有创意的 3D 作品。', shareArtifacts: true, auto: true },
      async (_body, _signal, payload) => {
        decisions.push(payload?.images?.length ?? 0)
        return advise(decisions.length === 1 ? 'explore' : 'original', 'material')
      })
    const view = async (name: string, source: string, side: string, color: string) => {
      item.write(name, source)
      item.open(name)
      await item.screen(color, name)
      const url = 'http://127.0.0.1:1234/1d89e274-e2ae-49ae-980d-abd5889f61c1/' + name
      item.tool({ toolName: 'BrowserDrag', details: { tabId: 'p', url, documentGeneration: 3 } }, { canvasDirection: side, tabId: 'p' })
      await item.screen('#e4cc90', name)
    }
    await view('index.html', html, 'right', '#112233')
    expect(await item.finish()).toBe(true)
    item.review.beginAssistantTurn()
    await view('index.candidate.html', html + '<aside>说明</aside>', direction, '#607080')
    expect(await item.finish()).toBe(direction === 'right')
    expect(decisions).toEqual(direction === 'right' ? [2, 2] : [2])
  })

  test('本机给出标题明暗核对建议，弱对比不会指示更换主题。异常测量不被采用', async () => {
    for (const titleRange of [24, -1, 256, '24', 111]) {
      const item = run()
      item.write('index.html', html)
      item.open()
      await item.screen('#101010', 'index.html', { titleRange })
      await item.finish()
      const draft = item.review.suggestion ?? ''
      expect(draft.includes('主标题区域')).toBe(titleRange === 24)
      if (titleRange === 24) {
        expect(draft).toContain('保留原色调')
        expect(draft.length).toBeLessThanOrEqual(64)
      }
    }
  })
})
