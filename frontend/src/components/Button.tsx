import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cx } from '@/lib/cx'
import styles from './ui.module.css'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'solidDanger'
type Size = 'sm' | 'md' | 'lg'

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  loading?: boolean
  block?: boolean
  icon?: ReactNode
  iconOnly?: boolean
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading,
  block,
  icon,
  iconOnly,
  className,
  children,
  disabled,
  ...rest
}: Props) {
  const variantClass =
    variant === 'primary'
      ? styles.primary
      : variant === 'ghost'
        ? styles.ghost
        : variant === 'danger'
          ? styles.danger
          : variant === 'solidDanger'
            ? styles.solidDanger
            : styles.secondary
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        styles.btn,
        variantClass,
        size === 'sm' && styles.sm,
        size === 'lg' && styles.lg,
        block && styles.block,
        iconOnly && styles.iconOnly,
        className,
      )}
    >
      {loading ? <span className={cx(styles.spinner, variant !== 'primary' && variant !== 'solidDanger' && styles.spinnerDark)} /> : icon}
      {children}
    </button>
  )
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  size?: Size
  icon: ReactNode
}
export function IconButton({ label, size = 'md', icon, className, ...rest }: IconButtonProps) {
  return (
    <button
      {...rest}
      aria-label={label}
      title={label}
      className={cx(styles.btn, styles.ghost, styles.iconOnly, size === 'sm' && styles.sm, className)}
    >
      {icon}
    </button>
  )
}
