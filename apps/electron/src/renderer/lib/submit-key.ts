type EnterEvent = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'isComposing' | 'keyCode'>

/** 普通输入框与快速任务共用。候选词确认、换行及设置尚未就绪时均不提交。 */
export function isSubmitKey(event: EnterEvent, sendWithCmdEnter: boolean | undefined): boolean {
  if (sendWithCmdEnter === undefined || event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return false
  if (event.shiftKey || event.altKey) return false
  return (event.metaKey || event.ctrlKey) === sendWithCmdEnter
}
