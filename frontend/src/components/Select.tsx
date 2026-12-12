import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import { cx } from '@/lib/cx'
import styles from './Select.module.css'

export interface SelectOption {
  value: string
  label: string
  hint?: string
  disabled?: boolean
}

/** 窄屏以下走底部弹层样式（见 Select.module.css 的媒体查询）。 */
const SHEET_BREAKPOINT = 640

interface PanelBox {
  left: number
  width: number
  top?: number
  bottom?: number
  maxHeight: number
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
  // 面板渲染到 body 并用 fixed 定位，避免被弹窗 / 滚动容器的 overflow 裁切。
  const [box, setBox] = useState<PanelBox | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const current = options.find((o) => o.value === value)

  // 依据触发器位置计算面板坐标：下方放不下就向上翻，始终限制在视口内。
  const measure = () => {
    const el = rootRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (window.innerWidth <= SHEET_BREAKPOINT) {
      setBox(null)
      return
    }
    const viewportH = window.innerHeight
    // 面板内容高度上限 280（.list 的 max-height）+ 8 内边距
    const wanted = Math.min(options.length * 36 + 8, 288)
    const spaceBelow = viewportH - rect.bottom - 12
    const spaceAbove = rect.top - 12
    const placeUp = spaceBelow < wanted && spaceAbove > spaceBelow
    const maxHeight = Math.max(120, Math.min(288, placeUp ? spaceAbove : spaceBelow))
    const width = Math.min(Math.max(rect.width, 180), Math.min(320, window.innerWidth - 16))
    let left = rect.left
    if (left + width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - width - 8)
    setBox(
      placeUp
        ? { left, width, bottom: viewportH - rect.top + 6, maxHeight }
        : { left, width, top: rect.bottom + 6, maxHeight },
    )
  }

  useLayoutEffect(() => {
    if (!open) {
      setBox(null)
      return
    }
    measure()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, options.length])

  useEffect(() => {
    if (!open) return
    const onDocDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (rootRef.current?.contains(target)) return
      // 面板已 portal 到 body，需要单独判断是否点在面板内。
      if ((target as HTMLElement)?.closest?.('[data-select-panel]')) return
      setOpen(false)
    }
    const onReposition = () => measure()
    document.addEventListener('pointerdown', onDocDown)
    window.addEventListener('resize', onReposition)
    window.addEventListener('scroll', onReposition, true)
    return () => {
      document.removeEventListener('pointerdown', onDocDown)
      window.removeEventListener('resize', onReposition)
      window.removeEventListener('scroll', onReposition, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, options.length])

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

  const panelStyle: CSSProperties | undefined = box
    ? {
        position: 'fixed',
        left: box.left,
        width: box.width,
        top: box.top,
        bottom: box.bottom,
        minWidth: 0,
        maxWidth: 'none',
      }
    : undefined

  const panel = open
    ? createPortal(
        <>
          <div className={styles.backdrop} onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            data-select-panel=""
            className={styles.panel}
            style={panelStyle}
            role="listbox"
            aria-label={ariaLabel}
          >
            <div className={styles.sheetHead}>
              <span>{mobileTitle ?? ariaLabel ?? placeholder}</span>
              <button type="button" className={styles.sheetClose} onClick={() => setOpen(false)}>
                关闭
              </button>
            </div>
            <div className={styles.list} ref={listRef} style={box ? { maxHeight: box.maxHeight } : undefined}>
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
        </>,
        document.body,
      )
    : null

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
      {panel}
    </div>
  )
}
