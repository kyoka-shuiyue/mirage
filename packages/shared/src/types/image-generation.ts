/** 生图配置视图始终不包含 API Key。 */
/** 一个生图供应商（不含 Key 明文） */
export interface ImageGenerationProviderView {
  id: string
  name: string
  baseUrl: string
  hasApiKey: boolean
  /** 该供应商下启用的模型 ID */
  enabledModels: string[]
}

export interface ImageGenerationSettingsView {
  enabled: boolean
  /** 默认供应商的 API URL（兼容旧字段） */
  baseUrl: string
  defaultModel: string
  /** Agent 未指定尺寸时使用；空字符串表示交给接口默认值 */
  defaultSize: string
  /** 默认供应商是否已保存 Key（兼容旧字段） */
  hasApiKey: boolean
  updatedAt?: number
  /** 默认供应商 ID；GenerateImage 固定使用它的默认模型 */
  defaultProviderId?: string
  providers: ImageGenerationProviderView[]
}

/** 保存时的单个供应商；id 为空表示新增 */
export interface ImageGenerationProviderUpdate {
  id?: string
  name: string
  baseUrl: string
  /** 留空保留已保存的 Key；明确移除使用 clearApiKey */
  apiKey?: string
  clearApiKey?: boolean
  enabledModels: string[]
}

export interface ImageGenerationSettingsUpdate {
  enabled: boolean
  defaultModel: string
  /** 可选；省略时保留已保存的默认尺寸 */
  defaultSize?: string
  /** 新格式：整体替换供应商列表（列表里没有的供应商会被移除） */
  providers?: ImageGenerationProviderUpdate[]
  /** 默认供应商：已有供应商用 id；新增供应商可用它在 providers 里的下标 */
  defaultProviderId?: string
  defaultProviderIndex?: number
  /** 旧格式：只改默认供应商的 URL/Key（无 providers 时使用） */
  baseUrl?: string
  /** 留空保留已保存的 Key；明确移除使用 clearApiKey。 */
  apiKey?: string
  clearApiKey?: boolean
}

export interface ImageGenerationModelsInput {
  baseUrl: string
  apiKey?: string
  /** 未填 apiKey 时用该供应商已保存的 Key 拉取模型列表 */
  providerId?: string
}

export interface ImageGenerationModel {
  id: string
  /** 仅根据名称提示，最终是否支持 Images API 由供应商决定。 */
  imageHint: boolean
}

export interface GenerateImageInput {
  prompt: string
  filename?: string
  /** 画幅比例（如 16:9）；未给 size 时按该比例取模型最高画质 */
  aspectRatio?: string
  /** 参考图的本地路径（须在当前会话授权目录内）；提供时走 /images/edits */
  referenceImages?: string[]
  size?: string
  quality?: string
  transparentBackground?: boolean
}

export interface GeneratedImageResult {
  path: string
  mimeType: string
  width: number
  height: number
  model: string
  revisedPrompt?: string
  /** 实际发给接口的尺寸；未传时为空 */
  requestedSize?: string
  /** 尺寸按模型能力被校正时的说明 */
  sizeAdjustment?: string
  /** 实际提交给接口的参考图路径 */
  referenceImages?: string[]
}

export const IMAGE_GENERATION_IPC_CHANNELS = {
  GET_SETTINGS: 'image-generation:get-settings',
  UPDATE_SETTINGS: 'image-generation:update-settings',
  FETCH_MODELS: 'image-generation:fetch-models',
} as const
