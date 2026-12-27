import { build } from 'esbuild'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { PI_SDK_VERSION } from '../src/main/lib/adapters/pi-sdk'

const packageName = '@earendil-works/pi-coding-agent'
const source = dirname(fileURLToPath(import.meta.resolve(packageName)))
const ai = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-ai')))
// 只引入桌面 Agent 所用的程序接口，避免每次启动都解析 CLI 和交互终端界面。
const entry = [
  'export const builtWithPi = ' + JSON.stringify(PI_SDK_VERSION),
  'export * as piAi from "@earendil-works/pi-ai/compat"',
  'export { Agent as coreAgent } from "@earendil-works/pi-agent-core"',
  'export { VERSION, getPackageDir, getAgentDir } from "./config.js"',
  'export { createAgentSession } from "./core/sdk.js"',
  'export { SessionManager } from "./core/session-manager.js"',
  'export { ModelRuntime } from "./core/model-runtime.js"',
  'export { SettingsManager } from "./core/settings-manager.js"',
  'export { DefaultResourceLoader } from "./core/resource-loader.js"',
  'export { defineTool } from "./core/extensions/types.js"',
  'export { createReadToolDefinition, createWriteToolDefinition, createBashToolDefinition, createPowerShellToolDefinition, createEditToolDefinition, createFindToolDefinition, createGrepToolDefinition, createLsToolDefinition } from "./core/tools/index.js"',
].join('\n')

// 这四个模块依赖自身所在位置。保留原文件以便解析 package.json、Worker、WASM 和动态扩展。
const nativeFiles = new Set(['config.js', 'utils/image-resize.js', 'utils/photon.js', 'core/extensions/loader.js'])

export async function buildPiSdk(outfile: string) {
  for (const directory of [source, ai]) {
    const { version } = JSON.parse(readFileSync(resolve(directory, '../package.json'), 'utf8')) as { version: string }
    if (version !== PI_SDK_VERSION) {
      throw new Error('Pi ' + version + ' 与已验证的 ' + PI_SDK_VERSION + ' 不同，请复核 SDK 导出和动态资源路径。')
    }
  }
  return build({
    stdin: { contents: entry, resolveDir: source, sourcefile: 'pi-sdk-entry.mjs' },
    outfile, bundle: true, platform: 'node', target: 'node22', format: 'esm', metafile: true,
    // pi-ai 和 Agent 使用同一份注册表。保留原生 TUI 的路径，以及由外部扩展加载器共用的 MCP。
    external: ['@earendil-works/pi-tui', '@earendil-works/pi-mcp', 'sharp', 'ws'],
    banner: { js: 'import {createRequire as __piRequire} from "node:module"; const require=__piRequire(import.meta.url);' },
    plugins: [{
      name: 'pi-sdk-native-paths',
      setup(context) {
        context.onResolve({ filter: /^\..*\.js$/ }, ({ path, resolveDir, kind }) => {
          const target = resolve(resolveDir, path)
          const file = relative(source, target).replaceAll('\\', '/')
          if (nativeFiles.has(file)) {
            return { path: '../node_modules/' + packageName + '/dist/' + file, external: true }
          }
          // 常用的 OpenAI 兼容协议与请求库一同编译，但仍按需调用。其它渠道和 OAuth 保留
          // 各自的惰性加载入口，尤其是按 import.meta.url 定位资源的 Bedrock 与 OAuth。
          const module = relative(ai, target).replaceAll('\\', '/')
          if (module.startsWith('../')) return
          if (module === 'auth/oauth/load.js' || module === 'api/bedrock-converse-stream.lazy.js'
            || (kind === 'dynamic-import' && !/^api\/openai-(?:codex-responses|completions|responses)\.js$/.test(module))) {
            return { path: '../node_modules/@earendil-works/pi-ai/dist/' + module, external: true }
          }
        })
      },
    }],
  })
}

if (import.meta.main) {
  await buildPiSdk(resolve(import.meta.dir, '../dist/pi-sdk.mjs'))
  console.log('[Pi] 已构建桌面 SDK 入口')
}
