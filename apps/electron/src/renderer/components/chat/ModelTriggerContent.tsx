import type { ReactElement, ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

interface ModelTriggerContentProps {
  roleLabel?: string
  icon: ReactNode
  name: string
}

/** 普通、Fusion 主模型与子模型使用相同的触发器排版。 */
export function ModelTriggerContent({ roleLabel, icon, name }: ModelTriggerContentProps): ReactElement {
  return (
    <>
      {roleLabel && (
        <span aria-hidden className="model-trigger-role shrink-0 text-[11px] font-medium text-muted-foreground/70">
          <span>{roleLabel}</span>
          <span className="hidden">{roleLabel[0]}</span>
        </span>
      )}
      {icon}
      <span className="model-trigger-name min-w-0 max-w-[200px] truncate">{name}</span>
      <ChevronDown aria-hidden className="model-trigger-chevron size-3 shrink-0" />
    </>
  )
}
