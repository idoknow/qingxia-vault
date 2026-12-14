import { useEffect } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { LoginPage } from '@/pages/Login'
import { AdminProfilePage, StudentProfilePage } from '@/features/profile/ProfilePage'
import { PrivacyPage, TermsPage } from '@/pages/legal/LegalPage'
import { AdminLayout } from '@/pages/admin/AdminLayout'
import { DashboardPage } from '@/pages/admin/Dashboard'
import { TasksPage } from '@/pages/admin/Tasks'
import { TaskDetailPage } from '@/pages/admin/TaskDetail'
import { FilesPage } from '@/pages/admin/Files'
import { TrashPage } from '@/pages/admin/Trash'
import { AccountsPage } from '@/pages/admin/Accounts'
import { AuditPage } from '@/pages/admin/Audit'
import { SettingsPage } from '@/pages/admin/Settings'
import { WorkbenchPage } from '@/pages/secretary/Workbench'
import { TaskWorkPage } from '@/pages/secretary/TaskWork'
import { useAuth, roleHome } from '@/stores/auth'
import { ToastHost } from '@/components/ToastHost'
import { ensureFingerprint } from '@/lib/fingerprint'

function RequireAuth() {
  const token = useAuth((s) => s.token)
  const user = useAuth((s) => s.user)
  const location = useLocation()
  if (!token || !user) {
    return <Navigate to={`/login?redirect=${encodeURIComponent(location.pathname)}`} replace />
  }
  if (user.must_change_password) {
    return <Navigate to="/login" replace />
  }
  return <Outlet />
}

function Home() {
  const user = useAuth((s) => s.user)
  return <Navigate to={roleHome(user?.role)} replace />
}

function Forbidden() {
  const user = useAuth((s) => s.user)
  return (
    <div style={{ padding: 80, textAlign: 'center' }}>
      <div style={{ fontSize: 20, fontWeight: 600, marginBottom: 8 }}>无权访问</div>
      <div style={{ fontSize: 13, color: 'var(--color-text-muted)', marginBottom: 18 }}>
        当前账号角色无法访问该模块，请返回自己的工作台。
      </div>
      <a href={roleHome(user?.role)} style={{ textDecoration: 'underline', fontSize: 13 }}>
        返回工作台
      </a>
    </div>
  )
}

function AdminGuard() {
  const user = useAuth((s) => s.user)
  if (!user || (user.role !== 'committee' && user.role !== 'super_admin')) return <Forbidden />
  return <Outlet />
}

function StudentGuard() {
  const user = useAuth((s) => s.user)
  if (!user || !['secretary', 'member', 'activist'].includes(user.role)) {
    return <Navigate to={roleHome(user?.role)} replace />
  }
  return <Outlet />
}

export default function App() {
  const navigate = useNavigate()
  const clear = useAuth((s) => s.clear)

  useEffect(() => {
    void ensureFingerprint()
  }, [])

  useEffect(() => {
    const onUnauthorized = () => {
      clear()
      navigate('/login?from=expired', { replace: true })
    }
    const onBanned = (e: Event) => {
      const reason = (e as CustomEvent<string>).detail || '账号已被封禁，请联系团委'
      try {
        sessionStorage.setItem('qx.banReason', reason)
      } catch {
        /* ignore */
      }
      clear()
      navigate('/login?from=banned', { replace: true })
    }
    window.addEventListener('qx:unauthorized', onUnauthorized)
    window.addEventListener('qx:account-banned', onBanned)
    return () => {
      window.removeEventListener('qx:unauthorized', onUnauthorized)
      window.removeEventListener('qx:account-banned', onBanned)
    }
  }, [clear, navigate])

  return (
    <>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route element={<RequireAuth />}>
          <Route path="/" element={<Home />} />
          <Route element={<AdminGuard />}>
            <Route path="/app" element={<AdminLayout />}>
              <Route index element={<Navigate to="dashboard" replace />} />
              <Route path="dashboard" element={<DashboardPage />} />
              <Route path="tasks" element={<TasksPage />} />
              <Route path="tasks/:id" element={<TaskDetailPage />} />
              <Route path="files" element={<FilesPage />} />
              <Route path="trash" element={<TrashPage />} />
              <Route path="accounts" element={<AccountsPage />} />
              <Route path="audit" element={<AuditPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="profile" element={<AdminProfilePage />} />
            </Route>
          </Route>
          <Route element={<StudentGuard />}>
            <Route path="/work" element={<WorkbenchPage />} />
            <Route path="/work/tasks/:id" element={<TaskWorkPage />} />
            <Route path="/work/profile" element={<StudentProfilePage />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <ToastHost />
    </>
  )
}
