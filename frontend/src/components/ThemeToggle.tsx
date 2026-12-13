import { Monitor, Moon, Sun } from 'lucide-react'
import { useTheme, type ThemeMode } from '@/stores/theme'
import { cx } from '@/lib/cx'
import styles from './ui.module.css'

const META: Record<ThemeMode, { label: string; icon: typeof Sun }> = {
  auto: { label: '跟随系统', icon: Monitor },
  light: { label: '亮色', icon: Sun },
  dark: { label: '暗色', icon: Moon },
}

/** 主题切换：跟随系统 → 亮色 → 暗色 循环切换。 */
export function ThemeToggle({ className, showLabel }: { className?: string; showLabel?: boolean }) {
  const mode = useTheme((s) => s.mode)
  const cycle = useTheme((s) => s.cycle)
  const { label, icon: Icon } = META[mode]
  return (
    <button
      type="button"
      className={cx(styles.themeToggle, className)}
      onClick={cycle}
      aria-label={`主题：${label}，点击切换`}
      title={`主题：${label}（点击切换）`}
    >
      <Icon size={14} />
      {showLabel && <span>{label}</span>}
    </button>
  )
}
