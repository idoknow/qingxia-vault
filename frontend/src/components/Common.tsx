import type { ReactNode } from 'react'
import { Inbox } from 'lucide-react'
import { cx } from '@/lib/cx'
import styles from './ui.module.css'

export function EmptyState({
  title = '暂无数据',
  hint,
  icon,
  action,
}: {
  title?: ReactNode
  hint?: ReactNode
  icon?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className={styles.empty}>
      {icon ?? <Inbox size={28} strokeWidth={1.4} />}
      <div className={styles.emptyTitle}>{title}</div>
      {hint && <div className={styles.emptyHint}>{hint}</div>}
      {action}
    </div>
  )
}

export function Spinner({ dark = true }: { dark?: boolean }) {
  return <span className={cx(styles.spinner, dark && styles.spinnerDark)} />
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className={styles.pageHeader}>
      <div>
        <div className={styles.pageTitle}>{title}</div>
        {subtitle && <div className={styles.pageSubtitle}>{subtitle}</div>}
      </div>
      {actions && <div className={styles.pageActions}>{actions}</div>}
    </div>
  )
}

export function Pagination({
  page,
  pageSize,
  total,
  onChange,
}: {
  page: number
  pageSize: number
  total: number
  onChange: (page: number) => void
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const windowStart = Math.max(1, Math.min(page - 2, pages - 4))
  const windowEnd = Math.min(pages, windowStart + 4)
  const numbers: number[] = []
  for (let i = windowStart; i <= windowEnd; i++) numbers.push(i)
  return (
    <div className={styles.pagination}>
      <span>
        共 {total} 条 · 第 {page} / {pages} 页
      </span>
      <div className={styles.pager}>
        <button className={styles.pagerBtn} disabled={page <= 1} onClick={() => onChange(page - 1)}>
          上一页
        </button>
        {numbers.map((n) => (
          <button
            key={n}
            className={cx(styles.pagerBtn, n === page && styles.pagerActive)}
            onClick={() => onChange(n)}
          >
            {n}
          </button>
        ))}
        <button className={styles.pagerBtn} disabled={page >= pages} onClick={() => onChange(page + 1)}>
          下一页
        </button>
      </div>
    </div>
  )
}

export function Pill({ tone = 'default', children }: { tone?: 'default' | 'dark' | 'danger' | 'warn'; children: ReactNode }) {
  return (
    <span
      className={cx(
        styles.pill,
        tone === 'dark' && styles.pillDark,
        tone === 'danger' && styles.pillDanger,
        tone === 'warn' && styles.pillWarn,
      )}
    >
      {children}
    </span>
  )
}
