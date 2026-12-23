export function isNewBrowserTabLayoutRevision(revision: number, previousRevision: number): boolean {
  return Number.isSafeInteger(revision) && revision > previousRevision
}

interface PageIdentity {
  sessionId: string
  tabId: string
}

/**
 * 每个网页单独比较 bounds 代际，整窗只比较挂载名单。A 和 B 的 show 即使乱序，
 * 只要最新名单仍包含二者即可同时显示。名单只授权显示，不替其他页面执行 show。
 */
export class BrowserPresentationScope {
  private revision = 0
  private pages: PageIdentity[] = []
  private legacyOwner: string | null = null

  update(revision: number, sessionId: string, mountedTabs?: PageIdentity[]): boolean {
    if (!isNewBrowserTabLayoutRevision(revision, this.revision)) return false
    this.revision = revision
    this.legacyOwner = mountedTabs ? null : sessionId
    this.pages = mountedTabs ?? []
    return true
  }

  allows(sessionId: string, tabId: string): boolean {
    return this.legacyOwner === sessionId
      || this.pages.some((page) => page.sessionId === sessionId && page.tabId === tabId)
  }
}
