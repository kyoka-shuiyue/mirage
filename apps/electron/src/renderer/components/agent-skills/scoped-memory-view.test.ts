import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const view = readFileSync(join(import.meta.dir, 'ScopedMemoryTab.tsx'), 'utf8')

test('记忆变更通知仍打开局部 Diff，不直接跳进完整文件列表', () => {
  expect(view).toContain('memoryFileNavigationAtom')
  expect(view).toContain("navigation.mode === 'change'")
  expect(view).toContain('setActiveChangeId')
  expect(view).toContain('<WorkspaceMemoryChangeShelf')
  expect(view).toContain("select('legacy', file)")
  expect(view).toContain('onCloseChangeView?.()')
})

test('历史证据入口保留为显式草稿，旧工作区记忆仍只读', () => {
  expect(view).toContain('buildWorkspaceSessionEvidencePrompt(historyRange)')
  expect(view).toContain("toast.success('已创建会话补证据草稿；请检查后自行发送')")
  expect(view).toContain("selected.scope === 'legacy'")
  expect(view).toContain('旧工作区（只读）')
  expect(view).toContain("group.scope === 'global' || group.scope === 'legacy'")
})
