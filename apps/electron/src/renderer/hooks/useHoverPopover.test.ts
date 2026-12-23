import { describe, expect, test } from 'bun:test'
import { createElement, type MouseEvent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { useHoverPopover, type HoverPopoverController } from './useHoverPopover'

/** 记录受控弹层的真实事件回调，按 Radix 约定执行没有被拦截的默认切换。 */
function mountTrigger() {
  const changes: boolean[] = []
  let popover!: HoverPopoverController
  function Trigger() {
    popover = useHoverPopover({ open: false, onOpenChange: value => changes.push(value) })
    return null
  }
  renderToStaticMarkup(createElement(Trigger))
  const click = (detail = 1) => {
    let prevented = false
    popover.onTriggerClick({
      detail,
      preventDefault: () => { prevented = true },
    } as MouseEvent<HTMLButtonElement>)
    if (!prevented) popover.onOpenChange(!changes.at(-1))
  }
  return { click, changes, popover }
}

describe('侧栏工具弹层', () => {
  test('悬停后首次点击固定预览，移开鼠标仍能操作，再点才收起', () => {
    const { popover, click, changes } = mountTrigger()
    popover.hoverProps.onMouseEnter()
    click()
    popover.hoverProps.onMouseLeave()
    popover.hoverProps.onMouseEnter()
    expect(changes).toEqual([true])
    click()
    expect(changes).toEqual([true, false])
  })

  test('直接点击或键盘打开后不会因移开鼠标而消失，选中工具后仍能悬停预览', () => {
    for (const detail of [0, 1]) {
      const { popover, click, changes } = mountTrigger()
      click(detail)
      popover.hoverProps.onMouseLeave()
      popover.close()
      popover.hoverProps.onMouseEnter()
      click()
      expect(changes).toEqual([true, false, true])
    }
  })
})
