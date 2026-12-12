import { useEffect, useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import {
  BadgeCheck,
  ClipboardList,
  FolderTree,
  LayoutDashboard,
  LogOut,
  Menu,
  ScrollText,
  Settings,
  Trash2,
  Users,
} from 'lucide-react'
import { api } from '@/lib/api'
import { countdownText, ROLE_LABEL } from '@/lib/format'
import { useAuth } from '@/stores/auth'
import { toast } from '@/stores/ui'
import { cx } from '@/lib/cx'
import styles from './AdminLayout.module.css'

const NAV = [
  { to: '/app/dashboard', label: '数据总览', icon: LayoutDashboard },
  { to: '/app/tasks', label: '收集任务', icon: ClipboardList },
  { to: '/app/files', label: '文件管理', icon: FolderTree },
  { to: '/app/trash', label: '回收站', icon: Trash2 },
  { to: '/app/accounts', label: '账号管理', icon: Users, superOnly: false },
  { to: '/app/identities', label: '身份管理', icon: BadgeCheck },
  { to: '/app/audit', label: '审计日志', icon: ScrollText },
  { to: '/app/settings', label: '网站管理', icon: Settings },
]

export function AdminLayout() {
  const user = useAuth((s) => s.user)
  const site = useAuth((s) => s.site)
  const expiresAt = useAuth((s) => s.expiresAt)
  const clear = useAuth((s) => s.clear)
  const navigate = useNavigate()
  const [tip, setTip] = useState(countdownText(expiresAt))
  const [navOpen, setNavOpen] = useState(false)

  useEffect(() => {
    const timer = window.setInterval(() => setTip(countdownText(expiresAt)), 1000)
    return () => window.clearInterval(timer)
  }, [expiresAt])

  useEffect(() => {
    if (!expiresAt) return
    const diff = new Date(expiresAt).getTime() - Date.now()
    if (diff <= 0) {
      clear()
      navigate('/login?from=expired', { replace: true })
      return
    }
    if (diff > 0) {
      const timer = window.setTimeout(() => {
        clear()
        navigate('/login?from=expired', { replace: true })
      }, diff)
      return () => window.clearTimeout(timer)
    }
  }, [expiresAt, clear, navigate])

  useEffect(() => {
    if (!navOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNavOpen(false)
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [navOpen])

  // 视口变宽（旋转/切到桌面）时收起抽屉，避免遮罩残留在桌面端
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth > 1080) setNavOpen(false)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const logout = async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' })
    } catch {
      /* 会话可能已失效 */
    }
    clear()
    toast.success('已安全退出')
    navigate('/login', { replace: true })
  }

  const items = NAV.filter((item) => !item.superOnly || user?.role === 'super_admin')
  const navLinks = () =>
    items.map((item) => {
      const Icon = item.icon
      return (
        <NavLink
          key={item.to}
          to={item.to}
          className={({ isActive }) => cx(styles.navItem, isActive && styles.navItemActive)}
          onClick={() => setNavOpen(false)}
        >
          <span className={styles.navIcon}>
            <Icon size={16} strokeWidth={1.8} />
          </span>
          {item.label}
        </NavLink>
      )
    })

  return (
    <div className={styles.shell}>
      <aside className={cx(styles.sidebar, navOpen && styles.sidebarOpen)}>
        <div className={styles.brand}>
          <div className={styles.mark}>{site.logo_path ? <img src={`/api/media/logo?v=${site.logo_path}`} alt="校徽" /> : <span>青</span>}</div>
          <div style={{ minWidth: 0 }}>
            <div className={styles.brandName}>{site.school_name}</div>
            <div className={styles.brandSub}>QingXia Vault</div>
          </div>
        </div>
        <nav className={styles.nav}>
          <div className={styles.navSection}>管理端</div>
          {navLinks()}
        </nav>
        <div className={styles.sidebarFooter}>
          <div className={styles.session}>
            <span>会话剩余</span>
            <span className={styles.sessionTime}>{tip}</span>
          </div>
          <div className={styles.userCard}>
            <div className={styles.avatar}>{(user?.name || '青').slice(0, 1)}</div>
            <div className={styles.userMeta}>
              <div className={styles.userName}>{user?.name || user?.student_no}</div>
              <div className={styles.userRole}>{ROLE_LABEL[user?.role ?? ''] ?? '—'} · {user?.student_no}</div>
            </div>
            <button className={styles.logout} onClick={() => void logout()} aria-label="退出登录" title="退出登录">
              <LogOut size={14} />
            </button>
          </div>
        </div>
      </aside>

      <div className={styles.main}>
        <div className={styles.topbar}>
          <div className={styles.hstack}>
            <button
              className={styles.menuBtn}
              onClick={() => setNavOpen((v) => !v)}
              aria-label={navOpen ? '收起导航' : '展开导航'}
              aria-expanded={navOpen}
            >
              <Menu size={16} />
            </button>
            <span className={styles.topbarName}>{site.school_name}</span>
          </div>
          <div className={styles.hstack}>
            <span className={styles.topbarTip}>{tip}</span>
            <button className={styles.logout} onClick={() => void logout()} aria-label="退出登录">
              <LogOut size={14} />
            </button>
          </div>
        </div>
        {navOpen && (
          <div className={styles.navBackdrop} onClick={() => setNavOpen(false)} aria-hidden="true" />
        )}
        <main className={styles.content}>
          <Outlet />
        </main>
      </div>
    </div>
  )
}
