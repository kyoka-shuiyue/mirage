import * as React from "react";
import { useAtom, useAtomValue } from "jotai";
import { cn } from "@/lib/utils";
import { detectIsWindows } from "@/lib/platform";
import { getWindowTitlebarDragInsetStyle } from "@/lib/window-titlebar-layout";
import {
  Settings,
  Radio,
  ImagePlus,
  ChartNoAxesCombined,
  Palette,
  Info,
  Globe,
  Bot,
  ArrowLeft,
  Keyboard,
  HardDriveDownload,
  HardDrive,
} from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ShortcutKeycaps } from "@/components/shortcuts/ShortcutKeycaps";
import {
  settingsTabAtom,
  channelFormDirtyAtom,
  settingsCloseRequestedAtom,
  settingsPendingSessionNavigationAtom,
  type SettingsSessionNavigation,
} from "@/atoms/settings-tab";
import type { SettingsTab } from "@/atoms/settings-tab";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ChannelSettings } from "./ChannelSettings";
import { ImageGenerationSettings } from "./ImageGenerationSettings";
import { TokenUsageSettings } from "./TokenUsageSettings";
import { GeneralSettings } from "./GeneralSettings";
import { ProxySettings } from "./ProxySettings";
import { AppearanceSettings } from "./AppearanceSettings";
import { AboutSettings } from "./AboutSettings";
import { BotHubSettings } from "./BotHubSettings";
import { ShortcutSettings } from "./ShortcutSettings";
import { MigrationSettings } from "./MigrationSettings";
import { StorageSettings } from "./StorageSettings";
import { useOpenSession } from '@/hooks/useOpenSession'

// 一个入口对应一个页面，分组、渲染与快捷跳转用同一组 ID。
const pages = {
  general: ['通用设置', Settings, GeneralSettings],
  appearance: ['外观设置', Palette, AppearanceSettings],
  shortcuts: ['快捷键管理', Keyboard, ShortcutSettings],
  channels: ['模型配置', Radio, ChannelSettings],
  'image-generation': ['生图模型', ImagePlus, ImageGenerationSettings],
  'token-usage': ['Token 用量', ChartNoAxesCombined, TokenUsageSettings],
  bots: ['远程连接', Bot, BotHubSettings],
  proxy: ['代理设置', Globe, ProxySettings],
  storage: ['磁盘管理', HardDrive, StorageSettings],
  migration: ['数据迁移', HardDriveDownload, MigrationSettings],
  about: ['关于/更新', Info, AboutSettings],
} satisfies Record<SettingsTab, [string, typeof Settings, React.ComponentType]>

const groups: Record<string, SettingsTab[]> = {
  偏好: ['general', 'appearance', 'shortcuts'],
  模型与用量: ['channels', 'image-generation', 'token-usage'],
  连接与系统: ['bots', 'proxy', 'storage', 'migration', 'about'],
}

interface SettingsPanelProps {
  onClose?: () => void;
}

/** 编辑后需要「保存」才生效的标签页：离开或关闭前要确认是否放弃 */
const UNSAVED_GUARD_TABS: readonly SettingsTab[] = ['channels', 'image-generation']

export function SettingsPanel({
  onClose,
}: SettingsPanelProps): React.ReactElement {
  const isWindows = React.useMemo(() => detectIsWindows(), [])
  const [activeTab, setActiveTab] = useAtom(settingsTabAtom);
  const channelFormDirty = useAtomValue(channelFormDirtyAtom);
  const [closeRequested, setCloseRequested] = useAtom(settingsCloseRequestedAtom);
  const [pendingSessionNavigation, setPendingSessionNavigation] = useAtom(settingsPendingSessionNavigationAtom);
  const openSession = useOpenSession()
  /** 统一的退出拦截对话框状态 */
  type PendingAction =
    | { type: 'tab'; tabId: SettingsTab }
    | { type: 'close' }
    | { type: 'session'; navigation: SettingsSessionNavigation }
    | null
  const [pendingAction, setPendingAction] = React.useState<PendingAction>(null)
  const showNavDialog = pendingAction !== null

  /** 执行待处理的操作 */
  const executePendingAction = (): void => {
    if (!pendingAction) return
    if (pendingAction.type === 'tab') {
      setActiveTab(pendingAction.tabId)
    } else if (pendingAction.type === 'session') {
      openSession(
        pendingAction.navigation.type,
        pendingAction.navigation.sessionId,
        pendingAction.navigation.title,
        {
          bypassSettingsGuard: true,
          onOpened: pendingAction.navigation.onOpened,
        },
      )
    } else {
      onClose?.()
    }
    setPendingAction(null)
  }

  /** 取消待处理的操作 */
  const cancelPendingAction = (): void => {
    setPendingAction(null)
  }

  /** 当前页是否有未保存内容（渠道表单、生图设置共用同一个脏状态） */
  const hasUnsavedChanges = channelFormDirty && UNSAVED_GUARD_TABS.includes(activeTab)

  /** 切换标签页时检测是否有未保存内容 */
  const handleTabChange = (tabId: SettingsTab): void => {
    if (tabId === activeTab) return
    if (hasUnsavedChanges) {
      setPendingAction({ type: 'tab', tabId })
      return
    }
    setActiveTab(tabId)
  }

  /** 关闭设置面板时检测是否有未保存内容 */
  const handleClose = React.useCallback((): void => {
    if (hasUnsavedChanges) {
      setPendingAction({ type: 'close' })
      return
    }
    onClose?.()
  }, [hasUnsavedChanges, onClose])

  /** 按 ESC 退出设置面板：window 级监听确保焦点在设置面板内任何位置（含 body）都生效；
   *  Radix 弹层（Select 下拉/AlertDialog/Popover 等）处理 ESC 时会 preventDefault，
   *  此时交给弹层自行关闭，不退出设置。 */
  React.useEffect(() => {
    const handleWindowKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      if (e.defaultPrevented) return
      handleClose()
    }
    window.addEventListener('keydown', handleWindowKeyDown)
    return () => window.removeEventListener('keydown', handleWindowKeyDown)
  }, [handleClose])

  // 左侧会话点击在渠道表单有未保存内容时，由 useOpenSession 暂存目标并交给此处确认。
  React.useEffect(() => {
    if (!pendingSessionNavigation) return
    setPendingAction({ type: 'session', navigation: pendingSessionNavigation })
    setPendingSessionNavigation(null)
  }, [pendingSessionNavigation, setPendingSessionNavigation])

  // Cmd+W 等外部关闭请求：弹出确认对话框
  React.useEffect(() => {
    if (closeRequested && UNSAVED_GUARD_TABS.includes(activeTab)) {
      setPendingAction({ type: 'close' })
      setCloseRequested(false)
    }
  }, [closeRequested, activeTab, setCloseRequested])

  const [, , Page] = pages[activeTab] ?? pages.general
  return (
    <div className="settings-shell flex h-full min-h-0 flex-col bg-content-area text-foreground">
      <div className="settings-titlebar relative h-[35px] flex-shrink-0 bg-[var(--sidebar-surface-painted)]">
        <div
          aria-hidden="true"
          className="titlebar-drag-region pointer-events-none absolute inset-y-0 left-0"
          style={getWindowTitlebarDragInsetStyle(isWindows)}
        />
      </div>

      {/* 主体：左导航 + 右内容 */}
      <div className="flex flex-1 min-h-0">
        <aside className="settings-nav flex w-[clamp(174px,18vw,230px)] shrink-0 flex-col border-r border-border/70 bg-[var(--sidebar-surface-painted)]">
          <nav aria-label="设置" className="flex-1 overflow-y-auto px-3 pb-3 scrollbar-thin">
            {Object.entries(groups).map(([name, tabs]) => (
              <section key={name} className="mt-4 space-y-0.5">
                <h3 className="px-3 pb-1 text-xs font-medium text-muted-foreground">{name}</h3>
                {tabs.map(id => {
                  const [label, Icon] = pages[id]
                  const active = activeTab === id
                  return (
                    <button key={id} aria-current={active ? 'page' : undefined} onClick={() => handleTabChange(id)}
                      className={cn('flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm motion-safe:transition-colors',
                        active ? 'bg-accent text-accent-foreground font-semibold' : 'text-foreground/80 hover:bg-foreground/5')}>
                      <Icon size={16} strokeWidth={active ? 2 : 1.7} />
                      {label}
                    </button>
                  )
                })}
              </section>
            ))}
          </nav>
          <button onClick={handleClose} className="m-3 flex items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-background/60 hover:text-foreground">
            <ArrowLeft size={16} />返回
            <span aria-hidden className="ml-auto"><ShortcutKeycaps accelerator="Esc" /></span>
          </button>
        </aside>
        <ScrollArea key={activeTab} className="settings-content min-w-0 flex-1 bg-content-area">
          <div className="mx-auto w-full max-w-[1120px] px-5 pb-12 pt-6 lg:px-9">
            <Page />
          </div>
        </ScrollArea>
      </div>

      {/* 退出拦截弹窗（侧边栏导航 / X 关闭 / Cmd+W） */}
      <AlertDialog open={showNavDialog} onOpenChange={(open) => { if (!open) cancelPendingAction() }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>放弃未保存的更改？</AlertDialogTitle>
            <AlertDialogDescription>
              当前设置尚未保存，确定要离开吗？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={cancelPendingAction}>留在当前页</AlertDialogCancel>
            <AlertDialogAction onClick={executePendingAction}>放弃并离开</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
