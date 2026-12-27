import * as React from 'react'
import { toast } from 'sonner'
import { useAtom, useAtomValue, type PrimitiveAtom } from 'jotai'
import { Camera, Check, ChevronDown, ExternalLink, ImagePlus, Play, Volume2 } from 'lucide-react'
import Picker from '@emoji-mart/react'
import data from '@emoji-mart/data'
import zh from '@emoji-mart/data/i18n/zh.json'
import { SettingsSection, SettingsCard, SettingsRow, SettingsToggle, ROW_CLASS, LABEL_CLASS } from './primitives'
import { Button } from '../ui/button'
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '../ui/collapsible'
import { Popover, PopoverTrigger, PopoverContent } from '../ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { UserAvatar } from '../chat/UserAvatar'
import { buildModelOptions } from '../chat/ModelSelector'
import { channelsAtom, channelsLoadedAtom } from '@/atoms/chat-atoms'
import { userProfileAtom } from '@/atoms/user-profile'
import { resolvedThemeAtom } from '@/atoms/theme'
import {
  notificationsEnabledAtom,
  notificationSoundEnabledAtom,
  notificationSoundsAtom,
  updateNotificationsEnabled,
  updateNotificationSoundEnabled,
  updateNotificationSound,
  playNotificationSound,
  NOTIFICATION_SOUNDS,
  DEFAULT_NOTIFICATION_SOUNDS,
} from '@/atoms/notifications'
import {
  agentTabReviewerAtom,
  agentTabShareArtifactsAtom,
  agentTabSuggestionsEnabledAtom,
  persistentAutoTabEnabledAtom,
  updateAgentTabReviewer,
  updateAgentTabShareArtifacts,
  updateAgentTabSuggestionsEnabled,
  updatePersistentAutoTabEnabled,
  longTextPasteAsAttachmentEnabledAtom,
  richTextRenderingEnabledAtom,
  sessionHoverPreviewEnabledAtom,
  productivityToolsAtom,
  updateProductivityTools,
  updateLongTextPasteAsAttachmentEnabled,
  updateRichTextRenderingEnabled,
  updateSessionHoverPreviewEnabled,
} from '@/atoms/ui-preferences'
import { cn } from '@/lib/utils'
import { detectIsMac, detectIsWindows } from '@/lib/platform'
import { getEffectiveSoundPackId } from '@/lib/notification-sound-selection'
import type { AgentTabReviewer, NotificationSoundId, ProductivityToolsSettings } from '@/types/settings'

const TOOLS = [
  { key: 'todosEnabled', label: 'Todo', description: '显示 Todo 入口，允许 Agent 使用 Todo 工具' },
  { key: 'calendarEnabled', label: '日程', description: '显示日程入口，允许 Agent 使用日程工具' },
  { key: 'obsidianEnabled', label: 'Obsidian', description: '显示 Obsidian 入口，允许 Agent 使用已配置的 Vault' },
] as const

function showSaveError(): void {
  toast.error('设置未能保存，已保留原值，请重试')
}

function usePreferenceToggle(atom: PrimitiveAtom<boolean>, save: (value: boolean) => Promise<void>) {
  const [checked, setChecked] = useAtom(atom)
  return {
    checked,
    onCheckedChange(value: boolean) {
      void save(value).then(() => setChecked(value)).catch(showSaveError)
    },
  }
}

export function GeneralSettings(): React.ReactElement {
  const notifications = usePreferenceToggle(notificationsEnabledAtom, updateNotificationsEnabled)
  const sound = usePreferenceToggle(notificationSoundEnabledAtom, updateNotificationSoundEnabled)
  const paste = usePreferenceToggle(longTextPasteAsAttachmentEnabledAtom, updateLongTextPasteAsAttachmentEnabled)
  const markdown = usePreferenceToggle(richTextRenderingEnabledAtom, updateRichTextRenderingEnabled)
  const preview = usePreferenceToggle(sessionHoverPreviewEnabledAtom, updateSessionHoverPreviewEnabled)
  const [tools, setTools] = useAtom(productivityToolsAtom)
  const [prefs, setPrefs] = React.useState({
    archiveAfterDays: 7,
    gitAttributionEnabled: false,
    agentIsland: { enabled: true },
  })
  const isWindows = detectIsWindows()

  React.useEffect(() => {
    window.electronAPI.getSettings().then((settings) => {
      setPrefs({
        archiveAfterDays: settings.archiveAfterDays ?? 7,
        gitAttributionEnabled: settings.gitAttributionEnabled === true,
        agentIsland: { enabled: settings.agentIsland?.enabled ?? true },
      })
    }).catch(() => toast.error('无法读取通用设置，请重新打开设置页'))
  }, [])

  async function savePreference<K extends keyof typeof prefs>(key: K, value: typeof prefs[K]) {
    setPrefs((current) => ({ ...current, [key]: value }))
    try {
      await window.electronAPI.updateSettings({ [key]: value })
    } catch {
      setPrefs((current) => current[key] === value ? { ...current, [key]: prefs[key] } : current)
      showSaveError()
    }
  }

  async function saveTool(key: keyof ProductivityToolsSettings, enabled: boolean) {
    const next = { ...tools, [key]: enabled }
    setTools(next)
    try {
      await updateProductivityTools(next)
    } catch {
      setTools(current => current[key] === enabled ? { ...current, [key]: tools[key] } : current)
      showSaveError()
    }
  }

  return (
    <div className="space-y-6">
      <SettingsSection title="用户档案">
        <SettingsCard>
          <ProfileEditor />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="输入与会话">
        <SettingsCard>
          <SettingsToggle
            label="长文本粘贴转附件"
            description="粘贴超过 2000 字的文本时，自动生成可预览和编辑的附件"
            {...paste}
          />
          <SettingsToggle
            label="输入框 Markdown 渲染"
            description="实时显示粗体、标题等格式。关闭后使用纯文本，保留 @ 引用"
            {...markdown}
          />
          <SettingsToggle
            label="会话悬浮预览"
            description="鼠标悬停在左侧会话上时，显示会话内容迷你地图"
            {...preview}
          />
          <SettingsRow label="自动归档" description="对话超过指定天数未更新时自动归档，置顶对话除外">
            <Select
              value={String(prefs.archiveAfterDays)}
              onValueChange={(value) => savePreference('archiveAfterDays', Number(value))}
            >
              <SelectTrigger aria-label="自动归档" className="h-8 w-24 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[0, 7, 14, 30, 60].map((days) => (
                  <SelectItem key={days} value={String(days)}>{days ? `${days} 天` : '禁用'}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <AgentTabSettings />

      <SettingsSection title="通知与声音">
        <SettingsCard>
          <SettingsToggle label="桌面通知" description="Agent 完成任务或需要你操作时发送通知" {...notifications} />
          {(isWindows || detectIsMac()) && (
            <SettingsToggle
              label={isWindows ? 'Agent 状态通知' : 'Agent 灵动岛'}
              description={isWindows
                ? notifications.checked ? '在任务栏托盘显示 Agent 运行状态，悬停查看会话详情' : '开启桌面通知后，可在托盘查看 Agent 状态'
                : '在 macOS 刘海屏显示需要接手的 Agent 和 1 小时内的待办及日程'}
              checked={prefs.agentIsland.enabled}
              disabled={isWindows && !notifications.checked}
              onCheckedChange={(enabled) => savePreference('agentIsland', { enabled })}
            />
          )}
          <SettingsToggle
            label="通知提示音"
            description={notifications.checked
              ? '在任务完成、需要确认或回答问题、日程到期时播放提示音'
              : '先开启桌面通知，再设置提示音'}
            disabled={!notifications.checked}
            {...sound}
          />
          <SoundLibrary disabled={!notifications.checked || !sound.checked} />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="工具与集成">
        <SettingsCard>
          {TOOLS.map(({ key, label, description }) => (
            <SettingsToggle
              key={key}
              label={label}
              description={description}
              checked={tools[key]}
              onCheckedChange={(enabled) => saveTool(key, enabled)}
            />
          ))}
          <SettingsToggle
            label="Git/PR 标识"
            description="Agent 提交 commit 或创建 PR 时附加 Mirage 标识，不含外部链接"
            checked={prefs.gitAttributionEnabled}
            onCheckedChange={(enabled) => savePreference('gitAttributionEnabled', enabled)}
          />
        </SettingsCard>
      </SettingsSection>
    </div>
  )
}

function reviewerKey(reviewer: AgentTabReviewer): string {
  return typeof reviewer === 'string' ? reviewer : JSON.stringify([reviewer.channelId, reviewer.modelId])
}

function AgentTabSettings(): React.ReactElement {
  const suggestions = usePreferenceToggle(agentTabSuggestionsEnabledAtom, updateAgentTabSuggestionsEnabled)
  const autoTab = usePreferenceToggle(persistentAutoTabEnabledAtom, updatePersistentAutoTabEnabled)
  const [reviewer, setReviewer] = useAtom(agentTabReviewerAtom)
  const [share, setShare] = useAtom(agentTabShareArtifactsAtom)
  const [saving, setSaving] = React.useState(false)
  const channels = useAtomValue(channelsAtom)
  const loaded = useAtomValue(channelsLoadedAtom)
  const models = React.useMemo(() => buildModelOptions(channels), [channels])
  const key = reviewerKey(reviewer)
  const selected = models.find((model) => reviewerKey(model) === key)
  const label = reviewer === 'local' ? '本地检查' : reviewer === 'follow' ? '跟随主模型'
    : selected ? `${selected.channelName} · ${selected.modelName}`
      : loaded ? `不可用 · ${reviewer.modelId || '请重新选择'}` : '正在读取模型…'

  function selectReviewer(value: string) {
    const model = models.find((option) => reviewerKey(option) === value)
    const next = value === 'local' || value === 'follow' ? value
      : model && { channelId: model.channelId, modelId: model.modelId }
    if (!next || saving || value === key) return
    setSaving(true)
    void updateAgentTabReviewer(next).then(() => {
      setReviewer(next)
      setShare(false)
    }).catch(showSaveError).finally(() => setSaving(false))
  }

  function changeSharing(enabled: boolean) {
    if (saving || reviewer === 'local' || (enabled && reviewer !== 'follow' && !selected)) return
    setSaving(true)
    void updateAgentTabShareArtifacts(enabled, reviewer).then(() => setShare(enabled))
      .catch(showSaveError).finally(() => setSaving(false))
  }

  return (
    <SettingsSection title="Agent 续接">
      <SettingsCard>
        <SettingsToggle
          label="Tab 建议"
          description="按 Tab 把建议填入草稿，修改后再发送。悬停灰字或在输入框按 F2 查看依据，按 Esc 忽略建议。"
          {...suggestions}
        />
        <SettingsToggle
          label="Persistent 自动接续"
          description="仅在 Persistent 模式下，模型按任务难度选择 5～20 轮复核上限。只继续已授权的工作，达标、没有新进展或需要确认时提前停止。"
          {...autoTab}
        />
        <SettingsRow
          label="复核模型"
          description="本地检查无需调用模型。选择模型复核会将本轮任务、结果和相关摘要发给所选模型，可能消耗额外额度。"
        >
          <Select value={key} onValueChange={selectReviewer} disabled={saving}>
            <SelectTrigger aria-label="复核模型" title={label} className="h-8 w-[clamp(8rem,24vw,14rem)] text-sm">
              <SelectValue><span className="block truncate">{label}</span></SelectValue>
            </SelectTrigger>
            <SelectContent align="end" className="max-h-80 max-w-[min(24rem,calc(100vw-2rem))]">
              <SelectItem value="local">本地检查</SelectItem>
              <SelectItem value="follow">跟随主模型</SelectItem>
              {models.map((model) => (
                <SelectItem key={reviewerKey(model)} value={reviewerKey(model)} className="break-all" title={model.modelId}>
                  {model.channelName} · {model.modelName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
        <SettingsToggle
          label="分享成品片段"
          description={reviewer === 'local'
            ? '先选择复核模型。开启后可将本轮在本机查验过的成品节选或画面发给该模型，可能消耗额外额度。'
            : '允许把本轮在本机查验过的成品节选或画面发给复核模型，每次最多 4000 字、3 张图，可能消耗额外额度。'
              + (reviewer === 'follow' ? '接收模型会随会话的主模型改变。' : '') + '更换复核选项后需重新开启。'}
          checked={reviewer !== 'local' && share}
          disabled={saving || reviewer === 'local' || (!share && reviewer !== 'follow' && !selected)}
          onCheckedChange={changeSharing}
        />
      </SettingsCard>
    </SettingsSection>
  )
}

function ProfileEditor(): React.ReactElement {
  const [profile, setProfile] = useAtom(userProfileAtom)
  const theme = useAtomValue(resolvedThemeAtom)
  const [editingName, setEditingName] = React.useState(false)
  const [pickerOpen, setPickerOpen] = React.useState(false)
  const fileInput = React.useRef<HTMLInputElement>(null)

  async function saveProfile(change: Partial<typeof profile>) {
    try {
      setProfile(await window.electronAPI.updateUserProfile(change))
      if (change.avatar) setPickerOpen(false)
      if (change.userName) setEditingName(false)
    } catch {
      toast.error('用户档案未能保存，请重试')
    }
  }

  function uploadImage(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onerror = () => toast.error('无法读取这张图片，请重新选择')
    reader.onload = () => {
      if (typeof reader.result === 'string') void saveProfile({ avatar: reader.result })
    }
    reader.readAsDataURL(file)
    event.target.value = ''
  }

  return (
    <div className="flex items-center gap-4 p-4">
      <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
        <PopoverTrigger asChild>
          <button type="button" aria-label="更换头像" className="group relative rounded-[20%]">
            <UserAvatar avatar={profile.avatar} size={52} />
            <span className="absolute inset-0 grid place-items-center rounded-[20%] bg-black/40 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              <Camera className="size-5 text-white" />
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent side="right" align="start" sideOffset={12}
          className="proma-surface-solid w-auto overflow-hidden rounded-xl border-none p-0 shadow-xl">
          <Picker
            data={data}
            i18n={zh}
            onEmojiSelect={({ native }: { native: string }) => saveProfile({ avatar: native })}
            locale="zh"
            theme={theme}
            previewPosition="none"
            skinTonePosition="search"
            perLine={8}
          />
          <Button variant="ghost" className="w-full" onClick={() => fileInput.current?.click()}>
            <ImagePlus /> 上传自定义图片
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            className="hidden"
            onChange={uploadImage}
          />
        </PopoverContent>
      </Popover>
      <div className="min-w-0 flex-1">
        {editingName ? (
          <input
            aria-label="显示名称"
            defaultValue={profile.userName}
            onBlur={(event) => {
              const userName = event.currentTarget.value.trim()
              if (userName) void saveProfile({ userName })
              else setEditingName(false)
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Escape') event.currentTarget.value = ''
              if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
            }}
            maxLength={30}
            autoFocus
            className="w-full max-w-[200px] border-b-2 border-primary bg-transparent text-base font-semibold outline-none"
          />
        ) : (
          <button onClick={() => setEditingName(true)} className="break-all text-left text-base font-semibold hover:text-primary">
            {profile.userName}
          </button>
        )}
        <p className="mt-0.5 text-sm text-muted-foreground">点击头像更换，点击名字编辑</p>
      </div>
    </div>
  )
}

const SOUND_SCENES = [
  { type: 'taskComplete', label: '任务完成' },
  { type: 'permissionRequest', label: '权限审批' },
  { type: 'exitPlanMode', label: '计划审批' },
  { type: 'planningReminder', label: '日程提醒' },
] as const

function SoundLibrary({ disabled }: { disabled: boolean }): React.ReactElement {
  const [sounds, setSounds] = useAtom(notificationSoundsAtom)
  const [active, setActive] = React.useState<typeof SOUND_SCENES[number]>(SOUND_SCENES[0])
  const scenes = SOUND_SCENES.map((scene) => {
    const id = sounds[scene.type] ?? DEFAULT_NOTIFICATION_SOUNDS[scene.type]
    const pack = id === 'none' ? undefined : getEffectiveSoundPackId(id)
    return { scene, id, sound: NOTIFICATION_SOUNDS.find((sound) => sound.id === pack) }
  })
  const current = scenes.find(({ scene }) => scene.type === active.type)
  const enabledCount = scenes.filter(({ id }) => id !== 'none').length
  if (!current) throw new Error('未找到当前通知音场景')

  async function selectSound(id: NotificationSoundId) {
    try {
      setSounds(await updateNotificationSound(active.type, id, sounds))
    } catch {
      showSaveError()
    }
  }

  function playButton(id: NotificationSoundId, label: string) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="shrink-0 rounded-full focus-visible:ring-2"
        disabled={disabled || id === 'none'}
        aria-label={label}
        title={label}
        onClick={() => playNotificationSound(id, active.type)}
      >
        <Play />
      </Button>
    )
  }

  return (
    <Collapsible>
      <CollapsibleTrigger
        className={cn(ROW_CLASS, 'group w-full gap-2 text-left hover:bg-muted/50 focus-visible:ring-inset focus-visible:ring-2')}
      >
        <span className={LABEL_CLASS}>声音库</span>
        <span className="ml-auto text-sm text-muted-foreground">
          {disabled ? '提示音已关闭' : `已启用 ${enabledCount} / ${scenes.length} 个场景`}
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 px-4 pb-4">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-1 rounded-lg bg-muted/60 p-1">
          {scenes.map(({ scene, sound }) => (
            <button
              key={scene.type}
              type="button"
              disabled={disabled}
              aria-pressed={active.type === scene.type}
              onClick={() => setActive(scene)}
              className="rounded-md p-2 text-sm hover:bg-background/50 disabled:opacity-60 aria-pressed:bg-background aria-pressed:font-medium aria-pressed:shadow-sm"
            >
              {scene.label}
              <span className="block text-xs text-muted-foreground">{sound?.label ?? '已关闭'}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {current.sound && (
            <>
              <img src={current.sound.image} alt="" className="h-12 w-16 rounded-md object-cover" />
              <div className="min-w-0 flex-1 basis-32">
                <p className="text-sm font-medium">{active.label} · {current.sound.label}</p>
                <p className="text-xs text-muted-foreground">{current.sound.description} · {current.sound.duration} 秒</p>
              </div>
              {playButton(current.id, `试听${active.label}`)}
            </>
          )}
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            aria-pressed={current.id === 'none'}
            onClick={() => selectSound(current.id === 'none' ? DEFAULT_NOTIFICATION_SOUNDS[active.type] : 'none')}
          >
            <Volume2 /> {current.id === 'none' ? '恢复默认音效' : '关闭此场景音效'}
          </Button>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-2">
          {NOTIFICATION_SOUNDS.map((sound) => {
            const selected = current.sound?.id === sound.id
            return (
              <div
                key={sound.id}
                className={cn('flex items-center rounded-lg border border-border/50 pr-1', selected && 'border-primary/60 bg-muted/50')}
              >
                <button
                  type="button"
                  disabled={disabled}
                  aria-pressed={selected}
                  onClick={() => selectSound(sound.id)}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md p-2 text-left hover:bg-muted/50 disabled:opacity-60"
                >
                  <img src={sound.image} alt="" className="size-10 rounded object-cover" />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1 text-sm font-medium">
                      {sound.label}
                      {selected && <Check className="size-4 text-primary" />}
                    </span>
                    <span className="block text-xs text-muted-foreground">{sound.description}</span>
                  </span>
                </button>
                {playButton(sound.id, `试听 ${sound.label}`)}
              </div>
            )
          })}
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          音效与插画来自 <a className="underline" href="https://uisfx.com/" target="_blank" rel="noreferrer">UI SFX</a>，采用 CC0 公共领域许可。
          <a className="inline-flex items-center gap-1 hover:underline" href="https://uisfx.com/#sound-library" target="_blank" rel="noreferrer">
            查看音效库 <ExternalLink className="size-3" />
          </a>
        </p>
      </CollapsibleContent>
    </Collapsible>
  )
}
