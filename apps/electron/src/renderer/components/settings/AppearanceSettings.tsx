import * as React from 'react'
import { useAtom, useAtomValue } from 'jotai'
import { Check, Eye } from 'lucide-react'
import { toast } from 'sonner'
import { PALETTES, PALETTE_MODES, type MarkdownFontSize, type Palette } from '../../../types'
import { classicBlueAtom, resolveAppearance, saveTheme, themeModeAtom, themeStyleAtom, wallpaperBaseFor } from '@/atoms/theme'
import { markdownFontSizeAtom, updateMarkdownFontSize } from '@/atoms/markdown-font-size'
import { wallpaperActiveAtom, wallpaperAtom } from '@/atoms/wallpaper'
import { detectIsMac } from '@/lib/platform'
import { SettingsSection, SettingsCard, SettingsRow, SettingsSegmentedControl } from './primitives'
import { WallpaperSettingsCard } from './WallpaperSettingsCard'
import { PalettePreview } from './PalettePreview'

const sizes = [{ value: 'small', label: '小' }, { value: 'medium', label: '中' }, { value: 'large', label: '大' }]
const palettes = Object.keys(PALETTES) as Palette[]
const modifier = detectIsMac() ? '⌘' : 'Ctrl'

/** 每个小样使用自己的色板，不从当前窗口继承明暗。 */
function PaletteSample(): React.ReactElement {
  const id = React.useId()
  return <svg aria-hidden viewBox="0 0 180 92" className="block w-full rounded-md">
    <defs>
      <linearGradient id={id} x1="0" x2="1" y1="0" y2="0">
        <stop stopColor="hsl(var(--wash, var(--tone) 76% 66%))" />
        <stop offset=".5" stopColor="hsl(var(--prism, var(--tab-indicator)))" stopOpacity=".47" />
        <stop offset="1" stopColor="hsl(var(--reflection, var(--tint) 75% 74%))" />
      </linearGradient>
      <radialGradient id={`${id}-left`}>
        <stop stopColor="hsl(var(--wash))" stopOpacity=".56" />
        <stop offset="1" stopColor="hsl(var(--wash))" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`${id}-right`}>
        <stop stopColor="hsl(var(--reflection))" stopOpacity=".52" />
        <stop offset="1" stopColor="hsl(var(--reflection))" stopOpacity="0" />
      </radialGradient>
    </defs>
    <rect width="180" height="92" fill="hsl(var(--sidebar-surface))" />
    <rect x="37" y="4" width="143" height="88" rx="4" fill="hsl(var(--content-area))" />
    <g fill="hsl(var(--card))" stroke="hsl(var(--border))" strokeWidth=".5">
      <rect x="4" y="7" width="15" height="7" rx="2.5" />
      <rect x="4" y="20" width="21" height="7" rx="2" />
    </g>
    <rect x="5" y="49" width="27" height="8" rx="2" fill="hsl(var(--selection))" />
    <path d="M8 10.5h7m-7 13h12M8 53h18" stroke="hsl(var(--selection-ink) / .72)" strokeWidth="2" strokeLinecap="round" />
    <path d="M22 10h7M8 33h10M8 40h16M9 62h18M9 69h13M9 76h16" stroke="hsl(var(--foreground) / .32)" strokeLinecap="round" strokeWidth="2" />
    <ellipse cx="60" cy="37" rx="23" ry="15" fill={`url(#${id}-left)`} />
    <ellipse cx="158" cy="37" rx="22" ry="14" fill={`url(#${id}-right)`} />
    <path d="M63 15a4 4 0 1 0 4 5 3.5 3.5 0 0 1-4-5" fill="hsl(var(--primary))" />
    <path d="M72 19h30" stroke="hsl(var(--foreground) / .8)" strokeLinecap="round" strokeWidth="3.2" />
    <rect x="57" y="27" width="105" height="20" rx="4" fill="hsl(var(--input-surface))" stroke={`url(#${id})`} />
    <rect x="62" y="39" width="13" height="5" rx="2" fill="hsl(var(--user-bubble))" />
    <path d="M63 32h25m70 9h-4" stroke="hsl(var(--muted-foreground) / .55)" strokeLinecap="round" strokeWidth="1.7" />
    <circle cx="155" cy="40" r="3.8" fill="hsl(var(--primary))" />
    <path d="M155 42v-4m-1.5 1.5 1.5-1.5 1.5 1.5" stroke="hsl(var(--primary-foreground))" fill="none" strokeLinecap="round" />
    <rect x="57" y="53" width="105" height="29" rx="4" fill="hsl(var(--card))" stroke="hsl(var(--border))" />
    <path d="M63 58h13m58 0h9" stroke="hsl(var(--foreground) / .6)" strokeLinecap="round" strokeWidth="1.9" />
    <g fill="none" stroke="var(--heat-middle)" strokeWidth="3.1">
      <path d="M62 63h64m-64 4h64m-64 4h64" strokeDasharray="3 1" opacity=".22" />
      <path d="M66 63h11m9 0h7m17 0h7m-55 4h7m9 0h15m4 0h7m12 0h9m-56 4h11m6 0h7m12 0h7" stroke="var(--heat-deep)" strokeDasharray="3 1" opacity=".84" />
    </g>
    <g strokeLinecap="round" strokeWidth="1.7">
      <path d="M133 63h23" stroke="hsl(var(--primary))" />
      <path d="M133 67h17" stroke="hsl(var(--reflection, var(--tab-indicator)))" />
      <path d="M133 71h10" stroke="hsl(var(--tab-indicator))" />
    </g>
    <path d="M63 77h11m13 0h12m13 0h12m12 0h11" stroke="hsl(var(--muted-foreground) / .6)" strokeLinecap="round" strokeWidth="2" />
  </svg>
}

export function AppearanceSettings(): React.ReactElement {
  const [mode, setMode] = useAtom(themeModeAtom)
  const [style, setStyle] = useAtom(themeStyleAtom)
  const [size, setSize] = useAtom(markdownFontSizeAtom)
  const [settings, setSettings] = useAtom(wallpaperAtom)
  const wallpaper = useAtomValue(wallpaperActiveAtom)
  const classicBlue = useAtomValue(classicBlueAtom)
  const current = resolveAppearance(mode, style)
  const selected = current.palette
  const revision = React.useRef(0)

  function selectPalette(id: Palette): void {
    if (id !== selected && !wallpaper) void change(id)
  }

  async function change(palette: Palette): Promise<void> {
    const nextMode = PALETTE_MODES[palette]
    const id = ++revision.current
    // 从旧式主题迁出时，保留其壁纸偏好。
    const legacy = mode === 'special' && (wallpaper || settings.fileName)
    const nextWallpaper = legacy && classicBlue && settings.classicBlue === undefined
      ? { ...settings, classicBlue: true }
      : legacy && !settings.palette && current.palette !== 'ocean' && current.palette !== 'tide' && current.palette !== 'vellum'
        ? { ...settings, palette: wallpaperBaseFor(current.palette) } : undefined
    if (nextWallpaper) setSettings(nextWallpaper)
    setMode(nextMode)
    setStyle(palette)
    try { await saveTheme(palette, nextWallpaper) }
    catch {
      if (id !== revision.current) return
      if (nextWallpaper) setSettings(value => value === nextWallpaper ? settings : value)
      setMode(mode)
      setStyle(style)
      toast.error('无法保存外观设置，已恢复之前的配色')
    }
  }

  return <div className="appearance-settings space-y-6">
    <SettingsSection title="外观设置">
      {!wallpaper && <SettingsCard>
        <section className="p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium">界面主题</h3>
            <PalettePreview selected={selected} options={palettes} labels={PALETTES} onApply={selectPalette}>
              <Eye aria-hidden size={15} />预览工作台
            </PalettePreview>
          </div>
          <div className="palette-choices" data-surface="plain" role="group" aria-label="界面主题">
            {palettes.map(id => <button key={id} type="button" data-tone={PALETTE_MODES[id]} data-palette={id}
              aria-pressed={id === selected} onClick={() => selectPalette(id)}>
              <span className="palette-art"><PaletteSample /></span>
              <span className="flex items-center gap-2 px-2 pb-1 pt-2 text-[13px] font-medium">
                <span className="flex -space-x-0.5" aria-hidden>
                  <i className="size-2.5 rounded-full bg-[hsl(var(--primary))]" />
                  <i className="size-2.5 rounded-full bg-[hsl(var(--tab-indicator))]" />
                </span>
                {PALETTES[id]}
                {(id === 'tide' || id === 'vellum') && (
                  <span className="text-xs font-normal text-muted-foreground">
                    {id === 'vellum' ? '米黄' : '白色'}
                  </span>
                )}
                {id === selected && <Check size={15} aria-hidden className="palette-check ml-auto shrink-0 text-primary" />}
              </span>
            </button>)}
          </div>
        </section>
      </SettingsCard>}
      <WallpaperSettingsCard />
      <SettingsCard>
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
  </div>
}
