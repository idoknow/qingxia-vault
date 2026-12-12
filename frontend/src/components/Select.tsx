import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { cx } from '@/lib/cx'
import styles from './Select.module.css'

export interface SelectOption {
  value: string
  label: string
  hint?: string
  disabled?: boolean
}

export function Select({
  value,
  onChange,
  options,
  placeholder = '请选择',
  disabled,
  size = 'md',
  className,
  style,
  ariaLabel,
  mobileTitle,
}: {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  placeholder?: string
  disabled?: boolean
  size?: 'sm' | 'md'
  className?: string
  style?: CSSProperties
  ariaLabel?: string
  mobileTitle?: string
}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const current = options.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    const onDocDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDocDown)
    return () => document.removeEventListener('pointerdown', onDocDown)
  }, [open])

  useEffect(() => {
    if (!open) return
    const idx = options.findIndex((o) => o.value === value)
    setActive(idx >= 0 ? idx : 0)
  }, [open, options, value])

  useEffect(() => {
    if (!open || active < 0) return
    const el = listRef.current?.children[active] as HTMLElement | undefined
    el?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const pick = (opt: SelectOption) => {
    if (opt.disabled) return
    onChange(opt.value)
    setOpen(false)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Escape') {
      setOpen(false)
      return
    }
    if (!open && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown')) {
      e.preventDefault()
      setOpen(true)
      return
    }
    if (!open) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(options.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const opt = options[active]
      if (opt) pick(opt)
    }
  }

  return (
    <div ref={rootRef} className={cx(styles.root, className)} style={style}>
      <button
        type="button"
        className={cx(styles.trigger, size === 'sm' && styles.sm, open && styles.triggerOpen)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={onKeyDown}
      >
        <span className={cx(styles.value, !current && styles.placeholder)}>{current?.label ?? placeholder}</span>
        <ChevronDown size={14} className={cx(styles.chevron, open && styles.chevronOpen)} />
      </button>

      {open && (
        <>
          <div className={styles.backdrop} onClick={() => setOpen(false)} aria-hidden="true" />
          <div className={styles.panel} role="listbox" aria-label={ariaLabel}>
            <div className={styles.sheetHead}>
              <span>{mobileTitle ?? ariaLabel ?? placeholder}</span>
              <button type="button" className={styles.sheetClose} onClick={() => setOpen(false)}>
                关闭
              </button>
            </div>
            <div className={styles.list} ref={listRef}>
              {options.map((opt, i) => (
                <button
                  key={opt.value || `__empty_${i}`}
                  type="button"
                  role="option"
                  aria-selected={opt.value === value}
                  disabled={opt.disabled}
                  className={cx(
                    styles.option,
                    opt.value === value && styles.optionSelected,
                    i === active && styles.optionActive,
                    opt.disabled && styles.optionDisabled,
                  )}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(opt)}
                >
                  <span className={styles.optionMain}>
                    <span className={styles.optionLabel}>{opt.label}</span>
                    {opt.hint && <span className={styles.optionHint}>{opt.hint}</span>}
                  </span>
                  {opt.value === value && <Check size={14} className={styles.check} />}
                </button>
              ))}
              {options.length === 0 && <div className={styles.emptyItem}>暂无可选项</div>}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
