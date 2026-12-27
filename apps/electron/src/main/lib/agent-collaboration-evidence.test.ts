import { describe, expect, test } from 'bun:test'
import { resolve as absolute } from 'node:path'
import type { AssistantMessage, ToolResultMessage } from '@earendil-works/pi-ai/compat'
import type { SDKAssistantMessage, SDKMessage, SDKUserMessage } from '@proma/shared'
import { convertPiMessage } from './adapters/pi-message-adapter'
import { WorkModeCheck } from './adapters/pi-work-mode'
import { delegationReadbacks, readbackKey } from './agent-collaboration-evidence'
import { resolveDelegationOutcome } from './agent-collaboration-result'

const input: SDKUserMessage = { type: 'user', uuid: 'revision', parent_tool_use_id: null,
  message: { content: [{ type: 'text', text: '修复导出的缺列并检查交付副本' }] } }
const answer: SDKAssistantMessage = { type: 'assistant', parent_tool_use_id: null,
  message: { content: [{ type: 'thinking', thinking: '内部信息' }, { type: 'text', text: '已完成' }] } }

function call(id: string, name: string, args: Record<string, unknown> = {}): SDKAssistantMessage {
  return convertPiMessage({
    role: 'assistant', stopReason: 'toolUse',
    content: [{ type: 'toolCall', id, name, arguments: args }],
  } as unknown as AssistantMessage, 'child') as SDKAssistantMessage
}

function result(id: string, isError = false, details?: ToolResultMessage['details'], text = '工具正文不应返回，bun test 通过'): SDKUserMessage {
  return convertPiMessage({
    role: 'toolResult', toolCallId: id, toolName: 'ignored', timestamp: 1,
    isError, details, content: [{ type: 'text', text }],
  }, 'child') as SDKUserMessage
}

const write = call('save', 'write', { path: 'private/order.ts', content: '私密内容' })
const check = call('test', 'powershell', { command: 'bun test ./private/order.test.ts' })
const completed = { status: 'completed', resultSummary: '已完成' } as const
const noChecks = {
  writes: 1, failedWrites: 0, sourceWrites: 1, pageWrites: 0, checksAfterWrite: 0, failedChecksAfterWrite: 0,
  commandsAfterWrite: 0, readsAfterWrite: 0, readbacksAfterWrite: 0, buildsAfterWrite: 0, browserChecksAfterWrite: 0,
}

function resolve(...steps: SDKMessage[]) {
  return resolveDelegationOutcome([input, ...steps, answer], undefined, input.uuid)
}

test('Fusion + Ultra 父会话只用完整交付路径消除提醒，私有比对键不进入公开回执', () => {
  const path = '交付/报到说明.txt'
  const outcome = resolve(call('output', 'write', { path }), result('output'))
  if (outcome.status !== 'completed') throw new Error('应已收取')
  const details = { delegation: { ...outcome, delegationId: 'one', startedAt: 1 } }
  const mirageReadbacks = delegationReadbacks(details)
  expect(mirageReadbacks).toEqual({ one: [readbackKey(path)] })
  expect(JSON.stringify(details)).not.toContain('报到说明')
  expect(JSON.stringify(details)).not.toContain(readbackKey(path))
  for (const delivered of [true, false]) {
    const work = new WorkModeCheck({ enhanced: true, persistent: false, collaboration: true, fusion: true })
    work.record({ toolName: 'mcp__collaboration__continue_delegation', details, mirageReadbacks })
    work.record({ toolName: 'read' }, { path: '草稿/报到说明.txt' })
    work.record({ toolName: 'read' }, { path, limit: 1 })
    if (delivered) work.record({ toolName: 'read' }, { path })
    expect(Boolean(work.check())).toBe(!delivered)
  }
})

function evidence(...steps: SDKMessage[]) {
  const outcome = resolve(...steps)
  if (outcome.status !== 'completed') throw new Error('未收到本轮委派的最终答复')
  return outcome.workEvidence
}

function command(id: string, command: string, exitCode = 0, output?: string): SDKMessage[] {
  return [call(id, 'bash', { command }), result(id, false, { exitCode }, output)]
}

describe('子任务页面只把待查入口的摘要交给父会话', () => {
  const page = (file: string) => 'page:' + readbackKey(file)
  const save = (id: string, path: string) => [call(id, 'write', { path }), result(id)]
  const view = (id: string, url: string) => [call(id, 'BrowserObserve'), result(id, false, { url, elements: [{ role: 'heading' }] })]
  const receive = (...steps: SDKMessage[]) => {
    const outcome = resolve(...steps)
    if (outcome.status !== 'completed') throw new Error('应已收取')
    const details = { delegations: [{ ...outcome, delegationId: 'one', startedAt: 1 }] }
    return { toolName: 'mcp__collaboration__delegate_agents', details, mirageReadbacks: delegationReadbacks(details) }
  }
  const mode = { enhanced: true, persistent: false, collaboration: true, fusion: false }

  test('同页重复修改去重，保留相对和绝对路径的原始形式，回读与查看不能互相抵消', () => {
    const cwd = absolute('离线项目')
    const file = '交付/清单.txt'
    const first = '甲/index.html'
    const second = absolute(cwd, '乙/index.htm')
    const handoff = receive(
      ...save('first', first), ...save('second', second), ...save('same', './甲/index.html'),
      ...save('style', 'style.css'), ...save('file', file),
      call('bad', 'write', { path: '未写入/index.html' }), result('bad', true),
    )
    expect(handoff.mirageReadbacks).toEqual({ one: [readbackKey(file), page(first), page(second)] })
    expect(handoff.details.delegations[0]?.workEvidence).toMatchObject({ pageWrites: 4, unreadFiles: 1, failedWrites: 1 })
    expect(JSON.stringify(handoff.details)).not.toMatch(/index|style|清单|离线项目|page:|[0-9a-f]{64}/)
    expect(delegationReadbacks(structuredClone(handoff.details))).toBeUndefined()
    const actual = receive(...save('a', first), ...save('b', second), ...save('f', file))
    for (const skip of ['a', 'b', 'file', 'none']) {
      const work = new WorkModeCheck(mode, cwd)
      work.record(actual)
      const observe = (route: string) => work.record({ toolName: 'BrowserObserve', details: { url: 'http://localhost/' + route } })
      observe('草稿/index.html')
      observe(file)
      work.record({ toolName: 'read' }, { path: first })
      if (skip !== 'file') work.record({ toolName: 'read' }, { path: file })
      if (skip !== 'a') { observe(first); observe(first) }
      if (skip !== 'b') observe('乙/index.htm')
      expect(Boolean(work.check())).toBe(skip !== 'none')
    }
  })

  test('子会话看过其中一页时只留另一页。多次查看同一个入口和外站均不能代替', () => {
    const files = [...save('a', '甲/index.html'), ...save('b', '乙/index.html')]
    const visited = [...files, ...view('one', 'http://localhost/甲/'), ...view('again', 'http://localhost/甲/index.html'),
      ...view('other', 'https://example.invalid/乙/index.html')]
    const partial = receive(...visited)
    expect(partial.mirageReadbacks).toEqual({ one: [page('乙/index.html')] })
    expect(partial.details.delegations[0]?.workEvidence?.browserChecksAfterWrite).toBe(3)
    const work = new WorkModeCheck(mode)
    work.record(partial)
    expect(work.check()).toContain('子任务写入')
    const complete = receive(...visited, ...view('two', 'http://127.0.0.1/乙/index.html'), ...save('doc', '说明.txt'))
    expect(complete.mirageReadbacks).toEqual({ one: [readbackKey('说明.txt'), 'page:checked'] })
    work.reset()
    work.record(complete)
    work.record({ toolName: 'read' }, { path: '说明.txt' })
    expect(work.check()).toBeUndefined()
  })

  test('受管预览按原始路径匹配，旧标签、写入前发起的查看与单色截图不能确认新版', () => {
    const path = absolute('项目/报告.html')
    const url = 'http://127.0.0.1:4200/103da229-4e81-4fb5-8bfa-4b885b809a51/index.html'
    const initial = [...save('page', path), call('open', 'BrowserPreviewOpen', { path }), result('open', false, { url })]
    expect(receive(...initial, ...view('v', url)).mirageReadbacks).toEqual({ one: ['page:checked'] })
    const stale = [...initial, call('race', 'BrowserObserve'), ...save('again', path), result('race', false, { url }), ...view('old', url)]
    expect(receive(...stale).mirageReadbacks).toEqual({ one: [page(path)] })
    const fresh = [...stale, call('reload', 'BrowserNavigate'), result('reload', false, { url })]
    expect(receive(...fresh, ...view('new', url)).mirageReadbacks).toEqual({ one: ['page:checked'] })
    const shot = call('screen', 'BrowserScreenshot')
    const image = (uniformFrame: boolean) => convertPiMessage({
      role: 'toolResult', toolCallId: 'screen', toolName: 'BrowserScreenshot', timestamp: 1, isError: false,
      details: { url, uniformFrame, bytes: 68 }, content: [{ type: 'image', mimeType: 'image/png',
        data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }],
    }, 'child') as SDKUserMessage
    const blank = receive(...fresh, shot, image(true))
    expect(blank.mirageReadbacks).toEqual({ one: [page(path)] })
    expect(receive(...fresh, shot, result('screen', false, { url, bytes: 68 })).mirageReadbacks).toEqual({ one: [page(path)] })
    expect(receive(...fresh, shot, image(false)).mirageReadbacks).toEqual({ one: ['page:checked'] })
    expect(JSON.stringify(blank)).not.toMatch(/103da229|报告|127\.0\.0\.1/)
  })

  test('子会话画布操作后只认同一文档的实图，不因读到标题或默认首帧而解除主会话缺口', () => {
    const path = absolute('项目/报告.html')
    const url = 'http://127.0.0.1:4200/103da229-4e81-4fb5-8bfa-4b885b809a51/index.html'
    const details = { url, tabId: 'tab', documentGeneration: 3 }
    const first = [...save('page', path), call('open', 'BrowserPreviewOpen', { path }), result('open', false, details),
      call('wheel', 'BrowserScroll', { canvasWheel: true, deltaY: 120 }), result('wheel', false, { ...details, status: 'dispatched' }),
      call('dom', 'BrowserObserve'), result('dom', false, { ...details, elements: [{ role: 'heading' }] })]
    const shot = call('shot', 'BrowserScreenshot')
    const image = (documentGeneration: number) => convertPiMessage({
      role: 'toolResult', toolCallId: 'shot', toolName: 'BrowserScreenshot', timestamp: 1, isError: false,
      details: { ...details, documentGeneration, bytes: 68 }, content: [{ type: 'image', mimeType: 'image/png',
        data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }],
    }, 'child') as SDKUserMessage
    expect(receive(...first).mirageReadbacks).toEqual({ one: [page(path)] })
    expect(receive(...first, shot, image(4)).mirageReadbacks).toEqual({ one: [page(path)] })
    expect(receive(...first, shot, image(3)).mirageReadbacks).toEqual({ one: ['page:checked'] })
  })

  test('只改样式或 SVG 时一次本地页面检查足够，旧回执没有索引时不猜测入口', () => {
    const assets = receive(...save('style', '样式/main.scss'), ...save('logo', '图形/图标.svg'))
    expect(assets.mirageReadbacks).toEqual({ one: ['page:assets'] })
    const html = receive(...save('out', '交付.html'))
    for (const item of [assets, { ...html, mirageReadbacks: undefined }]) {
      const work = new WorkModeCheck(mode)
      work.record(item)
      work.record({ toolName: 'BrowserObserve', details: { url: 'http://localhost/other.html' } })
      expect(Boolean(work.check())).toBe(item !== assets)
    }
    const work = new WorkModeCheck(mode)
    work.record(assets)
    work.record({ toolName: 'BrowserObserve', details: { url: 'https://example.invalid/' } })
    expect(work.check()).toContain('子任务写入')
  })
})

describe('从委派本轮的 Pi 工具回执收集事实', () => {
  test('同样的最终答复可区分无写入、失败写入、成功写入和报错检查，不复述任何工具内容', () => {
    expect(resolve(check, result('test'))).toEqual(completed)
    expect(resolve(write, result('save', true))).toEqual({
      ...completed, workEvidence: { ...noChecks, writes: 0, sourceWrites: 0, failedWrites: 1 },
    })
    expect(resolve(write, result('save'))).toEqual({ ...completed, workEvidence: noChecks })
    expect(resolve(write, result('save'), check, result('test', false, { exitCode: 1, stderr: '私密日志' }),
      call('build', 'bash', { command: 'bun run typecheck' }), result('build', true),
      call('echo', 'bash', { command: 'echo "bun test"' }), result('echo'),
      call('read', 'read', { path: 'private/order.ts' }), result('read'),
      call('failed', 'read'), result('failed', true),
      call('open', 'BrowserNavigate'), result('open'),
      call('page', 'BrowserExtract'), result('page', false, { result: { ok: false, url: 'https://example.invalid/?secret' } }),
      call('screen', 'BrowserScreenshot'), result('screen'),
      call('inspect', 'BrowserObserve'), result('inspect', false, { ok: false }),
    )).toEqual({
      ...completed,
      workEvidence: {
        writes: 1, failedWrites: 0, sourceWrites: 1, pageWrites: 0, checksAfterWrite: 5, failedChecksAfterWrite: 4, unresolvedChecks: 2,
        commandsAfterWrite: 3, readsAfterWrite: 1, readbacksAfterWrite: 1, buildsAfterWrite: 1, browserChecksAfterWrite: 3,
      },
    })
  })

  test('最后一次成功写入重置检查，失败写入不覆盖已记录事实，同批并行的检查不算写后检查', () => {
    const batch: SDKAssistantMessage = { ...write, message: { content: [
      ...call('edit', 'edit', { path: 'order.ts', edits: [{ oldText: 'a', newText: 'b' }, { oldText: 'c', newText: 'd' }] }).message.content,
      ...check.message.content,
    ] } }
    expect(resolve(write, result('save'), call('first', 'bash', { command: 'bun test' }), result('first', true),
      batch, result('edit'), result('test'), call('retry', 'bash', { command: 'bun test' }), result('retry'),
      call('denied', 'edit'), result('denied', true),
    )).toEqual({ ...completed, workEvidence: {
      ...noChecks, writes: 2, sourceWrites: 2, failedWrites: 1, commandsAfterWrite: 1, checksAfterWrite: 1,
    } })
  })

  test('写后回读按本轮完整路径比对，同名旧稿、失败写入、残缺或不符的副本不充当回读', () => {
    const draft = { path: '稿件/订单.csv' }
    const delivery = { path: '交付/订单.csv' }
    const steps = [
      call('csv', 'write', delivery), result('csv'),
      call('old', 'read', draft), result('old'),
      call('failed', 'write', { path: '目录/失败.js' }), result('failed', true),
      call('other', 'read', { path: '目录/失败.js' }), result('other'),
      call('partial', 'read', delivery), result('partial', false, { artifactCheck: { status: 'incomplete' } }),
      call('wrong', 'read', delivery), result('wrong', false, { artifactCheck: { status: 'mismatch' } }),
    ]
    const workEvidence = { ...noChecks, sourceWrites: 0, failedWrites: 1, readsAfterWrite: 4 }
    expect(resolve(...steps)).toEqual({ ...completed, workEvidence: { ...workEvidence, unreadFiles: 1 } })
    expect(resolve(...steps, call('correct', 'Read', { file_path: './交付/订单.csv' }), result('correct')))
      .toEqual({ ...completed, workEvidence: { ...workEvidence, readsAfterWrite: 5, readbacksAfterWrite: 1, unreadFiles: 0 } })
  })

  test('多份成品各看最后一次写入，回读 A 后再写入并回读 B 不丢 A 的证据，改源码后也不要求重读', () => {
    const a = { path: '交付/甲.csv' }
    const b = { path: '交付/乙.csv' }
    const both = [
      call('a', 'write', a), result('a'), call('seeA', 'read', a), result('seeA'),
      call('b', 'write', b), result('b'), call('seeB', 'read', b), result('seeB'),
    ]
    expect(evidence(...both)).toEqual({ ...noChecks, writes: 2, sourceWrites: 0, readsAfterWrite: 1, readbacksAfterWrite: 1, unreadFiles: 0 })
    expect(evidence(...both, write, result('save'), check, result('test'))).toEqual({
      ...noChecks, writes: 3, commandsAfterWrite: 1, checksAfterWrite: 1, unreadFiles: 0,
    })
    const revised = [...both, call('edit', 'edit', a), result('edit'), call('saveA', 'write', { path: './交付/甲.csv' }), result('saveA')]
    expect(evidence(...revised, call('onlyB', 'read', b), result('onlyB'))).toMatchObject({ unreadFiles: 1, readbacksAfterWrite: 1 })
    expect(evidence(...revised, call('alsoB', 'edit', b), result('alsoB'))).toMatchObject({ unreadFiles: 2 })
    expect(evidence(...revised, call('newA', 'read', { ...a, offset: 1 }), result('newA'))).toMatchObject({ unreadFiles: 0 })
  })

  test('带分页、截断、模型不支持、失败的读取不算完整回读，结构核对通过也不能抵消截断', () => {
    const file = { path: 'private/交付.json' }
    const steps = [
      call('out', 'write', file), result('out'),
      call('limited', 'read', { ...file, limit: 5 }), result('limited'),
      call('offset', 'read', { ...file, offset: 2 }), result('offset'),
      call('failed', 'read', file), result('failed', true),
      call('unsupported', 'read', file), result('unsupported', false, { imageUnsupportedByModel: 'text' }),
      call('short', 'read', file), result('short', false, { truncation: { truncated: true }, artifactCheck: { status: 'matched' } }),
    ]
    expect(evidence(...steps)).toEqual({ ...noChecks, sourceWrites: 0, readsAfterWrite: 4, unreadFiles: 1 })
    expect(evidence(...steps, call('full', 'read', file), result('full', false, { artifactCheck: { status: 'matched' } })))
      .toMatchObject({ readsAfterWrite: 5, readbacksAfterWrite: 1, unreadFiles: 0 })
  })

  test('并行读取遇新写入，只能核对发起时已写完且其后未改过的文件', () => {
    const a = { path: '交付/甲.csv' }
    const pending = [call('a', 'write', a), result('a'), call('pending', 'read', a)]
    expect(evidence(...pending, call('rewrite', 'edit', a), result('rewrite'), result('pending')))
      .toMatchObject({ unreadFiles: 1, readbacksAfterWrite: 0 })
    expect(evidence(...pending, call('b', 'write', { path: '交付/乙.csv' }), result('b'), result('pending')))
      .toMatchObject({ unreadFiles: 1, readbacksAfterWrite: 0 })
    expect(evidence(call('a', 'write', a), call('early', 'read', a), result('a'), result('early')))
      .toMatchObject({ unreadFiles: 1, readbacksAfterWrite: 0 })
  })

  test('写前失败、另改文件、换目录或用例都保留原失败，同命令成功复验才逐项消除', () => {
    const testA = 'cd private && bun test ./order.test.ts -t A'
    const testB = 'cd private && bun test ./order.test.ts -t B'
    const first = command('first', testA, 1)
    expect(evidence(...first)).toEqual({ ...noChecks, writes: 0, sourceWrites: 0, unresolvedChecks: 1 })
    expect(evidence(...first, ...command('ok', testA))).toBeUndefined()
    const another = [
      ...first, write, result('save'),
      ...command('b', testB, 1), ...command('bAgain', testB, 1),
      ...command('other', 'cd public && bun test ./order.test.ts -t A'), ...command('all', 'bun test'),
    ]
    expect(evidence(...another)).toEqual({ ...noChecks, commandsAfterWrite: 4, checksAfterWrite: 4, failedChecksAfterWrite: 1, unresolvedChecks: 2 })
    const more = [...another, call('another', 'write', { path: 'another.ts' }), result('another'), ...command('repairA', testA)]
    expect(evidence(...more)).toMatchObject({ unresolvedChecks: 1, failedChecksAfterWrite: 0 })
    expect(evidence(...more, ...command('repairB', '  ' + testB + '  '))).toEqual({
      ...noChecks, writes: 2, sourceWrites: 2, commandsAfterWrite: 2, checksAfterWrite: 2,
    })
  })

  test('空跑按失败去重，退出码 0、旧 SDK 字符串和不同命令的成功都不能当复验', () => {
    const name = 'bun test ./private/order.test.ts'
    const zero = [write, result('save'), ...command('first', name, 0, 'private\n  0 pass\n  0 fail')]
    const legacy: SDKUserMessage = { type: 'user', parent_tool_use_id: null, message: { content: [
      { type: 'tool_result', tool_use_id: 'legacy', content: 'No tests found in private', is_error: false },
    ] } }
    expect(evidence(...zero)).toEqual({ ...noChecks, commandsAfterWrite: 1, checksAfterWrite: 1, unresolvedChecks: 1, failedChecksAfterWrite: 1 })
    const retried = [...zero, call('legacy', 'PowerShell', { command: name }), legacy, ...command('other', 'bun run build', 0, '0 pass')]
    expect(evidence(...retried)).toMatchObject({ unresolvedChecks: 1, failedChecksAfterWrite: 1, buildsAfterWrite: 1 })
    expect(evidence(...retried, ...command('fixed', name, 0, '1 pass\n0 fail'))).toEqual({
      ...noChecks, commandsAfterWrite: 4, checksAfterWrite: 4, buildsAfterWrite: 1,
    })
  })

  test('同批并行成功不能消除另一调用的失败，同一项复验通过也不会消除浏览器或其它命令的错误', () => {
    const failing = [
      write, result('save'), check, call('parallel', 'bash', { command: 'bun test ./private/order.test.ts' }),
      result('test', true), result('parallel'), ...command('build', 'bun run build', 1),
      call('observe', 'BrowserObserve'), result('observe', false, { ok: false }),
    ]
    expect(evidence(...failing)).toMatchObject({ failedChecksAfterWrite: 3, unresolvedChecks: 2 })
    const retry = [...failing, ...command('fixed', 'bun test ./private/order.test.ts')]
    expect(evidence(...retry)).toMatchObject({ failedChecksAfterWrite: 2, unresolvedChecks: 1 })
    expect(evidence(...retry, ...command('built', 'bun run build'))).toEqual({
      ...noChecks, checksAfterWrite: 6, commandsAfterWrite: 5, buildsAfterWrite: 2, browserChecksAfterWrite: 1, failedChecksAfterWrite: 1,
    })
  })

  test('不同实现按路径累计，重复写入和测试源码不凑数，多项局部用例及构建通过仍未见贯通检查', () => {
    const single = [
      write, result('save'), call('same', 'edit', { path: './private/order.ts' }), result('same'),
      call('spec', 'write', { path: 'private/order.test.ts' }), result('spec'),
      call('fixture', 'write', { path: 'src/__tests__/fixture.ts' }), result('fixture'),
      check, result('test'),
    ]
    expect(evidence(...single)).not.toHaveProperty('focusedOnly')
    const multiple = [...single, call('next', 'write', { path: 'public/order.ts' }), result('next')]
    expect(evidence(...multiple)).not.toHaveProperty('focusedOnly')
    const partial = [...multiple, ...command('one', 'bun test ./public/order.test.ts'), ...command('two', 'bun test -t second'),
      ...command('type', 'bun run typecheck')]
    expect(evidence(...partial)).toMatchObject({ focusedOnly: 2, sourceWrites: 5, checksAfterWrite: 3, buildsAfterWrite: 1 })
    const empty = [...partial, ...command('empty', 'bun test', 0, 'Ran 0 tests')]
    expect(evidence(...empty)).toMatchObject({ focusedOnly: 2, unresolvedChecks: 1 })
    const broad = [...empty, ...command('wide', 'bun test')]
    expect(evidence(...broad)).not.toHaveProperty('focusedOnly')
    expect(evidence(...broad, call('third', 'edit', { path: 'other.ts' }), result('third'), ...command('last', 'bun test -t other')))
      .not.toHaveProperty('focusedOnly')
    expect(evidence(...partial, ...command('integration', 'bun test ./private/order.integration.test.ts')))
      .not.toHaveProperty('focusedOnly')
  })

  test('仅识别真实检查，隐藏路径、筛选词、命令、正文、工具 ID 与内部思考，所有回执字段均为数字', () => {
    const report = evidence(
      write, result('save'), call('secret', 'write', { path: '私密/交付.txt' }), result('secret'),
      ...command('echo', 'echo "bun test"', 1, 'No tests found'),
      ...command('list', 'bun test --list', 1), ...command('pipe', 'bun test | cat', 1),
      ...command('shell', 'test -e private', 1), ...command('real', 'bun test -t sensitive', 1, '私密日志'),
    )
    expect(report).toEqual({ ...noChecks, writes: 2, commandsAfterWrite: 5, checksAfterWrite: 1, failedChecksAfterWrite: 1, unresolvedChecks: 1, unreadFiles: 1 })
    expect(Object.values(report ?? {}).every(value => Number.isInteger(value))).toBe(true)
    expect(JSON.stringify(report)).not.toMatch(/私密|内部|private|工具正文|sensitive|secret|bun test/)
  })

  test('写入页面和源码分开统计，浏览器点击必须带等待结果，超时与条件不符计入报错', () => {
    expect(resolve(write, result('save'), call('html', 'write', { path: 'index.html' }), result('html'),
      call('click', 'BrowserAct'), result('click'),
      call('action', 'BrowserAct'), result('action', false, { wait: { matched: false } }),
      call('timeout', 'BrowserWaitFor'), result('timeout', false, { matched: false }),
      call('ok', 'BrowserAct'), result('ok', false, { wait: { matched: true } }),
    )).toEqual({ ...completed, workEvidence: {
      ...noChecks, writes: 2, pageWrites: 1, checksAfterWrite: 3, browserChecksAfterWrite: 3, failedChecksAfterWrite: 2,
    } })
  })

  test('工具 ID 只配对一次，孤立、重放、嵌套、合成、未完成或其他轮次的消息均不补足证据', () => {
    expect(resolve(write, result('save'), write, result('save'), result('save', true), check, result('unknown')))
      .toEqual({ ...completed, workEvidence: noChecks })
    for (const flag of [{ isReplay: true }, { _partial: true }, { parent_tool_use_id: 'nested' }]) {
      expect(resolve({ ...write, ...flag }, result('save'))).toEqual(completed)
      expect(resolve(write, { ...result('save'), ...flag })).toEqual(completed)
    }
    expect(resolve(result('save'), write, { ...result('save'), isSynthetic: true })).toEqual(completed)
    expect(resolve(write, call('save', 'read'), result('save'))).toEqual(completed)
    expect(resolve(call('proxy', 'mcp__custom__Write'), result('proxy'))).toEqual(completed)
    expect(resolveDelegationOutcome([
      { ...input, uuid: 'draft' }, write, result('save'), answer,
      input, result('save'), check, answer,
      { ...input, uuid: 'private' }, result('test'), write, result('save'), answer,
    ], undefined, input.uuid)).toEqual(completed)
    expect(resolveDelegationOutcome([input, write, result('save'), answer])).toEqual(completed)
  })
})
