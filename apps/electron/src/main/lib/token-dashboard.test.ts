import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildTokenUsageReport, deduplicateHistory, parseSessionUsage, type UsageRecord } from './token-usage-report'
import { readTokenModelPrices, setTokenModelPrice } from './token-model-prices'

const time = (day: number, hour: number, minute = 0): number => new Date(2026, 10, day, hour, minute).getTime()
const now = time(9, 17)
const usage = (session: string, t: number, input: number, cacheRead = 0, model = 'custom'): UsageRecord =>
  ({ session, t, model, kind: 'agent', input, output: 0, cacheRead, cacheWrite: 0 })
const temp: string[] = []
afterEach(() => { for (const path of temp.splice(0)) rmSync(path, { recursive: true, force: true }) })

describe('正式用量页', () => {
  test('Given 三代会话和跨日模型 When 切换周期或单日 Then 父会话、子和每组模型都守恒', () => {
    const records = [usage('p',time(8,10),100),usage('c',time(9,14),2,30),usage('g',time(9,15),7,0,'second'),usage('other',time(9,16),9)]
    const meta = { p:{title:'主'},c:{title:'子',parentSessionId:'p'},g:{title:'孙',parentSessionId:'c'},other:{title:'其他'} }
    const report = buildTokenUsageReport(records,meta,'all',now,new Map(),'2026-11-09')
    expect(report.totals.total).toBe(148)
    expect(report.selectedDay?.totals.total).toBe(48)
    for (const scope of [report, report.selectedDay!]) {
      expect(scope.sessions.reduce((s,r) => s+r.total,0)).toBe(scope.totals.total)
      for (const row of scope.sessions) {
        expect(row.ownTotal + row.children.reduce((s,c) => s+c.total,0)).toBe(row.total)
        for (const member of [row, ...row.children]) expect(member.models.reduce((s,m) => s+m.total,0)).toBe(member.total)
      }
    }
    expect(report.selectedDay!.sessions[0]).toMatchObject({sessionId:'p', ownTotal:0,total:39})
    expect(report.selectedDay!.byModel[0]!.modelId).toBe('custom')
  })
  test('Given 不同输入量、空白日、长休息和缺少时刻的旧记录 When 算平时 Then 活跃日中位数和加权命中率不受今天或文件时间干扰', () => {
    const records = [usage('p',time(7,10),1,9),usage('p',time(7,10,20),10),usage('p',time(7,19),10),
      usage('p',time(6,12),100,900),{...usage('p',time(6,12,20),0,100),estimatedTime:true},
      usage('p',time(9,15),99999),usage('p',now+60000,123)]
    const r=buildTokenUsageReport(records,{},'today',now)
    expect(r.baseline).toMatchObject({activeDays:2,durationDays:1,dailyTokens:(30+1100)/2,minutes:20})
    expect(r.baseline.hitRate).toBeCloseTo(1009/1130)
    expect(r.activeDays).toBe(1)
    expect(r.lastRecordAt).toBe(time(9,15))
    expect(buildTokenUsageReport([],{},'all',now).baseline.hitRate).toBeUndefined()
  })
  test('Given 分支历史副本、同 ID 在另一时刻使用、缺失归属或循环 When 汇总 Then 保留独立请求且不会无限追溯', () => {
    const r={...usage('original',time(7,16),100),requestId:'id'}
    const meta={original:{title:'原会话',createdAt:time(1,1)},copy:{title:'分支',createdAt:time(8,1)}}
    const result=deduplicateHistory([{...r,session:'copy'},r,{...r,t:time(8,16)}],meta)
    expect(result).toHaveLength(2)
    expect(result[0]!.session).toBe('original')
    const cycle=buildTokenUsageReport([usage('a',now,8),usage('b',now,11)],{a:{title:'A',parentSessionId:'b'},b:{title:'B',parentSessionId:'a'}},'all',now)
    expect(cycle.sessions).toHaveLength(1)
    expect(cycle.sessions[0]!.total).toBe(19)
  })
  test('Given 本机保存四项单价 When 重新读取和改另一模型 Then 精确重算周期、当天、子模型，免费与未计价可区分', () => {
    const dir=mkdtempSync(join(tmpdir(),'mirage-token-prices-')); temp.push(dir)
    const records=[{...usage('c',now,1e6,3e6),output:2e6,cacheWrite:4e6},usage('p',now,500,0,'unknown')]
    const meta={p:{title:'主'},c:{title:'子',parentSessionId:'p'}}
    expect(buildTokenUsageReport(records,meta,'all',now).totals.unpricedModels).toBe(2)
    setTokenModelPrice(dir,'custom',{input:1,output:2,cacheRead:3,cacheWrite:4})
    setTokenModelPrice(dir,'free',{input:0,output:0,cacheRead:0,cacheWrite:0})
    expect(() => setTokenModelPrice(dir,'custom',{input:-1,output:0,cacheRead:0,cacheWrite:0})).toThrow()
    const prices=readTokenModelPrices(dir)
    expect(prices.size).toBe(2)
    const r=buildTokenUsageReport(records,meta,'all',now,prices,'2026-11-09')
    expect(r.totals).toMatchObject({total:10000500,cost:30,unpricedModels:1})
    expect(r.selectedDay!.sessions[0]!.children[0]!.cost).toBe(30)
    expect(r.byModel[0]!.unitPrice?.cacheWrite).toBe(4)
  })
  test('Given 普通 Chat 的多次真实请求回执 When 读取 JSONL Then 按请求各自时间归属，不估算旧消息', () => {
    const row={role:'assistant',id:'a',model:'m',tokenUsage:[{at:time(8,23,59),input:3,output:9},{at:time(9,0,1),cacheRead:4}]}
    const result=parseSessionUsage([row,row,{role:'assistant',id:'no-receipt',content:'hi'}].map(v=>JSON.stringify(v)).join('\n'),'chat','chat',now)
    expect(result).toHaveLength(2)
    expect(buildTokenUsageReport(result,{},'today',now).totals.total).toBe(4)
  })
})
