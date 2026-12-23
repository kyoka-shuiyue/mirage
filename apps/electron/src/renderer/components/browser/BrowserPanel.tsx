import * as React from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import type { BrowserViewState } from '@proma/shared'
import { ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { BROWSER_RISK_DISCLAIMER_VERSION } from '@/types/settings'
import { browserPendingNavigationMapAtom } from '@/atoms/browser-atoms'
import { BrowserSlot } from './BrowserSlot'
import { BrowserToolbar } from './BrowserToolbar'
import { BrowserElementFeedbackBar } from './BrowserElementFeedback'
import { BrowserReviewCanvas } from './BrowserReviewCanvas'
import { useBrowserReview, type BrowserElementFeedback } from './useBrowserElementFeedback'
import { shouldReuseInitialBrowserTab } from './agent-browser-link-utils'

/** 加号菜单最多 7 项；为原生 WebContentsView 预留完整菜单及安全间距。 */
const ADD_TAB_MENU_CLEARANCE_PX = 256

interface BrowserPanelProps {
  sessionId: string
  /** 由右侧统一顶栏选中的网页。 */
  tabId: string
  state: BrowserViewState | null
  /** 右侧加号菜单展开时，原生浏览器必须避让其 renderer 区域。 */
  isAddTabMenuOpen?: boolean
  feedback?: BrowserElementFeedback
}

export function BrowserPanel({ sessionId, tabId, state, isAddTabMenuOpen = false, feedback }: BrowserPanelProps): React.ReactElement {
  const [riskAcknowledged, setRiskAcknowledged] = React.useState<boolean | null>(null)
  const [savingRiskAcknowledgement, setSavingRiskAcknowledgement] = React.useState(false)
  const pendingNavigationUrl = useAtomValue(browserPendingNavigationMapAtom).get(sessionId)
  const setPendingNavigationMap = useSetAtom(browserPendingNavigationMapAtom)
  const tab = state?.tabs.find(item => item.tabId === tabId)
  const review = useBrowserReview(sessionId, tabId, tab?.url ?? '', riskAcknowledged ? feedback?.connect : undefined)
  const reviewDisabled = !tab || tab.loading || !/^https?:\/\//i.test(tab.url) || isAddTabMenuOpen

  React.useEffect(() => {
    let cancelled = false
    void window.electronAPI.getSettings()
      .then((settings) => {
        if (!cancelled) setRiskAcknowledged((settings.browserRiskDisclaimerVersion ?? 0) >= BROWSER_RISK_DISCLAIMER_VERSION)
      })
      .catch((error) => {
        console.error('[受管浏览器] 读取风险告知状态失败:', error)
        if (!cancelled) setRiskAcknowledged(false)
      })
    return () => { cancelled = true }
  }, [])

  const closeBrowser = React.useCallback(async () => {
    try {
      await window.electronAPI.closeAgentBrowser(sessionId)
    } catch (error) {
      console.error('[受管浏览器] 关闭失败:', error)
    }
  }, [sessionId])

  const acceptRiskDisclaimer = React.useCallback(async () => {
    setSavingRiskAcknowledgement(true)
    try {
      await window.electronAPI.updateSettings({ browserRiskDisclaimerVersion: BROWSER_RISK_DISCLAIMER_VERSION })
      setRiskAcknowledged(true)
      if (pendingNavigationUrl) {
        try {
          const currentState = await window.electronAPI.getAgentBrowserState(sessionId)
          if (!currentState) throw new Error('受管浏览器会话不存在。')
          if (shouldReuseInitialBrowserTab(currentState)) {
            await window.electronAPI.navigateAgentBrowser({ sessionId, url: pendingNavigationUrl })
          } else {
            await window.electronAPI.createAgentBrowserTab({ sessionId, url: pendingNavigationUrl })
          }
        } catch (error) {
          console.error('[受管浏览器] 打开待处理链接失败:', error)
        } finally {
          setPendingNavigationMap((previous) => {
            const next = new Map(previous)
            next.delete(sessionId)
            return next
          })
        }
      } else {
        // 重新进入 controller.open，让已确认风险的用户初始标签导航到默认 Google 页面。
        await window.electronAPI.openAgentBrowser(sessionId)
      }
    } catch (error) {
      console.error('[受管浏览器] 保存风险告知确认失败:', error)
    } finally {
      setSavingRiskAcknowledgement(false)
    }
  }, [pendingNavigationUrl, sessionId, setPendingNavigationMap])

  return (
    <div className="proma-surface-solid flex h-full min-w-0 flex-col overflow-hidden border-l border-border/80 bg-content-area titlebar-no-drag">
      <BrowserToolbar key={`${sessionId}/${tabId}`} sessionId={sessionId} tabId={tabId} state={state} disabled={riskAcknowledged !== true || !!review.frame} />
      {riskAcknowledged === true ? (
        <div
          className="flex flex-1 min-h-0 flex-col"
          style={isAddTabMenuOpen ? { paddingTop: ADD_TAB_MENU_CLEARANCE_PX } : undefined}
        >
          {review.frame
            ? <BrowserReviewCanvas review={review} />
            : <BrowserSlot key={tabId} sessionId={sessionId} tabId={tabId} onLayoutReady={review.onLayoutReady} />}
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 items-center justify-center bg-muted/15 px-8 text-center">
          <div className="max-w-sm space-y-2 text-muted-foreground">
            <ShieldAlert className="mx-auto size-7 text-amber-500/90" />
            <p className="text-sm font-medium text-foreground">使用前请阅读风险告知</p>
            <p className="text-xs leading-5">受管浏览器将在确认后启用，登录状态只保存在本机。</p>
          </div>
        </div>
      )}
      {riskAcknowledged === true && <BrowserElementFeedbackBar review={review} disabled={reviewDisabled} />}
      <AlertDialog open={riskAcknowledged === false} onOpenChange={(open) => { if (!open && !savingRiskAcknowledgement) void closeBrowser() }}>
        <AlertDialogContent className="max-w-xl">
          <AlertDialogHeader>
            <div className="mb-1 flex size-10 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <ShieldAlert className="size-5" />
            </div>
            <AlertDialogTitle className="text-balance">首次使用受管浏览器</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-left leading-6">
                <p>Mirage 可让 Agent 在浏览器中读取、搜索、点击和输入。部分平台可能将这些行为或高频操作识别为自动化活动。</p>
                <p>这可能导致验证码、限流、功能限制、账号风控，严重时可能造成账号处罚或封禁。请自行了解并遵守目标平台规则，并自行承担相应风险。</p>
                <p className="text-xs">Mirage 不会保证第三方平台接受这些操作；请避免不必要的高频互动，并在重要操作前核对页面状态。</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={savingRiskAcknowledgement}>暂不使用</AlertDialogCancel>
            <Button type="button" disabled={savingRiskAcknowledgement} onClick={() => void acceptRiskDisclaimer()}>
              {savingRiskAcknowledgement ? '正在确认…' : '我已知悉并承担风险'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
