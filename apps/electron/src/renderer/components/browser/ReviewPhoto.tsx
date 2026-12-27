import * as React from 'react'
import { Expand, Scan } from 'lucide-react'
import { ImageLightbox } from '@/components/ui/image-lightbox'
import { suspendWorkspaceSurfaces } from '@/lib/workspace-surfaces'
import type { ReviewImage } from './browser-review-image'

interface ReviewPhotoProps {
  number: number
  image: ReviewImage
  /** 在所属会话的草稿中只展示裁片，不展示网页上下文。 */
  summary?: string
}

export function ReviewPhoto({ number, image, summary }: ReviewPhotoProps): React.ReactElement {
  const [index, setIndex] = React.useState<number | null>(null)
  const open = index !== null
  // WebContentsView 位于所有 DOM 上方。切换两种照片时保持挂起，离开弹层再让网页复位。
  React.useLayoutEffect(() => {
    if (open) return suspendWorkspaceSurfaces()
  }, [open])
  const compact = summary !== undefined
  const alt = `批注 ${number} 的选区`
  const images = [{ src: image.crop, alt }]
  if (!compact && image.context) images.push({ src: image.context, alt: `批注 ${number} 在网页中的位置` })
  return (
    <>
      <div className={compact ? 'review-draft-photo' : 'review-photo'}>
        <button type="button" className="review-photo-open" aria-label={`预览${alt}`} title="查看选区原图"
          onClick={() => setIndex(0)}>
          <img src={image.crop} alt={alt} draggable={false} />
          {compact
            ? <span><strong>网页批注 #{number}</strong><span>{summary}</span></span>
            : <Expand size={13} aria-hidden="true" />}
        </button>
        {images.length === 2 && (
          <button type="button" className="review-photo-context" aria-label={`查看批注 ${number} 在原网页中的位置`}
            title="查看框选时的网页" onClick={() => setIndex(1)}>
            {image.thumbnail && <img src={image.thumbnail} alt="" draggable={false} />}
            <Scan size={12} aria-hidden="true" />看全图
          </button>
        )}
      </div>
      {open && <ImageLightbox
        images={images} index={index} onIndexChange={setIndex} open
        onOpenChange={open => { if (!open) setIndex(null) }}
      />}
    </>
  )
}
