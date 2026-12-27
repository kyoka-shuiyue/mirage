import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { TabReviewReport } from '@proma/shared'
import { reviewNotice, reviewStepLabel, TabReviewSummary, usableReviewReport } from './TabReviewSummary'

const net: TabReviewReport = {
  stop: 'entry',
  comparison: { metric: 'net', before: 1, after: 0, checked: 31, records: 31, nextChecked: 31, nextRecords: 31 },
}

describe('自动复核回执', () => {
  test('对账用具体的核验动作，核实偏好和从入口看到的版本分别展示', () => {
    const report = usableReviewReport({ ...net, preference: 'original' })!
    const steps = [reviewStepLabel('refine', '打磨细节', report), reviewStepLabel('compare', '对照择优', report)]
    const html = renderToStaticMarkup(<TabReviewSummary report={report} entry="candidate" entryText="已从交付入口复核改稿" steps={steps} />)
    for (const fragment of ['已复算 31 条', '1 条', '0 条', '复核顺序 · 核对差额 → 对照复算', '独立复核建议原稿',
      'data-tab-entry="candidate"', '已从交付入口复核改稿']) expect(html).toContain(fragment)
    expect(html).not.toContain('打磨细节')
  })
  test('汇总复算条数和交付入口回读份数分开，少读一张不能展示已交付', () => {
    const comparison = { ...net.comparison!, tableCount: 2, entryReads: 1 }
    const report = usableReviewReport({ stop: 'unverified', comparison })!
    const html = renderToStaticMarkup(<TabReviewSummary report={report} steps={[]} />)
    expect(html).toContain('已复算 31 条')
    expect(html).toContain('交付表回读 1 / 2 份')
    expect(usableReviewReport({ stop: 'entry', comparison })).toBeUndefined()
    for (const counts of [{ tableCount: 22 }, { entryReads: 3 }, { tableCount: undefined }, { entryReads: -1 }]) {
      expect(usableReviewReport({ stop: 'unverified', comparison: { ...comparison, ...counts } })).toBeUndefined()
    }
    const scope = usableReviewReport({ stop: 'scope', comparison: { ...comparison, entryReads: 2, differentScope: true } })!
    expect(renderToStaticMarkup(<TabReviewSummary report={scope} steps={[]} />)).toContain('归属表或核算依据有变')
  })

  test('原稿和改稿之外，单独说明交付表的实测差错数', () => {
    const bad = usableReviewReport({ stop: 'issues', comparison: { ...net.comparison!, atEntry: 1 } })!
    expect(reviewNotice(bad)).toBe('1 条净额不符')
    const html = renderToStaticMarkup(<TabReviewSummary report={bad} entry="original" entryText="已从交付入口复核原稿" steps={[]} />)
    expect(html).toContain('交付表仍有 1 条净额不符')
    expect(html).not.toContain('复算一致')
    const fixed = usableReviewReport({ stop: 'entry', comparison: { ...net.comparison!, before: 2, after: 1, atEntry: 0 } })!
    const output = renderToStaticMarkup(<TabReviewSummary report={fixed} entry="recalculated" steps={[]} />)
    expect(output).toContain('31 条净额复算一致')
    expect(output).toContain('data-review-final="0"')
    expect(html).toContain('data-review-final="1"')
    expect(usableReviewReport({ ...net, comparison: { ...net.comparison!, nextChecked: 30, atEntry: 0 } })).toBeUndefined()
    expect(usableReviewReport({ stop: 'issues' })).toBeUndefined()
    expect(usableReviewReport({ ...net, comparison: { ...net.comparison!, atEntry: 1 } })).toBeUndefined()
    for (const invalid of [-1, 32, 0.5, NaN]) {
      expect(usableReviewReport({ stop: 'issues', comparison: { ...net.comparison!, atEntry: invalid } })).toBeUndefined()
    }
  })
  test('原入口虽匹配改稿，但删掉记录不算已消除差错', () => {
    const report = usableReviewReport({ stop: 'scope', comparison: { ...net.comparison!, nextChecked: 30, nextRecords: 30, differentScope: true } })!
    const html = renderToStaticMarkup(<TabReviewSummary report={report} entry="candidate" entryText="已从交付入口复核改稿" steps={[]} />)
    expect(html).toContain('核对范围或来源有变')
    expect(html).toContain('改稿少了 1 条记录（31 → 30）')
    expect(html).not.toContain('改稿为')
  })
  test.each([[31, '同为 31 条，净额以外的字段有变'], [30, '改稿只能复算 30 / 31 条']] as const)(
    '同样行数时给出具体差异 %s', (nextChecked, detail) => {
      const data = { ...net.comparison!, nextChecked, differentScope: true as const }
      const report = usableReviewReport({ stop: 'scope', comparison: data })!
      const html = renderToStaticMarkup(<TabReviewSummary report={report} steps={[]} />)
      expect(html).toContain(detail)
      expect(html).toContain('原稿净额不符')
      expect(html).not.toContain('31 → 31')
    })
  test('达到上限和剩余文件都可见，历史变化只含计数', () => {
    const report = usableReviewReport({ stop: 'limit', limit: 5, remainingFiles: [6, 5, 4, 3, 2, 1] })!
    const html = renderToStaticMarkup(<TabReviewSummary report={report} steps={['核对交付文件 × 5']} />)
    expect(html).toContain('每轮待核对 6 → 5 → 4 → 3 → 2 → 1 份')
    expect(html).toContain('还有 1 份待核对')
    expect(html).toContain('已到本次 5 轮复核上限')
    expect(html).toContain('复核顺序 · 核对交付文件 × 5')
  })
  test('折叠后仍呈现未核对的份数，完成任务与旧轮次不提示', () => {
    expect(reviewNotice({ stop: 'limit', remainingFiles: [6, 5, 4, 3, 2, 1] })).toBe('1 份待核对')
    expect(reviewNotice({ stop: 'reviewed', remainingFiles: [2, 1, 0] })).toBeUndefined()
    expect(reviewNotice(undefined)).toBeUndefined()
    expect(reviewNotice({ stop: 'scope' })).toBe('核对范围有变')
    expect(reviewNotice({ stop: 'unverified' })).toBe('仍待复验')
  })
  test('状态、数字和口径未知时保留旧版简要显示，不能输出外部文本', () => {
    for (const value of [undefined, {}, { stop: '私有文本' }, { stop: '__proto__' }, { stop: 'scope', limit: 99 },
      { stop: 'entry', comparison: null }, { stop: 'reviewed', preference: '原文' },
      { stop: 'entry', remainingFiles: [3, '2'] }, { stop: 'limit', remainingFiles: [4, 5] },
      { stop: 'limit', remainingFiles: Array(22).fill(3) }, { stop: 'entry', comparison: { before: 1, metric: '__proto__' } },
      { stop: 'entry', comparison: { ...net.comparison, after: '金额' } },
      { stop: 'scope', comparison: { ...net.comparison, checked: 50 } }]) {
      expect(usableReviewReport(value as TabReviewReport)).toBeUndefined()
    }
    expect(reviewStepLabel('inspect', '补充核验')).toBe('补充核验')
  })
})
