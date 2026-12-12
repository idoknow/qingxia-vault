import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { cx } from '@/lib/cx'
import styles from './DatePicker.module.css'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']
const ITEM_HEIGHT = 36
const CYCLES = 3

interface Parts {
  y: number
  mo: number
  d: number
  h: number
  mi: number
}

function parseValue(value: string): Parts | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(value)
  if (!m) return null
  return { y: Number(m[1]), mo: Number(m[2]) - 1, d: Number(m[3]), h: m[4] ? Number(m[4]) : 0, mi: m[5] ? Number(m[5]) : 0 }
}

function pad(n: number) {
  return String(n).padStart(2, '0')
}

function formatDate(p: Parts) {
  return `${p.y}-${pad(p.mo + 1)}-${pad(p.d)}`
}

function Wheel({
  label,
  max,
  value,
  onChange,
}: {
  label: string
  max: number
  value: number
  onChange: (value: number) => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const emitted = useRef(value)
  const targetScroll = (v: number) => (max + v) * ITEM_HEIGHT
  const mod = (n: number) => ((n % max) + max) % max

  useEffect(() => {
    const el = ref.current
    if (el) el.scrollTop = targetScroll(value)
    // 仅在挂载时定位到当前值的中间周期
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    // 只同步来自按钮、点击或外部快捷项的值；滚动自身产生的值不回拉滚动条
    if (value === emitted.current) return
    emitted.current = value
    const el = ref.current
    if (el) el.scrollTop = targetScroll(value)
  }, [value, max])

  const onScroll = () => {
    const el = ref.current
    if (!el) return
    const index = Math.round(el.scrollTop / ITEM_HEIGHT)
    const current = mod(index)
    if (current !== value) {
      emitted.current = current
      onChange(current)
    }
    // 到达边缘时跳回中间周期，实现无缝循环滚动
    if (index < max * 0.5) el.scrollTop += max * ITEM_HEIGHT
    else if (index > max * 2.5) el.scrollTop -= max * ITEM_HEIGHT
  }

  const step = (delta: number) => onChange(mod(value + delta))

  return (
    <div className={styles.wheelCol}>
      <div className={styles.wheelHead}>
        <span>{label}</span>
        <span className={styles.wheelBtns}>
          <button type="button" aria-label={`${label}减一`} onClick={() => step(-1)}>−</button>
          <button type="button" aria-label={`${label}加一`} onClick={() => step(1)}>+</button>
        </span>
      </div>
      <div className={styles.wheel} ref={ref} onScroll={onScroll} role="listbox" aria-label={label}>
        <div className={styles.wheelSpacer} aria-hidden="true" />
        {Array.from({ length: max * CYCLES }, (_, i) => {
          const v = i % max
          return (
            <button
              key={i}
              type="button"
              role="option"
              aria-selected={v === value}
              className={cx(styles.wheelItem, v === value && styles.wheelItemActive)}
              onClick={() => {
                onChange(v)
                if (ref.current) ref.current.scrollTop = targetScroll(v)
              }}
            >
              {pad(v)}
            </button>
          )
        })}
        <div className={styles.wheelSpacer} aria-hidden="true" />
      </div>
    </div>
  )
}

export function DatePicker({
  value,
  onChange,
  withTime,
  placeholder = '选择日期',
  size = 'md',
  className,
  style,
  ariaLabel,
  allowClear = true,
  showNow = false,
}: {
  value: string
  onChange: (value: string) => void
  withTime?: boolean
  placeholder?: string
  size?: 'sm' | 'md'
  className?: string
  style?: CSSProperties
  ariaLabel?: string
  allowClear?: boolean
  /** 显示“当前时间”快捷项，用于开始时间等需要快速取此刻的场景。 */
  showNow?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<'date' | 'time'>('date')
  const [view, setView] = useState(() => {
    const p = parseValue(value)
    const now = new Date()
    return { y: p?.y ?? now.getFullYear(), mo: p?.mo ?? now.getMonth() }
  })
  const [draft, setDraft] = useState<Parts | null>(() => parseValue(value))

  useEffect(() => {
    if (!open) return
    const p = parseValue(value)
    setDraft(p)
    if (p) setView({ y: p.y, mo: p.mo })
    setStep('date')
  }, [open, value])

  useEffect(() => {
    if (!open) return
    // 捕获阶段拦截，确保关闭日期面板时不会连带关闭外层弹窗
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [open])

  const cells = useMemo(() => {
    const first = new Date(view.y, view.mo, 1)
    const lead = (first.getDay() + 6) % 7
    const days = new Date(view.y, view.mo + 1, 0).getDate()
    const out: (number | null)[] = []
    for (let i = 0; i < lead; i++) out.push(null)
    for (let d = 1; d <= days; d++) out.push(d)
    while (out.length % 7 !== 0) out.push(null)
    return out
  }, [view])

  const today = new Date()
  const isToday = (d: number) => view.y === today.getFullYear() && view.mo === today.getMonth() && d === today.getDate()

  const commit = (p: Parts) => {
    onChange(withTime ? `${formatDate(p)}T${pad(p.h)}:${pad(p.mi)}` : formatDate(p))
    setOpen(false)
  }

  const pickDay = (d: number) => {
    const next: Parts = { y: view.y, mo: view.mo, d, h: draft?.h ?? 0, mi: draft?.mi ?? 0 }
    setDraft(next)
    if (!withTime) commit(next)
    else setStep('time')
  }

  const display = (() => {
    const p = parseValue(value)
    if (!p) return ''
    return withTime ? `${formatDate(p)} ${pad(p.h)}:${pad(p.mi)}` : formatDate(p)
  })()

  const panelLabel = ariaLabel ?? '日期选择'

  return (
    <div className={cx(styles.root, className)} style={style}>
      <button
        type="button"
        className={cx(styles.trigger, size === 'sm' && styles.sm, open && styles.triggerOpen)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={cx(styles.value, !display && styles.placeholder)}>{display || placeholder}</span>
        <CalendarDays size={15} className={styles.icon} />
      </button>

      {open &&
        createPortal(
          <>
            <div className={styles.backdrop} onClick={() => setOpen(false)} aria-hidden="true" />
            <div className={styles.panel} role="dialog" aria-label={panelLabel}>
              <div className={styles.head}>
                {step === 'date' ? (
                  <>
                    <button
                      type="button"
                      className={styles.navBtn}
                      aria-label="上个月"
                      onClick={() => setView((v) => (v.mo === 0 ? { y: v.y - 1, mo: 11 } : { y: v.y, mo: v.mo - 1 }))}
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <span className={styles.headTitle}>
                      {view.y} 年 {view.mo + 1} 月
                    </span>
                    <button
                      type="button"
                      className={styles.navBtn}
                      aria-label="下个月"
                      onClick={() => setView((v) => (v.mo === 11 ? { y: v.y + 1, mo: 0 } : { y: v.y, mo: v.mo + 1 }))}
                    >
                      <ChevronRight size={16} />
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className={styles.navBtn} aria-label="返回日期" onClick={() => setStep('date')}>
                      <ChevronLeft size={16} />
                    </button>
                    <span className={styles.headTitle}>{draft ? formatDate(draft) : '选择日期'} · 时间</span>
                  </>
                )}
                <button type="button" className={styles.navBtn} aria-label="关闭日期选择" onClick={() => setOpen(false)}>
                  <X size={15} />
                </button>
              </div>

              {step === 'date' ? (
                <>
                  <div className={styles.weekRow}>
                    {WEEKDAYS.map((w) => (
                      <span key={w} className={styles.weekCell}>
                        {w}
                      </span>
                    ))}
                  </div>
                  <div className={styles.grid}>
                    {cells.map((d, i) =>
                      d === null ? (
                        <span key={`blank-${i}`} />
                      ) : (
                        <button
                          key={d}
                          type="button"
                          className={cx(
                            styles.day,
                            isToday(d) && styles.dayToday,
                            draft && draft.y === view.y && draft.mo === view.mo && draft.d === d && styles.daySelected,
                          )}
                          onClick={() => pickDay(d)}
                        >
                          {d}
                        </button>
                      ),
                    )}
                  </div>
                </>
              ) : (
                <div className={styles.wheels}>
                  <Wheel label="小时" max={24} value={draft?.h ?? 0} onChange={(h) => setDraft((p) => ({ y: p?.y ?? view.y, mo: p?.mo ?? view.mo, d: p?.d ?? 1, h, mi: p?.mi ?? 0 }))} />
                  <Wheel label="分钟" max={60} value={draft?.mi ?? 0} onChange={(mi) => setDraft((p) => ({ y: p?.y ?? view.y, mo: p?.mo ?? view.mo, d: p?.d ?? 1, h: p?.h ?? 0, mi }))} />
                </div>
              )}

              <div className={styles.foot}>
                {step === 'date' ? (
                  <>
                    {allowClear ? (
                      <button
                        type="button"
                        className={styles.footGhost}
                        onClick={() => {
                          onChange('')
                          setDraft(null)
                          setOpen(false)
                        }}
                      >
                        <X size={13} /> 清除
                      </button>
                    ) : (
                      <span />
                    )}
                    <div className={styles.footRight}>
                      <button
                        type="button"
                        className={styles.footGhost}
                        onClick={() => {
                          const p: Parts = {
                            y: today.getFullYear(),
                            mo: today.getMonth(),
                            d: today.getDate(),
                            h: withTime ? today.getHours() : 0,
                            mi: withTime ? today.getMinutes() : 0,
                          }
                          setView({ y: p.y, mo: p.mo })
                          setDraft(p)
                          if (!withTime) commit(p)
                          else setStep('time')
                        }}
                      >
                        今天
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <button type="button" className={styles.footGhost} onClick={() => setStep('date')}>
                      <ChevronLeft size={13} /> 改日期
                    </button>
                    <div className={styles.footRight}>
                      {showNow && (
                        <button
                          type="button"
                          className={styles.footGhost}
                          onClick={() => {
                            const now = new Date()
                            commit({
                              y: now.getFullYear(),
                              mo: now.getMonth(),
                              d: now.getDate(),
                              h: now.getHours(),
                              mi: now.getMinutes(),
                            })
                          }}
                        >
                          当前时间
                        </button>
                      )}
                      <button type="button" className={styles.footPrimary} onClick={() => draft && commit(draft)}>
                        确定
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </>,
          document.body,
        )}
    </div>
  )
}
