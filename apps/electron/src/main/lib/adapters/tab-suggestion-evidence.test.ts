import { describe, expect, test } from 'bun:test'
import { cleanSuggestionEvidence, suggestionEvidence } from './tab-suggestion-evidence'
import type { TabCandidate } from './tab-evidence'

describe('灰字来源只展示本机确认的字段', () => {
  test('从未知消息构建新对象时舍弃绝对路径、金额和不在范围的数字', () => {
    const raw = {
      source: 'local', kind: 'columns', count: 3, mismatches: 4, line: 1.1, relatedLine: 1_000_000,
      file: 'C:\\private\\report.csv', amount: '135.79', tool: { content: '单元格原文' },
    }
    const safe = cleanSuggestionEvidence(raw)
    expect(JSON.stringify(safe)).toBe('{"source":"local","kind":"columns","count":3}')
    expect(raw.amount).toBe('135.79')
    for (const invalid of [null, undefined, [], 'net', { ...raw, kind: 'remote' }, { ...raw, source: 'plaintext' }]) {
      expect(cleanSuggestionEvidence(invalid)).toBeUndefined()
    }
  })

  test.each([
    '../a.tsv', '子目录/日报.csv', 'day.csv\u202e.txt', '凭据.txt', 'API_KEY.txt', '1234567.tsv',
    '用户名@example.com.txt', 'session-id.txt', '.env', 'x\ntxt.csv', 'a'.repeat(100) + '.txt',
  ])('疑似隐私、伪装名或路径 %j 不进 UI', file => {
    const clean = cleanSuggestionEvidence({ source: 'excerpt', kind: 'net', file, count: 23, mismatches: 2, line: 5 })
    expect(clean?.file).toBeUndefined()
    expect(clean).toMatchObject({ source: 'excerpt', kind: 'net', count: 23, mismatches: 2, line: 5 })
  })

  test.each([['conflict', 'conflict'], ['invalidJson', 'json']] as const)('文件错误 %s 分别展示每份交付文件的末级名称和物理行号', (key, kind) => {
    const choice: TabCandidate = {
      key, suggestion: '本机建议', automatic: true, gapKeys: [], instruction: '复查',
      targets: new Map([['subdir/报表 01.json', { stamp: '指纹', line: 9 }]]),
    }
    expect(suggestionEvidence(choice, undefined, false)).toEqual({ source: 'local', kind, file: '报表 01.json', line: 9 })
    choice.targets?.set('subdir/other.json', { stamp: '另一版', line: 13 })
    expect(suggestionEvidence(choice, undefined, true)).toEqual({ source: 'summary', kind,
      batch: { total: 2, items: [{ file: '报表 01.json', line: 9 }, { file: 'other.json', line: 13 }] },
    })
  })

  test('多份文件重名或为私密名称时只计数，不暴露上级目录或混淆行号，最多显示三份', () => {
    const entries = ['a/日结.csv', 'b/日结.csv', 'token.csv', '丁.csv', '戊.csv', '己.csv', '庚.csv']
    const choice: TabCandidate = { key: 'mismatch', suggestion: '', automatic: true, gapKeys: [], instruction: '',
      targets: new Map(entries.map((name, index) => [name, { stamp: 'x', line: index + 1 }])) }
    const result = suggestionEvidence(choice, undefined, false)
    expect(result.batch).toEqual({ total: 7, items: [
      { file: '丁.csv', line: 4 }, { file: '戊.csv', line: 5 }, { file: '己.csv', line: 6 },
    ] })
    expect(cleanSuggestionEvidence(result)).toEqual(result)
  })

  test('从旧消息恢复成组依据时，去掉无效位置、私有文本和伪造的单文件提示', () => {
    const raw = { source: 'local', kind: 'columns', file: 'a.csv', line: 4, count: 500,
      batch: { total: 4, items: [{ file: '../account.csv', line: 1 }, { file: 'b.csv', line: -3 }, { file: '表.csv', line: 2, note: '原文' }] } }
    expect(JSON.stringify(cleanSuggestionEvidence(raw))).toBe(JSON.stringify({ source: 'local', kind: 'columns',
      batch: { total: 4, items: [{ file: 'b.csv' }, { file: '表.csv', line: 2 }] } }))
    for (const batch of [[], false, { total: 3, items: Array(7).fill({ file: 'a.csv' }) }, { total: 1, items: [] }]) {
      expect(cleanSuggestionEvidence({ ...raw, batch })).toEqual({ source: 'local', kind: 'columns' })
    }
  })

  test('计数标签与类型一致，不能拿画面数拼凑金额不符条数', () => {
    const clean = cleanSuggestionEvidence({ source: 'frames', kind: 'view', count: 3, mismatches: 1, file: '主页.html' })
    expect(clean?.file).toBe('主页.html')
    expect(clean?.mismatches).toBeUndefined()
    expect(clean?.count).toBe(3)
  })
})
