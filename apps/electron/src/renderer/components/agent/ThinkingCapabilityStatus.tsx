import type { ReasoningCapability } from '@proma/shared'

export function thinkingCapabilityLabel(capability?: ReasoningCapability): string {
  if (!capability) return '正在识别思考能力'
  if (capability.mode === 'fixed') return `固定 · ${capability.defaultLevel === 'xhigh' ? 'XHigh' : capability.defaultLevel}`
  if (capability.mode === 'unsupported') return '不支持思考调节'
  if (capability.mode === 'automatic') return '由模型管理'
  return '思考能力未明确'
}

export function ThinkingCapabilityStatus({ capability }: { capability?: ReasoningCapability }): React.ReactElement {
  return <div className="space-y-1" data-reasoning-mode={capability?.mode ?? 'loading'}>
    <p className="text-sm font-medium">{thinkingCapabilityLabel(capability)}</p>
    <p className="text-xs leading-relaxed text-muted-foreground">
      {!capability ? '读取当前渠道的模型能力…'
        : capability.mode === 'fixed' ? '由所选模型路由指定，Mirage 不追加强度参数。'
          : capability.mode === 'automatic' ? '未确认可用的调节方式，使用服务端默认设置。'
            : capability.mode === 'unsupported' ? '当前模型没有可用的思考控制。'
              : '暂不提供强度设置，避免发送不支持的参数。'}
    </p>
  </div>
}
