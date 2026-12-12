import { useEffect, useState } from 'react'
import { AlertTriangle, ArrowLeft, ShieldCheck } from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '@/lib/api'
import { ensureFingerprint } from '@/lib/fingerprint'
import { useAuth, roleHome } from '@/stores/auth'
import { toast } from '@/stores/ui'
import { Button } from '@/components/Button'
import { PasswordField, TextField } from '@/components/Field'
import { SliderCaptcha } from '@/components/SliderCaptcha'
import { PasswordChecklist, passwordChecks } from '@/components/PasswordChecklist'
import type { Site, User } from '@/lib/types'
import styles from './Login.module.css'

interface LoginResponse {
  token: string
  expires_at: string
  user: User
  must_change_password: boolean
  site: Site
}

export function LoginPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const setAuth = useAuth((s) => s.setAuth)
  const setSite = useAuth((s) => s.setSite)
  const site = useAuth((s) => s.site)
  const user = useAuth((s) => s.user)

  const [studentNo, setStudentNo] = useState('')
  const [password, setPassword] = useState('')
  const [ticket, setTicket] = useState('')
  const [captchaKey, setCaptchaKey] = useState(0)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [stage, setStage] = useState<'login' | 'change'>(user?.must_change_password ? 'change' : 'login')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [changing, setChanging] = useState(false)
  const [banNotice, setBanNotice] = useState(() => {
    try {
      return sessionStorage.getItem('qx.banReason') ?? ''
    } catch {
      return ''
    }
  })

  useEffect(() => {
    void ensureFingerprint()
    void api<Site>('/api/settings/public')
      .then((data) => {
        setSite({ school_name: data.school_name, logo_path: data.logo_path, favicon_path: data.favicon_path })
        document.title = `${data.school_name} · 青匣文件收集`
      })
      .catch(() => undefined)
  }, [setSite])

  useEffect(() => {
    if (user && params.get('from') === 'expired') {
      useAuth.getState().clear()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submitLogin = async () => {
    setError('')
    if (!studentNo.trim() || !password) {
      setError('请输入学号与密码')
      return
    }
    if (!ticket) {
      setError('请先完成滑块安全验证')
      return
    }
    setSubmitting(true)
    try {
      const data = await api<LoginResponse>('/api/auth/login', {
        method: 'POST',
        body: { student_no: studentNo.trim(), password, captcha_ticket: ticket },
      })
      setAuth({ token: data.token, user: data.user, expires_at: data.expires_at, site: data.site })
      setBanNotice('')
      try {
        sessionStorage.removeItem('qx.banReason')
      } catch {
        /* ignore */
      }
      if (data.must_change_password) {
        setStage('change')
        toast.info('首次登录或密码已被重置，请先设置新密码')
      } else {
        navigate(params.get('redirect') ?? roleHome(data.user.role), { replace: true })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
      setTicket('')
      setCaptchaKey((k) => k + 1)
    } finally {
      setSubmitting(false)
    }
  }

  const submitChange = async () => {
    setError('')
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致')
      return
    }
    if (passwordChecks(newPassword, user?.student_no).some((c) => !c.pass)) {
      setError('新密码不符合安全策略，请按清单调整')
      return
    }
    setChanging(true)
    try {
      await api('/api/auth/change-password', {
        method: 'POST',
        body: { old_password: password, new_password: newPassword },
      })
      const me = await api<{ user: User; site: Site }>('/api/auth/me')
      useAuth.getState().updateUser(me.user)
      toast.success('密码已更新，正在进入系统')
      navigate(roleHome(me.user.role), { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : '密码修改失败')
    } finally {
      setChanging(false)
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <div className={styles.brand}>
          <div className={styles.mark}>
            {site.logo_path ? <img src={`/api/media/logo?v=${site.logo_path}`} alt="校徽" /> : <span>青</span>}
          </div>
          <div className={styles.brandText}>
            <div className={styles.school}>{site.school_name || '学校团委'}</div>
            <div className={styles.product}>QingXia Vault</div>
          </div>
        </div>

        {stage === 'login' ? (
          <>
            <h1 className={styles.headline}>登录青匣</h1>
            <p className={styles.sub}>团委统筹发布，团支书班级汇总。所有材料静态加密存储，操作全程审计。</p>
            {banNotice && (
              <div className={styles.banNotice} role="alert">
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{banNotice}</span>
              </div>
            )}
            <div className={styles.form}>
              <TextField
                label="学号 / 账号"
                value={studentNo}
                onChange={(e) => setStudentNo(e.target.value)}
                placeholder="请输入学号"
                autoComplete="username"
                autoFocus
                onKeyDown={(e) => e.key === 'Enter' && void submitLogin()}
              />
              <PasswordField
                label="密码"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入密码"
                onKeyDown={(e) => e.key === 'Enter' && void submitLogin()}
              />
              <div className={styles.captchaBlock}>
                <SliderCaptcha key={captchaKey} onTicket={setTicket} resetKey={captchaKey} />
              </div>
              {error && <div className={styles.error}>{error}</div>}
              <Button variant="primary" size="lg" block loading={submitting} onClick={() => void submitLogin()}>
                登录
              </Button>
            </div>
            <div className={styles.footer}>
              <span>会话有效期 24 小时，到期自动下线</span>
              <span>连续失败 5 次将锁定 30 分钟</span>
            </div>
          </>
        ) : (
          <>
            <button className={styles.back} onClick={() => setStage('login')}>
              <ArrowLeft size={13} /> 返回登录
            </button>
            <h1 className={styles.headline}>设置新密码</h1>
            <p className={styles.sub}>为保障材料安全，首次登录必须修改初始密码后才能进入系统。</p>
            <div className={styles.form}>
              <PasswordField
                label="当前密码"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                hint="若刚刷新页面，请重新输入当前密码以完成改密"
              />
              <PasswordField label="新密码" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoFocus />
              <PasswordChecklist password={newPassword} studentNo={user?.student_no} />
              <PasswordField
                label="确认新密码"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void submitChange()}
              />
              {error && <div className={styles.error}>{error}</div>}
              <Button variant="primary" size="lg" block loading={changing} onClick={() => void submitChange()}>
                保存并进入系统
              </Button>
            </div>
            <div className={styles.notice} style={{ marginTop: 18 }}>
              <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                密码长度不少于 10 位，须包含大写、小写、数字、特殊字符中的至少三类；不得包含学号、姓名或连续键盘序列。更新后数据库仅保存
                Argon2id 哈希。
              </span>
            </div>
          </>
        )}

        <div className={styles.legal}>青匣 QingXia · 校园文件收集与归档</div>
      </div>
    </div>
  )
}
