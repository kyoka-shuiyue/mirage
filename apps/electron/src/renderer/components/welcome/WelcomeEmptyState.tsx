import * as React from 'react'
import { useAtomValue } from 'jotai'
import { userProfileAtom } from '@/atoms/user-profile'
import { getRandomTip, getPlatform } from '@/lib/tips'
import { MoonRipple } from './MoonRipple'

/** 根据小时返回时段问候 */
function getGreeting(hour: number): string {
  if (hour < 6) return '夜深了'
  if (hour < 12) return '早上好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

export function WelcomeEmptyState(): React.ReactElement {
  const profile = useAtomValue(userProfileAtom)
  const [tip] = React.useState(() => getRandomTip(getPlatform()))

  return (
    <div className="welcome-empty-state flex flex-col items-center">
      <span className="inline-flex" title={tip.text}><MoonRipple /></span>
      <h1 className="text-[26px] font-semibold tracking-tight text-foreground">
        {profile.userName || '用户'}，{getGreeting(new Date().getHours())}
      </h1>
    </div>
  )
}
