import { useState, type CSSProperties, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { cx } from '@/lib/cx'
import { Select, type SelectOption } from './Select'
import styles from './ui.module.css'

interface BaseProps {
  label?: string
  hint?: ReactNode
  error?: string
  required?: boolean
}

export function TextField({
  label,
  hint,
  error,
  required,
  className,
  ...rest
}: BaseProps & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={styles.field}>
      {label && <span className={cx(styles.label, required && styles.required)}>{label}</span>}
      <input {...rest} className={cx(styles.input, error && styles.hasError, className)} />
      {error ? <span className={styles.error}>{error}</span> : hint ? <span className={styles.hint}>{hint}</span> : null}
    </label>
  )
}

export function PasswordField({
  label,
  hint,
  error,
  required,
  className,
  ...rest
}: BaseProps & InputHTMLAttributes<HTMLInputElement>) {
  const [visible, setVisible] = useState(false)
  return (
    <label className={styles.field}>
      {label && <span className={cx(styles.label, required && styles.required)}>{label}</span>}
      <span className={styles.inputWrap}>
        <input
          {...rest}
          type={visible ? 'text' : 'password'}
          className={cx(styles.input, error && styles.hasError, className)}
          style={{ paddingRight: 42 }}
          autoComplete={rest.autoComplete ?? 'current-password'}
        />
        <button
          type="button"
          className={styles.adornment}
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? '隐藏密码' : '显示密码'}
          tabIndex={-1}
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </span>
      {error ? <span className={styles.error}>{error}</span> : hint ? <span className={styles.hint}>{hint}</span> : null}
    </label>
  )
}

export function SelectField({
  label,
  hint,
  error,
  required,
  className,
  style,
  options,
  value,
  onChange,
  placeholder,
  size,
  disabled,
  ariaLabel,
}: BaseProps & {
  options: SelectOption[]
  value: string
  onChange: (value: string) => void
  placeholder?: string
  size?: 'sm' | 'md'
  disabled?: boolean
  className?: string
  style?: CSSProperties
  ariaLabel?: string
}) {
  return (
    <label className={styles.field}>
      {label && <span className={cx(styles.label, required && styles.required)}>{label}</span>}
      <Select
        value={value}
        onChange={onChange}
        options={options}
        placeholder={placeholder}
        size={size}
        disabled={disabled}
        className={className}
        style={style}
        ariaLabel={ariaLabel ?? (typeof label === 'string' ? label : undefined)}
      />
      {error ? <span className={styles.error}>{error}</span> : hint ? <span className={styles.hint}>{hint}</span> : null}
    </label>
  )
}

export function TextareaField({
  label,
  hint,
  error,
  required,
  className,
  ...rest
}: BaseProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <label className={styles.field}>
      {label && <span className={cx(styles.label, required && styles.required)}>{label}</span>}
      <textarea {...rest} className={cx(styles.input, styles.textarea, error && styles.hasError, className)} />
      {error ? <span className={styles.error}>{error}</span> : hint ? <span className={styles.hint}>{hint}</span> : null}
    </label>
  )
}

export function Checkbox({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: ReactNode
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}) {
  return (
    <label className={styles.checkbox}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
      <span>{label}</span>
    </label>
  )
}
