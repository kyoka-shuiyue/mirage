/**
 * 图片类工具的展示：执行过程中的缩略图 + 生成图片的详情。
 *
 * 缩略图经主进程 file:resolve-path 解析为授权 URL，沿用消息所属会话的路径边界。
 */

import * as React from 'react'
import { ImageOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ImageLightbox } from '@/components/ui/image-lightbox'
import { useMessagePathResolution } from '@/components/ai-elements/message'
import {
  GENERATED_IMAGE_REVIEW_LABELS,
  parseGeneratedImageResult,
  type ToolImagePreview,
} from '../tool-image-preview'

function fileName(path: string): string {
  return path.split(/[/\\]/).pop() || path
}

type ThumbnailState =
  | { status: 'loading' }
  | { status: 'ready'; src: string; path: string }
  | { status: 'failed' }

export function ToolImageThumbnail({ preview }: { preview: ToolImagePreview }): React.ReactElement {
  const pathResolution = useMessagePathResolution()
  const [state, setState] = React.useState<ThumbnailState>({ status: 'loading' })
  const [loaded, setLoaded] = React.useState(false)
  const [lightboxOpen, setLightboxOpen] = React.useState(false)
  const name = fileName(preview.path)
  const basePaths = pathResolution?.basePaths
  const sessionId = pathResolution?.sessionId

  React.useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    setLoaded(false)
    void window.electronAPI.resolveFilePath(preview.path, {
      sessionId,
      candidateBasePaths: basePaths?.length ? basePaths : undefined,
    }).then((result) => {
      if (!cancelled) setState(result ? { status: 'ready', src: result.url, path: result.resolvedPath ?? preview.path } : { status: 'failed' })
    }).catch(() => {
      if (!cancelled) setState({ status: 'failed' })
    })
    return () => { cancelled = true }
  }, [basePaths, preview.path, sessionId])

  if (state.status === 'failed') {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-md bg-muted/30 px-2 py-1 text-xs text-muted-foreground">
        <ImageOff className="size-3.5" />
        <span>图片无法读取：{name}</span>
      </div>
    )
  }

  const actionLabel = preview.kind === 'generated' ? '查看生成的图片' : '查看图片'
  return (
    <>
      <button
        type="button"
        className={cn(
          // 宽度上限放在外框上：图片 max-w-full 才能按外框收缩，外框也不会比图片宽
          'relative block max-w-[min(100%,360px)] overflow-hidden rounded-lg border border-border/40 bg-muted/30',
          'transition-[border-color,box-shadow] hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          state.status === 'ready' && loaded ? 'w-fit cursor-zoom-in' : 'h-32 w-48 animate-pulse',
        )}
        disabled={state.status !== 'ready'}
        onClick={() => setLightboxOpen(true)}
        title={`${actionLabel}：${name}`}
        aria-label={`${actionLabel}：${name}`}
      >
        {state.status === 'ready' && (
          <img
            src={state.src}
            alt={name}
            draggable={false}
            className={cn(
              'block max-h-56 max-w-full object-contain transition-opacity duration-150 motion-reduce:transition-none',
              loaded ? 'opacity-100' : 'absolute opacity-0',
            )}
            onLoad={() => setLoaded(true)}
            onError={() => setState({ status: 'failed' })}
          />
        )}
      </button>
      {state.status === 'ready' && (
        <ImageLightbox src={state.src} alt={name} open={lightboxOpen} onOpenChange={setLightboxOpen} onSave={() => { void window.electronAPI.saveImageAs(state.path, name, { sessionId, candidateBasePaths: basePaths }) }} />
      )}
    </>
  )
}

interface GenerateImageResultRendererProps {
  result: string
  isError: boolean
  input: Record<string, unknown>
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3 px-3 py-1.5">
      <dt className="text-muted-foreground/60">{label}</dt>
      <dd className="min-w-0 whitespace-pre-wrap break-words text-foreground/75">{children}</dd>
    </div>
  )
}

function formatVisualReview(value: unknown): string {
  if (typeof value === 'string') return value
  return JSON.stringify(value, null, 2)
}

/** 生成图片的展开详情：提示词、模型、尺寸、重生序号与自检方式。 */
export function GenerateImageResultRenderer({ result, isError, input }: GenerateImageResultRendererProps): React.ReactElement {
  const parsed = React.useMemo(() => parseGeneratedImageResult(result), [result])
  if (isError || !parsed) {
    return (
      <pre className={cn(
        'rounded-md p-3 text-[12px] font-mono whitespace-pre-wrap break-all',
        isError ? 'text-destructive/80 bg-destructive/5' : 'text-foreground/60 bg-muted/30',
      )}>
        {result}
      </pre>
    )
  }

  const prompt = typeof input.prompt === 'string' ? input.prompt : undefined
  return (
    <dl className="divide-y divide-border/20 overflow-hidden rounded-md bg-muted/20 text-[12px]">
      {prompt && <DetailRow label="提示词">{prompt}</DetailRow>}
      {parsed.revisedPrompt && parsed.revisedPrompt !== prompt && <DetailRow label="改写后">{parsed.revisedPrompt}</DetailRow>}
      {parsed.model && <DetailRow label="模型"><span className="font-mono">{parsed.model}</span></DetailRow>}
      {parsed.width && parsed.height && (
        <DetailRow label="尺寸">
          {parsed.width}×{parsed.height}{parsed.requestedSize ? `（请求 ${parsed.requestedSize}）` : '（接口默认）'}
          {parsed.sizeAdjustment ? <span className="block text-muted-foreground/70">{parsed.sizeAdjustment}</span> : null}
        </DetailRow>
      )}
      {parsed.attempt !== undefined && (
        <DetailRow label="次数">
          第 {parsed.attempt} 张{parsed.retriesLeft !== undefined ? `，还可自动重生 ${parsed.retriesLeft} 次` : ''}
        </DetailRow>
      )}
      {parsed.referenceImages && parsed.referenceImages.length > 0 && (
        <DetailRow label="参考图">
          {parsed.referenceImages.map((path) => <span key={path} className="block font-mono text-[11px]">{fileName(path)}</span>)}
        </DetailRow>
      )}
      {parsed.review && <DetailRow label="自检">{GENERATED_IMAGE_REVIEW_LABELS[parsed.review]}</DetailRow>}
      {parsed.visualReview !== undefined && (
        <DetailRow label="视觉结论">
          <span className="font-mono text-[11px]">{formatVisualReview(parsed.visualReview)}</span>
        </DetailRow>
      )}
      <DetailRow label="保存到"><span className="font-mono text-[11px]">{parsed.path}</span></DetailRow>
    </dl>
  )
}
