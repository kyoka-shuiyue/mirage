import type { PiToolFactory } from './pi-tool-definition'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Type } from 'typebox'
import type { ToolDefinition } from '@earendil-works/pi-coding-agent'
import type { AgentToolResult } from '@earendil-works/pi-agent-core'
import type { PiBuiltinToolsContext } from './pi-builtin-tools'
import { describeImageSizeProfile, resolveImageSizeProfile } from '@proma/shared'
import { generateImageForSession, getImageGenerationSettings, isImageGenerationConfigured } from '../image-generation-service'
import { describeModelSizeMemory, getModelSizeMemory } from '../image-generation-size-memory'
import { getWorkspaceSkillsDir } from '../config-paths'
import {
  buildGeneratedImageNextStep,
  buildGeneratedImageReviewPreview,
  buildVisionReviewInstruction,
  recordGeneratedImageAttempt,
  reserveGeneratedImageAttempt,
  resolveGeneratedImageReviewMode,
} from '../generated-image-review'
import { inspectImageWithVisionRelay, isVisionRelayConfigured } from '../vision-relay-service'
import { toolProgressResult } from './pi-tool-progress'

type ToolContent = AgentToolResult<unknown>['content']

/** 视觉助手会把图片外发到另一个渠道；与 VisionRelay 工具保持同一边界。 */
function canUseVisionRelay(context: PiBuiltinToolsContext): boolean {
  return isVisionRelayConfigured() && context.triggeredBy !== 'automation' && context.triggeredBy !== 'delegation'
}

/** size 参数说明：当前默认模型的尺寸能力 + 实测记录 + 用户设置的默认尺寸。 */
export function buildImageSizeParameterDescription(model: string, defaultSize: string, memorySummary: string): string {
  const profile = resolveImageSizeProfile(model)
  const parts = [
    `一般不用填，优先只给 aspectRatio，系统会按比例取最高画质；只有需要特定像素时才填 宽x高，不符合模型规则会自动校正。当前模型 ${model}。`,
    describeImageSizeProfile(profile),
  ]
  if (memorySummary) parts.push(memorySummary + '。')
  if (defaultSize) parts.push(`size 与 aspectRatio 都不填时使用设置里的默认尺寸 ${defaultSize}。`)
  else if (profile.mode !== 'unknown') parts.push('size 与 aspectRatio 都不填时按 1:1 取最高画质。')
  else parts.push('未识别的模型无法推算最高画质：都不填时使用接口默认值（通常 1024x1024），需要高清时填写 size。')
  return parts.join('')
}

/** 当前工作区内 mirage-imagegen Skill 的绝对路径；直接告诉模型，避免它满盘搜索。 */
function resolveImageSkillPath(workspaceSlug: string | undefined): string | undefined {
  if (!workspaceSlug) return undefined
  const path = join(getWorkspaceSkillsDir(workspaceSlug), 'mirage-imagegen', 'SKILL.md')
  return existsSync(path) ? path : undefined
}

export function buildImageGenerationTools(sdk: PiToolFactory, context: PiBuiltinToolsContext): ToolDefinition[] {
  if (context.permissionMode === 'plan' || !context.agentCwd || !isImageGenerationConfigured()) return []
  const settings = getImageGenerationSettings()
  const sizeDescription = buildImageSizeParameterDescription(settings.defaultModel, settings.defaultSize, describeModelSizeMemory(getModelSizeMemory(settings.defaultModel)))
  const skillPath = resolveImageSkillPath(context.workspaceSlug)
  const skillHint = skillPath ? `首次调用前用 Read 读取 ${skillPath}（不要搜索文件系统）。` : '首次调用前读取内置 mirage-imagegen Skill。'
  return [sdk.defineTool({
    name: 'GenerateImage', label: '生成图片',
    description: `使用用户在 Mirage 设置中选定的默认生图模型生成一张图片，保存到当前授权工作目录的 outputs/images。默认按比例取最高画质。可附参考图（referenceImages）让生图模型照着画。结果会附上图片（或视觉助手的检查结论）供你核对：合格再继续原任务，不合格就修正 prompt 并带 retryOf 重生，同一张图最多自动重生 2 次。${skillHint}API Key 由 Mirage 保管，不要索取或读取凭据。`,
    parameters: Type.Object({
      prompt: Type.String({ description: '完整的图片描述：用途、主体、构图、风格、配色与必要文字。' }),
      filename: Type.Optional(Type.String({ description: '简短文件名；系统添加唯一后缀，不覆盖现有文件。' })),
      aspectRatio: Type.Optional(Type.String({ description: '画幅比例，如 16:9、9:16、1:1、4:3、2:3、21:9。系统按该比例取当前模型的最高画质尺寸。' })),
      referenceImages: Type.Optional(Type.Array(Type.String(), { maxItems: 8, description: '参考图的本地路径（最多 8 张，须在当前工作目录等授权目录内，如 outputs/references/xxx.png）。用于还原特定角色、产品、画风或在已有图片上修改；会提交给生图模型的编辑接口。' })),
      size: Type.Optional(Type.String({ description: sizeDescription })),
      quality: Type.Optional(Type.String({ description: '仅在供应商支持时填写。' })),
      transparentBackground: Type.Optional(Type.Boolean({ description: '需要透明背景时使用；供应商必须支持该参数。' })),
      retryOf: Type.Optional(Type.String({ description: '自检不合格后重生时填写上一张图的返回路径，用于计算重生次数。新图片不要填写。' })),
    }),
    async execute(_toolCallId, input, signal, onUpdate, ctx) {
      if (context.permissionMode === 'plan') throw new Error('计划模式不能调用生图 API')
      const { retryOf, ...request } = input
      // 先占位重生次数，超限时不再产生付费请求。
      const { attempt, retriesLeft } = reserveGeneratedImageAttempt(context.sessionId, retryOf)
      onUpdate?.(toolProgressResult({ label: attempt > 1 ? `正在重新生成图片（第 ${attempt} 张）` : '正在生成图片，等待服务返回' }))
      const result = await generateImageForSession(request, { cwd: context.agentCwd!, allowedRoots: context.allowedRoots ?? [context.agentCwd!] }, signal)
      recordGeneratedImageAttempt(context.sessionId, result.path, attempt)

      const modelInput = ctx?.model?.input
      let mode = resolveGeneratedImageReviewMode({
        modelSupportsImages: Array.isArray(modelInput) ? modelInput.includes('image') : undefined,
        visionRelayAvailable: canUseVisionRelay(context),
      })
      const content: ToolContent = []
      let visualReview: unknown
      if (mode === 'image-attached') {
        onUpdate?.(toolProgressResult({ label: '图片已保存，交给模型检查' }))
        content.push({ type: 'image', ...await buildGeneratedImageReviewPreview(await readFile(result.path)) })
      } else if (mode === 'vision-relay') {
        onUpdate?.(toolProgressResult({ label: '图片已保存，正在请视觉助手检查' }))
        const review = await inspectImageWithVisionRelay({
          imagePath: result.path,
          instruction: buildVisionReviewInstruction(request.prompt),
          allowedRoots: context.allowedRoots ?? [context.agentCwd!],
          signal,
        })
        if (review.ok) visualReview = review.result
        else {
          // 视觉助手失败时如实降级为「未自检」，不能让模型以为已检查过。
          visualReview = { error: review.message }
          mode = 'unavailable'
        }
      }

      const payload = {
        ...result,
        attempt,
        retriesLeft,
        review: mode,
        ...(visualReview === undefined ? {} : { visualReview }),
        next: buildGeneratedImageNextStep(mode, retriesLeft),
      }
      // 文本放在图片前，renderer 只读取文本块即可解析路径与元数据。
      content.unshift({ type: 'text', text: JSON.stringify(payload) })
      return { content, details: payload }
    },
  })]
}
