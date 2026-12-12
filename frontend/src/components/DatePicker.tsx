import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { cx } from '@/lib/cx'
import { Select } from './Select'
import styles from './DatePicker.module.css'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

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
}) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState(() => {
    const p = parseValue(value)
    const now = new Date()
    return { y: p?.y ?? now.getFullYear(), mo: p?.mo ?? now.getMonth() }
  })
  const [draft, setDraft] = useState<Parts | null>(() => parseValue(value))
  const rootRef = useRef<HTMLDivElement | null>(null)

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
    const p = parseValue(value)
    setDraft(p)
    if (p) setView({ y: p.y, mo: p.mo })
  }, [open, value])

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
  }

  const pickDay = (d: number) => {
    const next: Parts = { y: view.y, mo: view.mo, d, h: draft?.h ?? 0, mi: draft?.mi ?? 0 }
    setDraft(next)
    if (!withTime) {
      commit(next)
      setOpen(false)
    }
  }

  const display = (() => {
    const p = parseValue(value)
    if (!p) return ''
    return withTime ? `${formatDate(p)} ${pad(p.h)}:${pad(p.mi)}` : formatDate(p)
  })()

  const hours = useMemo(() => Array.from({ length: 24 }, (_, i) => ({ value: pad(i), label: pad(i) })), [])
  const minutes = useMemo(() => Array.from({ length: 12 }, (_, i) => ({ value: pad(i * 5), label: pad(i * 5) })), [])

  return (
    <div ref={rootRef} className={cx(styles.root, className)} style={style}>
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

      {open && (
        <>
          <div className={styles.backdrop} onClick={() => setOpen(false)} aria-hidden="true" />
          <div className={styles.panel} role="dialog" aria-label={ariaLabel ?? '日期选择'}>
            <div className={styles.head}>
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
            </div>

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

            {withTime && (
              <div className={styles.timeRow}>
                <span className={styles.timeLabel}>时间</span>
                <Select
                  size="sm"
                  value={pad(draft?.h ?? 0)}
                  options={hours}
                  ariaLabel="小时"
                  onChange={(v) => setDraft((p) => ({ y: p?.y ?? view.y, mo: p?.mo ?? view.mo, d: p?.d ?? 1, h: Number(v), mi: p?.mi ?? 0 }))}
                />
                <span className={styles.timeColon}>:</span>
                <Select
                  size="sm"
                  value={pad(draft?.mi ?? 0)}
                  options={minutes}
                  ariaLabel="分钟"
                  onChange={(v) => setDraft((p) => ({ y: p?.y ?? view.y, mo: p?.mo ?? view.mo, d: p?.d ?? 1, h: p?.h ?? 0, mi: Number(v) }))}
                />
              </div>
            )}

            <div className={styles.foot}>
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
                    const now = new Date()
                    const p: Parts = {
                      y: now.getFullYear(),
                      mo: now.getMonth(),
                      d: now.getDate(),
                      h: withTime ? now.getHours() : 0,
                      mi: withTime ? Math.floor(now.getMinutes() / 5) * 5 : 0,
                    }
                    setView({ y: p.y, mo: p.mo })
                    setDraft(p)
                    if (!withTime) {
                      commit(p)
                      setOpen(false)
                    }
                  }}
                >
                  今天
                </button>
                {withTime && (
                  <button
                    type="button"
                    className={styles.footPrimary}
                    onClick={() => {
                      if (!draft) return
                      commit(draft)
                      setOpen(false)
                    }}
                  >
                    确定
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
