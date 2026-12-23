import * as React from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { Check } from 'lucide-react'
import { toast } from 'sonner'
import { PALETTES, type MarkdownFontSize, type Palette } from '../../../types'
import { classicBlueAtom, resolveAppearance, resolvedThemeAtom, saveTheme, themeModeAtom, themeStyleAtom, wallpaperPaletteAtom } from '@/atoms/theme'
import { markdownFontSizeAtom, updateMarkdownFontSize } from '@/atoms/markdown-font-size'
import { adjustWallpaperAtom, wallpaperAtom } from '@/atoms/wallpaper'
import { detectIsMac } from '@/lib/platform'
import { SettingsSection, SettingsCard, SettingsRow, SettingsSegmentedControl, SegmentedPills } from './primitives'
import { WallpaperSettingsCard } from './WallpaperSettingsCard'

const modes = [
  { value: 'light', label: '浅色' }, { value: 'dark', label: '深色' }, { value: 'system', label: '跟随系统' },
] as const
const sizes = [{ value: 'small', label: '小' }, { value: 'medium', label: '中' }, { value: 'large', label: '大' }]
const palettes = Object.keys(PALETTES) as Palette[]
const modifier = detectIsMac() ? '⌘' : 'Ctrl'

/** 小样与主窗口共用配色变量，明暗切换后可直接对照。 */
function PaletteSample(): React.ReactElement {
  return <svg aria-hidden viewBox="0 0 180 92" className="block w-full rounded-md">
    <rect width="180" height="92" fill="hsl(var(--content-area))" />
    <path d="M0 0H54V92H0Z" fill="hsl(var(--sidebar-surface))" />
    <rect x="6" y="7" width="32" height="11" rx="4" fill="hsl(var(--foreground) / .07)" />
    <rect x="7" y="8" width="15" height="9" rx="3" fill="hsl(var(--primary))" />
    <path d="M11 12.5h7" stroke="hsl(var(--primary-foreground))" strokeWidth="2" strokeLinecap="round" />
    <rect x="40" y="7" width="9" height="11" rx="3" fill="hsl(var(--foreground) / .09)" />
    <rect x="8.5" y="24" width="8" height="8" rx="3" fill="hsl(var(--primary))" />
    <rect x="6" y="51" width="42" height="12" rx="4" fill="hsl(var(--selection))" />
    <rect x="54" width="126" height="12" fill="hsl(var(--sidebar-surface))" />
    <path d="M60 11h14M11 57h1" strokeLinecap="round" stroke="hsl(var(--tab-indicator))" strokeWidth="2" />
    <g fill="none" strokeLinecap="round" strokeWidth="3">
      <path d="M17 57h22" stroke="hsl(var(--selection-ink))" />
      <path d="M22 28h11M41 28h3M11 41h22M17 70h19M17 81h23" stroke="hsl(var(--foreground) / .28)" />
      <path d="M70 41h15M70 49h68M70 57h46" stroke="hsl(var(--foreground) / .35)" />
    </g>
    <rect x="67" y="19" width="63" height="15" rx="6" fill="hsl(var(--user-bubble))" />
    <path d="M77 26.5h38" stroke="hsl(var(--selection-ink) / .65)" strokeWidth="3" strokeLinecap="round" />
    <rect x="66" y="65" width="102" height="18" rx="6" fill="hsl(var(--input-surface))" stroke="hsl(var(--border))" />
    <circle cx="159.5" cy="73.5" r="5.5" fill="hsl(var(--primary))" />
    <path d="M159.5 76v-5m-2 2 2-2 2 2" fill="none" stroke="hsl(var(--primary-foreground))" strokeWidth="1.2" strokeLinecap="round" />
  </svg>
}

export function AppearanceSettings(): React.ReactElement {
  const [mode, setMode] = useAtom(themeModeAtom)
  const [style, setStyle] = useAtom(themeStyleAtom)
  const [size, setSize] = useAtom(markdownFontSizeAtom)
  const [settings, setSettings] = useAtom(wallpaperAtom)
  const wallpaper = useAtomValue(wallpaperPaletteAtom)
  const adjust = useSetAtom(adjustWallpaperAtom)
  const classicBlue = useAtomValue(classicBlueAtom)
  const current = resolveAppearance(mode, style)
  const selected = wallpaper ?? current.palette
  const resolved = useAtomValue(resolvedThemeAtom)
  const revision = React.useRef(0)

  function selectPalette(id: Palette): void {
    if (id === selected) return
    if (!wallpaper) {
      void change(current.mode, id)
      return
    }
    void adjust(id === 'ocean' ? { classicBlue: true } : { classicBlue: false, palette: id })
      .catch(() => toast.error('无法保存壁纸配色，已恢复之前的效果'))
  }

  async function change(nextMode: typeof current.mode, palette: Palette): Promise<void> {
    if (nextMode === current.mode && palette === current.palette) return
    const id = ++revision.current
    // 从旧式明暗主题迁出时，保留其壁纸偏好，避免切明暗顺带改色。
    const legacy = mode === 'special' && (wallpaper || settings.fileName)
    const nextWallpaper = legacy && classicBlue && settings.classicBlue === undefined
      ? { ...settings, classicBlue: true }
      : legacy && !settings.palette && current.palette !== 'ocean' && current.palette !== 'tide'
        ? { ...settings, palette: current.palette } : undefined
    if (nextWallpaper) setSettings(nextWallpaper)
    setMode(nextMode)
    setStyle(palette)
    try { await saveTheme(nextMode, palette, nextWallpaper) }
    catch {
      if (id !== revision.current) return
      if (nextWallpaper) setSettings(value => value === nextWallpaper ? settings : value)
      setMode(mode)
      setStyle(style)
      toast.error('无法保存外观设置，已恢复之前的配色')
    }
  }

  return <div className="appearance-settings space-y-6">
    <SettingsSection title="外观设置" description={current.mode === 'system' ? `正跟随系统使用${resolved === 'dark' ? '深色' : '浅色'}` : undefined} action={
      <SegmentedPills ariaLabel="主题模式" size="sm" options={modes} value={current.mode}
        onChange={value => void change(value, current.palette)} />
    }>
      <SettingsCard>
        <section className="p-4">
          <h3 className="mb-3 text-sm font-medium">{wallpaper ? '壁纸配色' : '界面配色'}</h3>
          <div className="palette-choices" role="group" aria-label={wallpaper ? '壁纸配色' : '界面配色'}>
            {palettes.map(id => <button key={id} type="button" data-palette={id}
              aria-pressed={id === selected} onClick={() => selectPalette(id)}>
              <PaletteSample />
              <span className="flex items-center gap-2 px-2 pb-1 pt-2 text-[13px] font-medium">
                <span className="flex -space-x-0.5" aria-hidden>
                  <i className="size-2.5 rounded-full bg-[hsl(var(--primary))]" />
                  <i className="size-2.5 rounded-full bg-[hsl(var(--tab-indicator))]" />
                </span>
                {PALETTES[id]}
                {!wallpaper && (id === 'tide' || id === 'pine') && (
                  <span className="text-xs font-normal text-muted-foreground dark:hidden">
                    {id === 'pine' ? '浅绿' : '白色'}
                  </span>
                )}
                {id === selected && <Check size={15} className="ml-auto text-primary" />}
              </span>
            </button>)}
          </div>
          {wallpaper && <p className="mt-2 text-xs text-muted-foreground">配色立即生效。关闭壁纸后恢复「{PALETTES[current.palette]}」。</p>}
        </section>
        <SettingsSegmentedControl label="Markdown 字号" description={<span style={{ fontSize: 'var(--md-preview-font-size)' }}>AI 回复与 Markdown 编辑器的正文字号</span>}
          options={sizes} value={size} onValueChange={value => {
            if (value === size) return
            void updateMarkdownFontSize(value as MarkdownFontSize)
              .then(() => setSize(value as MarkdownFontSize))
              .catch(() => toast.error('字号未能保存，已保留原值，请重试'))
          }} />
        <SettingsRow label="界面缩放" description={modifier + ' + 加号放大，' + modifier + ' + 减号缩小，' + modifier + ' + 0 重置'} />
      </SettingsCard>
    </SettingsSection>
    <WallpaperSettingsCard />
  </div>
}
