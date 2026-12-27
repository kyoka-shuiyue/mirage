import * as React from 'react'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { Check, Eye, ImagePlus, RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { SettingsCard, SettingsRow, SegmentedPills } from './primitives'
import { adjustWallpaperAtom, changeWallpaperImageAtom, wallpaperActiveAtom, wallpaperAtom } from '@/atoms/wallpaper'
import { applyWallpaperAdjustments, wallpaperSurface, wallpaperVariables, WALLPAPER_PRESETS } from '@/lib/wallpaper'
import { Switch } from '@/components/ui/switch'
import { Slider } from '@/components/ui/slider'
import { Button } from '@/components/ui/button'
import { WALLPAPER_BASES, type WallpaperBase, type WallpaperSettings } from '../../../types'
import { wallpaperPaletteAtom } from '@/atoms/theme'
import { PalettePreview } from './PalettePreview'
import './wallpaper-settings.css'

const bases = Object.keys(WALLPAPER_BASES) as WallpaperBase[]
const modes = [{ value: 'preset', label: '预设' }, { value: 'custom', label: '自定义' }] as const
const sliders = [
  ['reveal', '整体透出程度'],
  ['revealSidebar', '左侧栏透出', '整体'],
  ['revealChat', '对话区透出', '整体'],
  ['revealRight', '右侧面板透出', '整体'],
  ['revealInput', '输入框透出', '对话区'],
  ['blur', '背景模糊'],
  ['dim', '壁纸压暗'],
] as const

type Adjustment = (changes: Partial<WallpaperSettings>) => void
type SliderKey = typeof sliders[number][0]

function sliderLevel(settings: WallpaperSettings, key: SliderKey): number {
  return settings[key] ?? (key === 'revealInput' ? settings.revealChat : undefined) ?? settings.reveal
}

/** 拖动时数值就地更新，每帧最多刷新一次表面。松手或用键盘选定时才保存。 */
function FineTuning({ adjust, disabled }: { adjust: Adjustment; disabled: boolean }): React.ReactElement {
  const store = useStore()
  const saved = useAtomValue(wallpaperAtom)
  const [draft, setDraft] = React.useState<WallpaperSettings | null>(null)
  const frame = React.useRef<number | null>(null)
  const pending = React.useRef<WallpaperSettings | null>(null)

  const cancel = React.useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
    if (pending.current && store.get(wallpaperActiveAtom)) applyWallpaperAdjustments(store.get(wallpaperAtom))
    pending.current = null
  }, [store])
  React.useEffect(() => cancel, [cancel])

  function preview(key: SliderKey, value: number): void {
    const current = store.get(wallpaperAtom)
    // Radix 键盘操作先提交，再通知值变化。不要把已提交的值又变成草稿。
    if (sliderLevel(current, key) === value) {
      cancel()
      setDraft(null)
      return
    }
    pending.current = { ...current, [key]: value }
    setDraft(pending.current)
    if (frame.current === null) frame.current = requestAnimationFrame(() => {
      frame.current = null
      if (pending.current) applyWallpaperAdjustments(pending.current)
    })
  }

  function finish(key: SliderKey, value?: number): void {
    const next = value ?? pending.current?.[key]
    pending.current = null
    cancel()
    setDraft(null)
    if (next !== undefined && next !== sliderLevel(store.get(wallpaperAtom), key)) adjust({ [key]: next })
  }

  const levels = draft ?? saved
  return <div className="wallpaper-sliders">
    {sliders.map(([key, label, follow]) => {
      const value = sliderLevel(levels, key)
      return <div key={key}>
        <div className="flex items-center gap-2 text-[13px]">
          <span>{label}</span>
          {key === 'reveal' && <span className="text-xs text-muted-foreground">公共区域和跟随整体的分区</span>}
          {follow && (levels[key] === undefined
            ? <span className="text-xs text-muted-foreground">跟随{follow}</span>
            : <button type="button" className="inline-flex items-center gap-1 rounded text-xs text-primary hover:underline"
                disabled={disabled} aria-label={label + '跟随' + follow} onClick={() => adjust({ [key]: undefined })}>
                <RotateCcw size={11} />跟随{follow}
              </button>)}
          <span className="ml-auto text-xs tabular-nums text-muted-foreground">{value}%</span>
        </div>
        <Slider min={0} max={100} step={1} value={[value]} aria-label={label} aria-valuetext={value + '%'}
          className="mt-1 h-6" disabled={disabled}
          onValueChange={([v]) => { if (v !== undefined) preview(key, v) }}
          onValueCommit={([v]) => finish(key, v)}
          onPointerCancel={() => finish(key)} onBlur={() => finish(key)} />
      </div>
    })}
  </div>
}

export function WallpaperSettingsCard(): React.ReactElement {
  const wallpaper = useAtomValue(wallpaperAtom)
  const active = useAtomValue(wallpaperActiveAtom)
  const base = useAtomValue(wallpaperPaletteAtom)
  const save = useSetAtom(adjustWallpaperAtom)
  const changeImage = useSetAtom(changeWallpaperImageAtom)
  const [busy, setBusy] = React.useState(false)
  const surface = wallpaperSurface(wallpaper)
  const custom = !!wallpaper.custom
  const missing = wallpaper.enabled && !active

  const adjust: Adjustment = changes => {
    void save(changes).catch(() => toast.error('壁纸设置保存失败，已恢复之前的效果'))
  }

  function setBase(id: WallpaperBase): void {
    if (!base || id === base || busy) return
    adjust(id === 'ocean' ? { classicBlue: true } : { classicBlue: false, palette: id })
  }

  async function image(action: Parameters<typeof changeImage>[0]): Promise<void> {
    setBusy(true)
    try {
      const changed = await changeImage(action)
      if (changed && action === 'clear') toast.success('壁纸已清除')
    } catch (error) {
      console.error('[壁纸] 更新失败:', error)
      toast.error('壁纸更新失败，已保留原设置')
    } finally {
      setBusy(false)
    }
  }

  return <SettingsCard className="wallpaper-settings">
    <SettingsRow label="壁纸" description={missing ? '原图无法读取，请重新选择图片。' : '图片仅保存在本机'}>
      <div className="flex items-center gap-3">
        {wallpaper.fileName && <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground"
          aria-label="清除壁纸" title="清除壁纸" onClick={() => void image('clear')} disabled={busy}>
          <Trash2 className="size-3.5" />
        </Button>}
        <Button type="button" variant="outline" size="sm" onClick={() => void image('pick')} disabled={busy}>
          <ImagePlus className="mr-1.5 size-3.5" />{wallpaper.fileName ? '更换图片' : '选择图片'}
        </Button>
        {wallpaper.fileName && !missing && <Switch checked={active} aria-label="启用壁纸" disabled={busy}
          onCheckedChange={on => void image(on ? 'enable' : 'disable')} />}
      </div>
    </SettingsRow>
    {active && base && <section className="p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">壁纸底色</h3>
        <PalettePreview selected={base} options={bases} labels={WALLPAPER_BASES} onApply={setBase}>
          <Eye aria-hidden size={15} />预览工作台
        </PalettePreview>
      </div>
      <div role="group" className="wallpaper-bases" aria-label="壁纸底色">
        {bases.map(id => <button key={id} type="button" disabled={busy} data-base={id}
          aria-pressed={id === base} onClick={() => setBase(id)}>
          <span className="base-pane" aria-hidden><i /></span>
          <span className="base-caption">
            <i aria-hidden />{WALLPAPER_BASES[id]}
            {id === base && <Check size={14} strokeWidth={2.5} aria-hidden />}
          </span>
        </button>)}
      </div>
      <div className="mb-3 mt-5 flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">透明度与模糊</h3>
        <SegmentedPills value={custom ? 'custom' : 'preset'} options={modes} size="sm" ariaLabel="壁纸模式"
          disabled={busy} onChange={mode => {
            if ((mode === 'custom') !== custom) adjust(mode === 'custom'
              ? { custom: true, customPreset: wallpaper.customPreset ?? surface }
              : { custom: false })
          }} />
      </div>
      <div className="wallpaper-options" role="group" aria-label={custom ? '自定义基础效果' : '壁纸预设'}>
        {WALLPAPER_PRESETS.map(({ value, label, hint, levels }) =>
          <button key={value} type="button" aria-label={label} aria-pressed={surface === value} disabled={busy}
            onClick={() => { if (value !== surface) adjust(custom ? { customPreset: value } : { preset: value }) }}>
            <span className="wallpaper-sample" data-wallpaper-surface={value} aria-hidden
              style={custom ? undefined : wallpaperVariables(levels)}>
              <span className="sample-sidebar" />
              <span className="sample-chat"><span /></span>
              <span className="sample-right" />
            </span>
            <span className="sample-caption">
              {label}<span>{hint}</span>
              {surface === value && <Check size={15} strokeWidth={2.4} className="ml-auto text-primary" />}
            </span>
          </button>)}
      </div>
      {custom && <FineTuning adjust={adjust} disabled={busy} />}
      <p className="mt-3 text-xs text-muted-foreground">
        {custom ? '在所选效果上微调，松手自动保存。切回预设会保留这些数值。' : '选择后立即生效。切到自定义可分别调整各区域。'}
      </p>
    </section>}
  </SettingsCard>
}
