import { expect, test } from 'bun:test'
import { deliveryKind, isFocusedTest, isTestSource, noTestsRan, verificationCommand, VerificationHistory } from './agent-verification-command'

test('给定运行类检查与静态工具，保留具体目标、目录和筛选条件供同项复验', () => {
  for (const command of [
    'bun test test/records.test.ts', 'npm run test:ui', 'pnpm exec vitest run', 'uv run pytest -q',
    'yarn e2e', 'node --test', 'go test ./...', 'python -m unittest', 'python3.12 -m pytest -k late',
    'cargo test', 'bun run e2e', 'node scripts/verify.mjs', 'npx playwright test',
    'cd "client app" && bun test', 'python smoke.py', 'deno test --allow-read', 'bun run test:orders', 'bun run scripts/smoke.ts', 'bun x tsx test/verify.ts',
  ]) expect(verificationCommand('  ' + command + ' ')).toEqual({ kind: 'test', key: command })
  for (const command of ['bun run electron:build', 'cargo check', 'npx tsc --noEmit', 'make lint', 'dotnet build', 'npm run typecheck']) {
    expect(verificationCommand(command)).toEqual({ kind: 'build', key: command })
  }
  expect(verificationCommand('cd A && bun test')?.key).not.toEqual(verificationCommand('cd B && bun test')?.key)
})

test('给定没跑到的命令、Shell 条件或查看帮助，不将它们误当执行证据', () => {
  for (const command of [
    undefined, 42, '', 'test -f index.html', 'test', 'true || bun test', 'echo bun test',
    'cat <<EOF\nbun test\nEOF', 'bun test || true', 'bun test; echo ok', 'bun test | tee result.log',
    'echo "&& bun test"', 'pytest --collect-only', 'vitest --version', 'node latest.js',
    'python contest.py', 'node --version', 'bun run testability', 'bun run testing', 'bun test --help', 'bun test --dry-run', 'pytest --co', 'jest --listTests=true',
  ]) expect(verificationCommand(command)).toBeUndefined()
})

test('回读源码和页面不代替实际运行，数据和说明独立核对', () => {
  expect(deliveryKind('client.test.TSX')).toBe('source')
  expect(deliveryKind('server/main.py')).toBe('source')
  expect(deliveryKind('site/INDEX.HTML')).toBe('page')
  expect(deliveryKind('src/ui.scss')).toBe('page')
  expect(deliveryKind('report.html.json')).toBe('file')
})

test('局部筛选不是贯通检查，单测自身不另算一个实现模块', () => {
  for (const command of [
    'bun test ./orders.test.ts', 'cd e2e && python -m pytest test_items.py', 'vitest run src/shop.spec.js',
    'bun run test:unit', 'bun test -t 选项', 'pytest -k paid', 'node --test --test-name-pattern=fast',
  ]) expect(isFocusedTest(command)).toBe(true)
  for (const command of [
    'bun test', 'bun test ./cart.integration.test.ts', 'bun run test:e2e', 'bun test tests/acceptance/save.test.js',
    'pytest tests/test_integration.py', 'node scripts/smoke.js', 'bun run test', 'cargo test',
  ]) expect(isFocusedTest(command)).toBe(false)
  for (const file of ['app.test.ts', 'src/__tests__/abc.tsx', 'spec/orders.ts', 'a_test.go', 'test_users.py']) {
    expect(isTestSource(file)).toBe(true)
  }
  for (const file of ['editor.tsx', 'ticket.py', 'latest.ts', 'testing-service.ts']) expect(isTestSource(file)).toBe(false)
})

test('允许空跑时的成功退出码不充当已经跑过测试的证据', () => {
  for (const text of ['0 pass\n0 fail', 'No tests found, exiting with code 0', 'collected 0 items', '# tests 0', 'Ran 0 tests in 0.000s']) {
    expect(noTestsRan([{ type: 'text', text }])).toBe(true)
  }
  expect(noTestsRan([{ type: 'text', text: '10 pass\n0 fail' }])).toBe(false)
  expect(noTestsRan([{ type: 'text', text: 'pass: 正确处理 No tests found' }])).toBe(false)
})

test('单文件先复现，全套逐项通过后不重复验收。重名、不同目录、少跑一项或并发先发起的均不抵消', () => {
  const history = new VerificationHistory()
  const command = verificationCommand('bun test ./regression.test.js')!
  const full = verificationCommand('bun test')!
  const before = 'bun test v1.3.14\nregression.test.js:\n(fail) 旧回执 [0.2ms]\n(fail) 同名项 [0.6ms]\n0 pass\n2 fail'
  const fixed = 'bun test v1.3.14\nregression.test.js:\n(pass) 旧回执 [1.9ms]\n(pass) 同名项 [0.3ms]\npublic.test.js:\n(pass) 正常\n3 pass\n0 fail'
  history.record(command, true, before)
  history.record(full, false, fixed.replace('regression.test.js:', 'other.test.js:'))
  history.record(full, false, fixed.replace('同名项', '另一项'))
  history.record(verificationCommand('cd desktop && bun test')!, false, fixed)
  history.record(full, false, fixed, 0)
  expect(history.failures.size).toBe(1)
  history.record(full, false, [{ type: 'text', text: fixed }])
  expect(history.failures.size).toBe(0)
})
