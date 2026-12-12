import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, CalendarClock, CheckCircle2, ClipboardList, Clock, LogOut } from 'lucide-react'
import { api } from '@/lib/api'
import { countdownText, formatDateTime, remainText } from '@/lib/format'
import { useAuth } from '@/stores/auth'
import { toast } from '@/stores/ui'
import { Pill } from '@/components/Common'
import type { Task } from '@/lib/types'
import styles from './Workbench.module.css'

interface MyTask {
  task: Task
  submission: { is_completed: boolean; completed_at: string | null; file_count: number; last_upload_at: string | null }
}

export function WorkbenchPage() {
  const navigate = useNavigate()
  const user = useAuth((s) => s.user)
  const site = useAuth((s) => s.site)
  const expiresAt = useAuth((s) => s.expiresAt)
  const clear = useAuth((s) => s.clear)
  const [tip, setTip] = useState(countdownText(expiresAt))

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
    const timer = window.setTimeout(() => {
      clear()
      navigate('/login?from=expired', { replace: true })
    }, diff)
    return () => window.clearTimeout(timer)
  }, [expiresAt, clear, navigate])

  const query = useQuery({ queryKey: ['my-tasks'], queryFn: () => api<{ items: MyTask[] }>('/api/my/tasks'), refetchInterval: 30000 })

  const logout = async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' })
    } catch {
      /* ignore */
    }
    clear()
    toast.success('已安全退出')
    navigate('/login', { replace: true })
  }

  const items = query.data?.items ?? []

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <div className={styles.brand}>
          <div className={styles.mark}>{site.logo_path ? <img src={`/api/media/logo?v=${site.logo_path}`} alt="校徽" /> : <span>青</span>}</div>
          <div style={{ minWidth: 0 }}>
            <div className={styles.school}>{site.school_name}</div>
            <div className={styles.tagline}>QingXia · 团支书工作台</div>
          </div>
        </div>
        <div className={styles.topRight}>
          <span className={styles.session}>会话 {tip}</span>
          <div className={styles.user}>
            <span className={styles.avatar}>{(user?.name || '团').slice(0, 1)}</span>
            <span>{user?.grade}{user?.class_name} · {user?.name}</span>
          </div>
          <button className={styles.iconBtn} onClick={() => void logout()} aria-label="退出登录" title="退出登录">
            <LogOut size={14} />
          </button>
        </div>
      </header>

      <main className={styles.container}>
        <div className={styles.hero}>
          <h1 className={styles.heroTitle}>{user?.grade}{user?.class_name}，欢迎回来</h1>
          <p className={styles.heroSub}>
            请在截止时间前上传本班材料并点击“完成任务”。所有文件静态加密存储，上传过程支持断点续传。
          </p>
        </div>

        {query.isLoading && <div className={styles.emptyWrap}>正在加载任务…</div>}
        {!query.isLoading && items.length === 0 && (
          <div className={styles.emptyWrap}>
            当前没有分配给本班的任务。
            <br />
            团委发布收集任务后，任务将自动出现在这里。
          </div>
        )}

        <div className={styles.cards}>
          {items.map(({ task, submission }) => {
            const ended = task.status !== 'active' || new Date(task.end_time).getTime() < Date.now()
            const announced = task.stats.participants ? Math.round((task.stats.completed / task.stats.participants) * 100) : 0
            return (
              <button key={task.id} className={styles.card} onClick={() => navigate(`/work/tasks/${task.id}`)}>
                <div className={styles.cardHead}>
                  <div className={styles.cardTitle}>{task.title}</div>
                  {submission.is_completed ? <Pill tone="dark"><CheckCircle2 size={12} /> 已完成</Pill> : ended ? <Pill>已截止</Pill> : <Pill tone="warn">进行中</Pill>}
                </div>
                <div className={styles.cardMeta}>
                  <div className={styles.metaRow}>
                    <span><CalendarClock size={11} style={{ verticalAlign: -1 }} /> 截止 {formatDateTime(task.end_time)}</span>
                    <span><Clock size={11} style={{ verticalAlign: -1 }} /> {remainText(task.end_time)}</span>
                  </div>
                  <div className={styles.metaRow}>
                    <span>本班已上传 {submission.file_count} 份</span>
                    <span>全校完成 {announced}%</span>
                  </div>
                  {submission.completed_at && (
                    <div className={styles.metaRow}>
                      <span>完成确认时间</span>
                      <span>{formatDateTime(submission.completed_at)}</span>
                    </div>
                  )}
                </div>
                <div className={styles.progressLine}>
                  <div className={styles.progressFill} style={{ width: `${submission.is_completed ? 100 : Math.min(90, submission.file_count * 5)}%` }} />
                </div>
                <div className={styles.cardFooter}>
                  <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>
                    {task.allowed_extensions.length ? `允许：${task.allowed_extensions.map((e) => `.${e}`).join(' ')}` : '允许全部安全格式'}
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 500 }}>
                    {submission.is_completed ? '查看材料' : '进入上传'} <ArrowRight size={13} />
                  </span>
                </div>
              </button>
            )
          })}
        </div>

        {items.length > 0 && (
          <div className={styles.banner} style={{ marginTop: 20 }}>
            <ClipboardList size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>完成后如需补传，可联系团委退回，或在任务页申请重新开启。文件一旦上传不可删除，请确认无误后再提交完成。</span>
          </div>
        )}
      </main>
    </div>
  )
}
