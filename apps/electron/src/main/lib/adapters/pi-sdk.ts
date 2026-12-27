import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// 预构建入口由脚本按照这个版本的模块组织编译。与本机依赖版本不符时不能混用。
export const PI_SDK_VERSION = '1.10.0'
type PiModule = typeof import('@earendil-works/pi-coding-agent')
export type PiSdk = Pick<PiModule,
  | 'ModelRuntime' | 'SessionManager' | 'SettingsManager' | 'DefaultResourceLoader'
  | 'createAgentSession' | 'defineTool'
  | 'createReadToolDefinition' | 'createWriteToolDefinition' | 'createEditToolDefinition'
  | 'createGrepToolDefinition' | 'createFindToolDefinition' | 'createLsToolDefinition'
  | 'createBashToolDefinition' | 'createPowerShellToolDefinition'
>

export function resolvePiSdkBundle(directory: string): string | undefined {
  const file = join(directory, 'pi-sdk.mjs')
  if (!existsSync(file)) return
  // 源码测试、未同步运行依赖的开发目录、升级后仍有旧副本时使用官方入口。
  for (const name of ['pi-coding-agent', 'pi-ai']) {
    const manifest = join(directory, '../node_modules/@earendil-works', name, 'package.json')
    if (!existsSync(manifest)) return
    const { version } = JSON.parse(readFileSync(manifest, 'utf8')) as { version?: string }
    if (version !== PI_SDK_VERSION) return
  }
  return pathToFileURL(file).href
}

type PiAiCompat = typeof import('@earendil-works/pi-ai/compat')
let sdkPromise: Promise<PiSdk> | undefined
let compatPromise: Promise<PiAiCompat> | undefined

async function importPiSdk(): Promise<PiSdk> {
  // 主进程可能已为模型目录加载了官方 pi-ai。不能在同一进程再初始化另一套注册表。
  const bundle = !compatPromise && resolvePiSdkBundle(__dirname)
  if (!bundle) return import('@earendil-works/pi-coding-agent')
  const sdk = await import(bundle) as PiSdk & { builtWithPi?: string; piAi?: PiAiCompat }
  if (sdk.builtWithPi !== PI_SDK_VERSION || typeof sdk.createAgentSession !== 'function' || !sdk.piAi?.streamSimple) {
    throw new Error('Mirage 的 Pi 运行时版本不匹配，请重新构建应用。')
  }
  compatPromise = Promise.resolve(sdk.piAi)
  return sdk
}

export function loadPiSdk(): Promise<PiSdk> {
  return sdkPromise ??= importPiSdk()
}

/** 同进程的模型目录、Codex 快速模式和 Agent 会话必须复用同一份 pi-ai。 */
export async function loadPiAiCompat(): Promise<PiAiCompat> {
  if (sdkPromise) await sdkPromise
  return compatPromise ??= import('@earendil-works/pi-ai/compat')
}
