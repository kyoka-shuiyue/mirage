import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { PI_SDK_VERSION, resolvePiSdkBundle, type PiSdk } from '../src/main/lib/adapters/pi-sdk'
import { buildPiSdk } from './build-pi-sdk'
import { DEV_BUNDLE_RELATIVE_PATHS } from './dev-bundle-readiness'

describe('桌面 Pi 运行时入口', () => {
  test('开发、构建均生成 SDK，保留应用用到的接口与原生资源，同版才使用预构建文件', async () => {
    const app = JSON.parse(readFileSync(join(import.meta.dir, '../package.json'), 'utf8')) as {
      scripts: Record<string, string>
      dependencies: Record<string, string>
    }
    expect(app.dependencies['@earendil-works/pi-coding-agent']).toBe(PI_SDK_VERSION)
    for (const name of ['watch:agent-runtime', 'build:agent-runtime']) {
      expect(app.scripts[name]).toMatch(/^bun run build:pi-sdk && /)
    }
    expect(DEV_BUNDLE_RELATIVE_PATHS).toContain('dist/pi-sdk.mjs')
    const root = mkdtempSync(join(tmpdir(), 'mirage-sdk-entry-'))
    const dist = join(root, 'dist')
    const entry = join(dist, 'pi-sdk.mjs')
    const sdk = join(root, 'node_modules/@earendil-works/pi-coding-agent')
    try {
      expect(resolvePiSdkBundle(dist)).toBeUndefined()
      const { metafile } = await buildPiSdk(entry)
      const output = Object.values(metafile.outputs).find(file => file.entryPoint)
      const required: Array<keyof PiSdk> = [
        'createAgentSession', 'defineTool', 'ModelRuntime', 'SessionManager', 'SettingsManager', 'DefaultResourceLoader',
        'createReadToolDefinition', 'createWriteToolDefinition', 'createEditToolDefinition', 'createFindToolDefinition',
        'createGrepToolDefinition', 'createLsToolDefinition', 'createBashToolDefinition', 'createPowerShellToolDefinition',
      ]
      for (const name of [...required, 'builtWithPi', 'piAi', 'coreAgent']) expect(output?.exports).toContain(name)
      const external = output?.imports.filter(item => item.external).map(item => item.path)
      for (const path of ['config.js', 'utils/image-resize.js', 'utils/photon.js', 'core/extensions/loader.js']) {
        expect(external).toContain('../node_modules/@earendil-works/pi-coding-agent/dist/' + path)
      }
      expect(external).not.toContain('@earendil-works/pi-ai/compat')
      expect(external).not.toContain('@earendil-works/pi-agent-core')
      for (const path of ['api/google-generative-ai.js', 'api/anthropic-messages.js', 'api/bedrock-converse-stream.lazy.js', 'auth/oauth/load.js']) {
        expect(external).toContain('../node_modules/@earendil-works/pi-ai/dist/' + path)
      }
      const inputs = Object.keys(metafile.inputs).map(path => path.replaceAll('\\', '/'))
      for (const api of ['completions', 'responses', 'codex-responses']) {
        expect(inputs.some(path => path.endsWith('/pi-ai/dist/api/openai-' + api + '.js'))).toBe(true)
      }
      // core/model-resolver 复用 cli/args 中的 isValidThinkingLevel。保留这个校验，不拉起 CLI 或交互入口。
      expect(inputs.filter(input => /pi-coding-agent\/dist\/(?:index\.js|main\.js|cli\.js|cli\/(?!args\.js$)|modes\/interactive\/interactive-mode\.js)/.test(input))).toEqual([])
      expect(resolvePiSdkBundle(dist)).toBeUndefined()
      mkdirSync(join(sdk, 'dist'), { recursive: true })
      await Bun.write(join(sdk, 'dist/config.js'), 'export const VERSION = "fixture"')
      await Bun.write(join(sdk, 'package.json'), JSON.stringify({ version: '0.0.0' }))
      expect(resolvePiSdkBundle(dist)).toBeUndefined()
      await Bun.write(join(sdk, 'package.json'), JSON.stringify({ version: PI_SDK_VERSION }))
      expect(resolvePiSdkBundle(dist)).toBeUndefined()
      const ai = join(root, 'node_modules/@earendil-works/pi-ai')
      mkdirSync(ai)
      await Bun.write(join(ai, 'package.json'), JSON.stringify({ version: PI_SDK_VERSION }))
      expect(resolvePiSdkBundle(dist)).toBe(pathToFileURL(entry).href)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }, 30_000)
})
