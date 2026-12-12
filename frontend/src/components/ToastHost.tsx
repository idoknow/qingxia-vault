import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'
import { useToastStore } from '@/stores/ui'
import { cx } from '@/lib/cx'
import styles from './ui.module.css'

export function ToastHost() {
  const items = useToastStore((s) => s.items)
  const dismiss = useToastStore((s) => s.dismiss)
  return (
    <div className={styles.toastHost}>
      {items.map((t) => (
        <div key={t.id} className={cx(styles.toast, t.kind === 'error' && styles.toastError)}>
          {t.kind === 'success' ? <CheckCircle2 size={17} /> : t.kind === 'error' ? <AlertTriangle size={17} /> : <Info size={17} />}
          <span>{t.message}</span>
          <button className={styles.toastClose} onClick={() => dismiss(t.id)} aria-label="关闭提示">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
