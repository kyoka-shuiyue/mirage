/**
 * SettingsToggle - 设置开关控件
 *
 * 封装 ShadcnUI Switch，集成标签和描述。
 * 用于布尔值设置项。
 */

import * as React from 'react'
import { Switch } from '@/components/ui/switch'
import { LABEL_CLASS, DESCRIPTION_CLASS, ROW_CLASS } from './SettingsUIConstants'
import { cn } from '@/lib/utils'

interface SettingsToggleProps {
  /** 标签文本 */
  label: string
  /** 描述文本（可选） */
  description?: string
  /** 是否选中 */
  checked: boolean
  /** 变更回调 */
  onCheckedChange: (checked: boolean) => void
  /** 是否禁用 */
  disabled?: boolean
}

export function SettingsToggle({
  label,
  description,
  checked,
  onCheckedChange,
  disabled,
}: SettingsToggleProps): React.ReactElement {
  return (
    <label className={cn(ROW_CLASS, disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-foreground/[.035]')}>
      <span className="flex-1 min-w-0 mr-4">
        <span className={cn(LABEL_CLASS, 'block', disabled && 'text-muted-foreground')}>{label}</span>
        {description && (
          <span className={cn(DESCRIPTION_CLASS, 'mt-0.5 block')}>{description}</span>
        )}
      </span>
      <Switch
        aria-label={label}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
      />
    </label>
  )
}
