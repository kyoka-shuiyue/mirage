/** 仅允许当前栏的空白区域或横幅内部响应快捷键，保留按钮、IME 和其他输入控件的操作。 */
export function ownsBannerShortcut(event: KeyboardEvent, root: HTMLElement | null, active: boolean): boolean {
  if (!root || event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return false
  const target = event.target
  if (target === document.body || target === document) return active
  if (!(target instanceof HTMLElement) || !root.contains(target)) return false
  if (target.isContentEditable || target.closest('button, a, [role="button"]')) return false
  return true
}
