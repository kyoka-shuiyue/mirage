import * as React from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { useAtom } from 'jotai'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { Palette, WallpaperBase } from '../../../types'
import { palettePreviewAtom } from '@/atoms/theme'
import { Button } from '@/components/ui/button'
import './palette-preview.css'

interface PalettePreviewProps<T extends Palette | WallpaperBase> {
  selected: T
  options: readonly T[]
  labels: Record<T, string>
  onApply: (palette: T) => void
  children: React.ReactNode
}

/** 预览只暂时露出被设置页覆盖的工作台，保留底层 inert、面板滚动位置与草稿。 */
export function PalettePreview<T extends Palette | WallpaperBase>({ selected, options, labels, onApply, children }: PalettePreviewProps<T>): React.ReactElement {
  const [preview, setPreview] = useAtom(palettePreviewAtom)
  const active = options.find(id => id === preview) ?? selected
  const position = options.indexOf(active)
  const step = (offset: number): void => {
    const next = options[(position + offset + options.length) % options.length]
    if (next) setPreview(next)
  }
  React.useLayoutEffect(() => () => setPreview(null), [setPreview])
  React.useLayoutEffect(() => {
    if (preview && preview !== active) setPreview(null)
  }, [active, preview, setPreview])

  return (
    <Dialog.Root open={preview !== null} onOpenChange={open => setPreview(open ? selected : null)}>
      <Dialog.Trigger asChild>
        <Button type="button" variant="ghost" size="sm" className="palette-preview-trigger">{children}</Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] titlebar-no-drag" />
        <Dialog.Content
          className="palette-preview titlebar-no-drag"
          onKeyDown={event => {
            if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            event.stopPropagation()
            step(event.key === 'ArrowLeft' ? -1 : 1)
          }}
        >
          <Dialog.Title className="sr-only">预览工作台配色</Dialog.Title>
          <Dialog.Description className="sr-only">用左右方向键切换配色，按 Esc 取消。</Dialog.Description>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="上一种配色" onClick={() => step(-1)}>
            <ChevronLeft />
          </Button>
          <span aria-live="polite" aria-atomic="true" className="palette-current">
            <i aria-hidden />{labels[active]}<small>{position + 1} / {options.length}</small>
          </span>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="下一种配色" onClick={() => step(1)}>
            <ChevronRight />
          </Button>
          <span aria-hidden className="palette-divider" />
          <Dialog.Close asChild><Button type="button" variant="ghost" size="sm">取消</Button></Dialog.Close>
          <Dialog.Close asChild>
            <Button type="button" size="sm" onClick={() => onApply(active)}>
              {selected === active ? '完成' : '应用配色'}
            </Button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
