import * as React from 'react'
import { atom, useStore } from 'jotai'
import { toast } from 'sonner'
import type { AppUpdateState } from '@proma/shared'
import { settingsOpenAtom, settingsTabAtom } from './settings-tab'

export const appUpdateAtom = atom<AppUpdateState | null | undefined>(undefined)

/** 下载可以跨越设置页的打开与关闭，只在主界面订阅一次。 */
export function useAppUpdates(): void {
  const store = useStore()
  React.useEffect(() => {
    let pending = true
    const unsubscribe = window.electronAPI.onAppUpdateChanged(state => {
      pending = false
      store.set(appUpdateAtom, state)
      if (state.phase !== 'ready' || state.blocked || store.get(settingsOpenAtom)) return
      toast.success(`Mirage ${state.version} 已下载`, {
        description: '可在「关于/更新」中选择重启安装。',
        action: { label: '查看', onClick: () => {
          if (store.get(settingsOpenAtom)) return
          store.set(settingsTabAtom, 'about')
          store.set(settingsOpenAtom, true)
        } },
      })
    })
    void window.electronAPI.requestAppUpdate('status').then(
      state => { if (pending) store.set(appUpdateAtom, state) },
      () => { if (pending) store.set(appUpdateAtom, null) },
    )
    return () => { pending = false; unsubscribe() }
  }, [store])
}
