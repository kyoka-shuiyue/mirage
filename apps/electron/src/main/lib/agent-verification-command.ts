/**
 * 仅识别检查的线索。不能用来放行命令，也不把工具运行成功当成产品合格。
 * key 只在本轮内存里比较，不返回给模型。保留工作目录、筛选项和大小写。
 */
export interface VerificationCommand {
  kind: 'build' | 'test'
  key: string
}

export function deliveryKind(file: string): 'source' | 'page' | 'file' {
  if (/\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|swift|c(?:pp|s)?|sh|ps1|vue|svelte|rb|php|dart|sql)$/i.test(file)) return 'source'
  if (/\.(?:html?|css|scss|sass|less|svg)$/i.test(file)) return 'page'
  return 'file'
}

const staticTools = /^(?:build|typecheck|type-check|lint|tsc|eslint|check|mypy|ruff)$/i
const runtimeTools = /^(?:test|tests|verify|smoke|e2e|pytest|vitest|jest|mocha|playwright|cypress|unittest)$/i
const runner = /^(?:bun|npm|pnpm|yarn|deno|npx|bunx|cargo|go|dotnet|uv|make)$/i
const testFile = /(?:^|[/\\._-])(?:test|tests|spec|smoke|verify|check|playwright|e2e)(?:[._-][\w.-]*)?\.(?:[cm]?[jt]sx?|py)$/i

/** 同一模块和它的单测只算一个实现。这里只用于判断是否值得提醒联调。 */
export function isTestSource(path: string): boolean {
  return testFile.test(path) || /(?:^|[/\\])(?:__tests__|tests?|specs?)[/\\]|_test\.go$|(?:Test|Tests)\.(?:java|kt|cs|swift)$/i.test(path)
}

/** 明确只跑了局部用例时，不能据此推断多个模块已串通。其余情况不猜测脚本内部的覆盖率。 */
export function isFocusedTest(command: string): boolean {
  const args = command.split('&&').at(-1)?.trim() ?? command
  if (/(?:^|[\s:/\\._-])(?:integration|e2e|end-to-end|acceptance|smoke|playwright|cypress)(?:$|[\s:/\\._-])/i.test(args)) return false
  return /(?:^|\s)(?:-k|-t|--filter|--test-name-pattern|--testPathPattern|--grep)(?:\s|=)|\btests?:[\w-]+|\bunit\b/i.test(args)
    || args.split(/\s+/).some(part => testFile.test(part.replace(/^['"]|['"]$/g, '')))
}

function testOutput(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.flatMap((block: unknown) => block && typeof block === 'object'
    && 'type' in block && block.type === 'text' && 'text' in block && typeof block.text === 'string' ? [block.text] : []).join('\n')
}

/** 进程可因允许空测试而以 0 退出。只采信测试器明确的空跑摘要，不转述命令输出。 */
export function noTestsRan(content: unknown): boolean {
  return /^\s*(?:0 pass\b|no tests? (?:found|ran|collected)\b|collected 0 items?\b|ran 0 tests?\b|# tests 0\b)/im.test(testOutput(content))
}

// 同目录下，单跑失败而全量通过很常见。只接受完整的 Bun 用例明细和一致的汇总。
// 其他测试器、跳过的用例、截断、重名或额外运行参数，均保留严格的同命令复验。
function bunCases(command: string, output: string, status: 'pass' | 'fail'): Set<string> | undefined {
  const match = command.match(/^(?:(cd .+?)\s*&&\s*)?bun test(?:\s+(?!-)\S+)*$/i)
  if (!match || !/^bun test v[\d.]+/m.test(output)) return
  const summary = output.match(/^\s*(\d+) fail\s*$/m)
  if (!summary || (status === 'pass' && Number(summary[1]) > 0)) return
  const count = status === 'fail' ? Number(summary[1]) : Number(output.match(/^\s*(\d+) pass\s*$/m)?.[1])
  if (!count || count > 2000) return
  const cases = new Set<string>()
  let file: string | undefined
  for (const line of output.split(/\r?\n/)) {
    const header = line.match(/^(\S.*\.(?:[cm]?[jt]sx?)):\s*$/)
    if (header) file = header[1]?.replaceAll('\\', '/').replace(/^\.\//, '')
    if (!file || !line.startsWith('(' + status + ') ')) continue
    const name = line.slice(7).replace(/\s+\[[\d.]+m?s\]\s*$/, '')
    cases.add(JSON.stringify([match[1], file, name]))
  }
  return cases.size === count ? cases : undefined
}

interface FailedCheck {
  issue: 'failed' | 'empty'
  at: number
  cases?: Set<string>
}

/** 本轮内存中的复验依据。并发调用只能消除它开始时已经发生的失败。 */
export class VerificationHistory {
  readonly failures = new Map<string, FailedCheck>()
  revision = 0

  reset(): void {
    this.failures.clear()
    this.revision = 0
  }

  record(command: VerificationCommand, error: boolean, content: unknown, started = this.revision): boolean {
    const { key, kind } = command
    const output = kind === 'test' ? testOutput(content) : ''
    if (error || noTestsRan(output)) {
      this.failures.set(key, { issue: error ? 'failed' : 'empty', at: ++this.revision, cases: bunCases(key, output, 'fail') })
      return false
    }
    if (!this.failures.size) return true
    const passed = bunCases(key, output, 'pass')
    for (const [prior, failure] of this.failures) {
      if (failure.at > started) continue
      if (prior === key || (passed && failure.cases && [...failure.cases].every(test => passed.has(test)))) {
        this.failures.delete(prior)
      }
    }
    return true
  }
}

export function verificationCommand(input: unknown): VerificationCommand | undefined {
  if (typeof input !== 'string' || input.length > 4096) return
  const key = input.trim()
  // 只接受单一命令或成功切换目录后的命令。短路分支、管道、重定向等无法由整体退出码判别。
  const command = key.replace(/^cd[ \t]+(?:"[^"\r\n]+"|'[^'\r\n]+'|[^\s;&|]+)[ \t]*&&[ \t]*/i, '')
  if (!command || /[\r\n;&|<>]/.test(command)) return
  const parts = command.split(/\s+/)
  if (parts.some(part => /^(?:--(?:help|version|list|listTests|collect-only|co|dry-run)(?:=true)?|-h|-V)$/.test(part))) return
  const [program = ''] = parts
  const wrapped = runner.test(program)
  const start = wrapped ? /^(?:run|exec|x)$/i.test(parts[1] ?? '') ? 2 : 1 : 0
  const tool = parts[start] ?? ''
  const interpreter = /^(?:python(?:\d+(?:\.\d+)*)?|py|node|tsx)$/i.test(tool)
  if (interpreter || /^bun$/i.test(program)) {
    const index = interpreter ? start + 1 : start
    const arg = parts[index]?.replace(/^['"]|['"]$/g, '')
    if (/^node$/i.test(tool) && arg === '--test') return { kind: 'test', key }
    if (arg === '-m' && /^(?:pytest|unittest)$/.test(parts[index + 1] ?? '')) return { kind: 'test', key }
    if (arg && !arg.startsWith('-') && testFile.test(arg)) {
      return { kind: 'test', key }
    }
  }
  // 裸 test 是 Shell 条件表达式。脚本名只按完整冒号段落识别，静态检查优先。
  const names = wrapped ? tool.split(':') : [tool]
  if (names.some(name => staticTools.test(name))) return { kind: 'build', key }
  if (names.some(name => runtimeTools.test(name)) && (wrapped || !/^tests?$/i.test(tool))) return { kind: 'test', key }
  return
}
