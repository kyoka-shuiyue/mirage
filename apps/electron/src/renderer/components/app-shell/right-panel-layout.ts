export const RIGHT_PANEL_MAX_VIEWPORT_RATIO = 3 / 5
export const MIN_MAIN_AREA_WIDTH = 320

/** 并排放不下舒适的阅读区时，文件工作区临时浮在右侧；不改写用户保存的宽度。 */
export function getCompactWorkspaceLayout(viewportWidth: number, sidebarWidth: number): { overlay: boolean; width: number } {
  const available = Math.max(0, viewportWidth - sidebarWidth)
  return { overlay: available < 780, width: Math.min(420, available) }
}

/** 首次显示会话时按可用空间初始化，之后保留该会话的手动开关。 */
export function initializeRightPanelOpenState(
  previous: Record<string, boolean>,
  sessionId: string,
  viewportWidth: number,
  sidebarWidth: number,
): Record<string, boolean> {
  if (!sessionId || typeof previous[sessionId] === 'boolean') return previous
  // 常见半屏窗口即使已折叠左栏，也优先把空间留给新对话。
  const open = viewportWidth >= 1024 && !getCompactWorkspaceLayout(viewportWidth, sidebarWidth).overlay
  return { ...previous, [sessionId]: open }
}

export function getRightPanelMaxWidth(
  viewportWidth: number,
  leftSidebarOccupiedWidth: number,
  allowFullAvailableWidth = false,
): number {
  const availableWidth = viewportWidth - leftSidebarOccupiedWidth - MIN_MAIN_AREA_WIDTH
  return Math.max(
    0,
    allowFullAvailableWidth
      ? availableWidth
      : Math.min(
        Math.floor(viewportWidth * RIGHT_PANEL_MAX_VIEWPORT_RATIO),
        availableWidth,
      ),
  )
}

export function clampRightPanelWidth(
  width: number,
  viewportWidth: number,
  minimumWidth: number,
  leftSidebarOccupiedWidth: number,
  allowFullAvailableWidth = false,
): number {
  const maximumWidth = getRightPanelMaxWidth(
    viewportWidth,
    leftSidebarOccupiedWidth,
    allowFullAvailableWidth,
  )
  const effectiveMinimumWidth = Math.min(minimumWidth, maximumWidth)
  return Math.max(effectiveMinimumWidth, Math.min(maximumWidth, width))
}
