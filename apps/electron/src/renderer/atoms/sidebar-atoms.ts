/**
 * 侧边栏状态 Atoms
 *
 * 管理侧边栏视图模式（会话列表 / 已归档 / 活动）。
 */

import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'

/** 侧边栏视图模式 */
export type SidebarViewMode = 'active' | 'archived' | 'activity'

/** 侧边栏列表模式；活动视图只替换 Agent 列表，不改变主内容。 */
export const sidebarViewModeAtom = atom<SidebarViewMode>('active')

/** 项目列表高度（px），用户可拖拽调整，持久化到 localStorage */
export const projectListHeightAtom = atomWithStorage<number>(
  'proma-workspace-list-height',
  120,
)

/** 左侧边栏宽度（px），用户可拖拽调整，持久化到 localStorage */
export const leftSidebarWidthAtom = atomWithStorage<number>(
  'proma-left-sidebar-width',
  240,
)
