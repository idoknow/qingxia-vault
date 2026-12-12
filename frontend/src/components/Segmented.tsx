import type { ReactNode } from 'react'
import { cx } from '@/lib/cx'
import styles from './ui.module.css'

export interface SegmentOption<T extends string> {
  value: T
  label: ReactNode
  count?: number
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: SegmentOption<T>[]
  onChange: (value: T) => void
}) {
  return (
    <div className={styles.segmented} role="tablist">
      {options.map((opt) => (
        <button
          key={opt.value}
          role="tab"
          aria-selected={value === opt.value}
          className={cx(styles.segment, value === opt.value && styles.segmentActive)}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
          {typeof opt.count === 'number' && <span className={styles.segmentCount}>{opt.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Tabs<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { value: T; label: ReactNode }[]
  onChange: (value: T) => void
}) {
  return (
    <div className={styles.tabs}>
      {options.map((opt) => (
        <button
          key={opt.value}
          className={cx(styles.tab, value === opt.value && styles.tabActive)}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}
