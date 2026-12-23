import * as React from 'react'
import { cn } from '@/lib/utils'

import { LABEL_CLASS, DESCRIPTION_CLASS } from './SettingsUIConstants'

interface PillOption<T extends string> {
  value: T
  label: string
}

interface SegmentedPillsProps<T extends string> {
  value: T
  options: readonly PillOption<T>[]
  onChange: (value: T) => void
  ariaLabel: string
  size?: 'md' | 'sm'
  disabled?: boolean
  className?: string
}

/**
 * 等宽分段选择：滑块在选项间平移（200ms）。方向键切换并选中，Home/End 跳到两端；只有选中项在 Tab 顺序里。
 */
export function SegmentedPills<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  disabled,
  size = 'md',
  className,
}: SegmentedPillsProps<T>): React.ReactElement {
  const buttons = React.useRef<Array<HTMLButtonElement | null>>([])
  const index = Math.max(0, options.findIndex((option) => option.value === value))

  const select = (next: number): void => {
    const option = options[(next + options.length) % options.length]
    if (!option) return
    onChange(option.value)
    buttons.current[(next + options.length) % options.length]?.focus()
  }

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') select(index + 1)
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') select(index - 1)
    else if (event.key === 'Home') select(0)
    else if (event.key === 'End') select(options.length - 1)
    else return
    event.preventDefault()
  }

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn('relative grid rounded-md bg-muted p-1', className)}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute bottom-1 left-1 top-1 rounded bg-card shadow-sm',
          'transition-transform duration-200 motion-reduce:transition-none',
          'ease-out',
        )}
        style={{ width: `calc((100% - 0.5rem) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
      />
      {options.map((option, i) => (
        <button
          key={option.value}
          ref={(node) => { buttons.current[i] = node }}
          type="button"
          disabled={disabled}
          role="radio"
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          onClick={() => onChange(option.value)}
          className={cn(
            'relative z-10 whitespace-nowrap rounded disabled:opacity-50 motion-reduce:transition-none font-medium transition-colors duration-150',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
            size === 'md' ? 'px-3 py-1.5 text-sm' : 'px-2.5 py-1 text-xs',
            option.value === value ? 'text-foreground font-semibold' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

interface SettingsSegmentedControlProps {
  label: string
  description?: React.ReactNode
  value: string
  onValueChange: (value: string) => void
  options: PillOption<string>[]
  disabled?: boolean
}

export function SettingsSegmentedControl({
  label, description, value, onValueChange, options, disabled,
}: SettingsSegmentedControlProps): React.ReactElement {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div>
        <div className={LABEL_CLASS}>{label}</div>
        {description && <div className={cn(DESCRIPTION_CLASS, 'mt-0.5')}>{description}</div>}
      </div>
      <SegmentedPills ariaLabel={label} value={value} onChange={onValueChange} options={options} disabled={disabled} />
    </div>
  )
}
