import { describe, expect, test } from 'bun:test'
import { checkArtifact } from './pi-artifact-check'
import { inspectTable, parseTable } from './review-table'

const task = '核对销售报表，检查净额等于实收减退款。'

describe('给定已经完整回读的表格', () => {
  test.each(['\n', '\r\n', '\r'])('换行格式 %j 不改变含引号字段的起始行，报告同时给出记录序号', newline => {
    const text = ['\uFEFF日期,金额,说明', '一,100,"前段', '后段""备注"""', '', '二,90', '三,88,'].join(newline)
    expect(parseTable(text, ',', true)?.map(row => row.line)).toEqual([1, 2, 5, 6])
    expect(inspectTable(text, ',', task)).toMatchObject({
      records: 3, inconsistent: 1, columns: { line: 5, expected: 3, observed: 2 }, calculated: 0,
    })
    const artifact = checkArtifact(text, '.csv', {})
    expect(artifact.status).toBe('mismatch')
    expect(artifact.issues[0]).toContain('第 2 条数据')
    expect(artifact.issues[0]).toContain('文件第 5 行')
    expect(artifact.columnDifference).toEqual({ line: 5, expected: 3, observed: 2 })
  })

  test('明确指定行数时不悄悄删去空记录，空引号和行尾空列不会丢失', () => {
    const text = '标识,说明\n1,\n\n2,""\n'
    expect(checkArtifact(text, '.csv', { rows: 2 }).status).toBe('mismatch')
    expect(parseTable('a\tb\n""\t\n\t\n', '\t', true)?.map(row => row.cells)).toEqual([['a', 'b'], ['', ''], ['', '']])
    expect(parseTable('a\n""\n', ',', true)).toHaveLength(2)
  })

  test('字段顺序可换，万元换算到分。小数相减没有浮点误报，未合并异号错误', () => {
    const a = '净额(万元)\t门店\t退款（万元）\t实收万元\n'
    const rows = ['0.100000\t第一店\t0.200000\t0.300000', '0.113579\t第二店\t0.2\t0.3', '-0.113579\t第三店\t0.3\t0.2']
    const result = inspectTable(a + rows.join('\n'), '\t', task)
    expect(result).toMatchObject({
      records: 3, inconsistent: 0, calculated: 3, different: 2, firstDifference: 3,
      amount: { direction: '多', yuan: '135.79' },
    })
  })

  test('金额超过安全整数范围仍能定位一分钱的差异', () => {
    const text = '实收分,退款分,净额分\n999999999999999999,5,999999999999999993'
    expect(inspectTable(text, ',', '按实收减去退款计算净额。')).toMatchObject({
      firstDifference: 2, amount: { direction: '少', yuan: '0.01' },
    })
  })

  test.each([
    '核对这份报表的净额等于实收减退款，修正后复查。', '请帮我逐行检查这张表，净额＝实收－退款。',
    '请核对净额。净额=实收-退款。修正净额错误后再次复算。', '检查净额等于实收减退款，核对各列完整。逐笔复算净额。',
    '请核对账单中净额是否等于实收减去退款。', '请逐笔复算对账单里的净额 = 实收 - 退款。',
    '保存两站的日结表，检查净额等于实收减退款。只修正净额错误，逐份打开原入口复算。',
    '逐笔检查净额等于实收减退款。请仅逐行修复净额差错后复核。',
  ])('明确的完整口径可以带表格主语 %s', input => {
    expect(inspectTable('实收元,退款元,净额元\n3,2,5', ',', input)?.different).toBe(1)
  })

  test.each(['报表仅检查列数。', '净额等于实收减退款再扣除手续费。', '检查报表，不能假设净额等于实收减退款。',
    '不要复算，净额=实收-退款。', '旧公式，净额等于实收减退款。', '核对这份报表的净额等于实收减退款，另扣税费。',
    '净额=实收-退款，净额=实收+退款。', '核对净额，修正净额差错后复算。', '净额=实收-退款，但净额还要扣税。',
    '检查净额等于实收减退款，复核净额时加上运费。', '检查净额等于实收减退款，不要再次复算净额。',
    '检查净额等于实收减退款，只修正净额错误的定义。', '检查净额等于实收减退款，只在含税时修正净额错误。',
    '检查净额等于实收减退款，不只修正净额，还要减去费用。', '检查净额等于实收减退款，只扣除净额中的运费。',
    '请保留原文。示例，净额等于实收减退款。', '检查报表。净额=实收-退款。改用到账净额。'])('没有明确的计算口径时不推断金额 %s', input => {
    expect(inspectTable('实收元,退款元,净额元\n3,2,5', ',', input)?.calculated).toBe(0)
  })

  test.each([
    '实收元,退款万元,净额元\n3,2,0', '实收,退款,净额\n3,2,0', '实收元,退款元,净额元,净额（元）\n3,2,0,1',
    '实收元,退款元,净额元\n3,2,=A1-B1', '实收元,退款元,净额元\n3,2,0.005', '实收元,退款元,净额元\n3,2,',
  ])('单位、列、精度和公式有歧义时跳过 %s', text => {
    expect(inspectTable(text, ',', task)?.calculated).toBe(0)
  })

  test.each(['a,b\n1,"x', 'a,b\n1,x"y', 'a,b\n1,"x"y', 'a,a\n1,2'])('引号或表头有误时不能猜测错列位置 %s', text => {
    expect(inspectTable(text, ',', task)).toBeUndefined()
    expect(checkArtifact(text, '.csv', {}).status).toBe('mismatch')
  })
})
