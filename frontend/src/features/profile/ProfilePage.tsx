import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, KeyRound, Send, Undo2 } from 'lucide-react'
import { api } from '@/lib/api'
import { formatDateTime, gradeOptions, ROLE_LABEL } from '@/lib/format'
import { toast } from '@/stores/ui'
import { useAuth } from '@/stores/auth'
import { Button } from '@/components/Button'
import { PageHeader, Pill } from '@/components/Common'
import { PasswordField, SelectField, TextField } from '@/components/Field'
import { PasswordChecklist } from '@/components/PasswordChecklist'
import type { User } from '@/lib/types'
import { REQUEST_STATUS, requestChanges, type ProfileRequest } from './ProfileRequests'
import styles from './Profile.module.css'

/** 个人信息：直接修改密码；姓名 / 年级 / 班级需提交申请，由团委或管理员审核。 */
export function ProfileContent() {
  const qc = useQueryClient()
  const user = useAuth((s) => s.user)
  const updateUser = useAuth((s) => s.updateUser)

  // 进入页面时刷新一次账号信息，审核通过后能立即看到新资料
  useEffect(() => {
    void api<{ user: User }>('/api/auth/me').then((me) => updateUser(me.user)).catch(() => undefined)
  }, [updateUser])

  const requests = useQuery({
    queryKey: ['my-profile-requests'],
    queryFn: () => api<{ items: ProfileRequest[] }>('/api/me/profile-requests'),
  })
  const pending = requests.data?.items.find((r) => r.status === 'pending') ?? null
  const history = (requests.data?.items ?? []).filter((r) => r.status !== 'pending').slice(0, 6)

  const [name, setName] = useState('')
  const [grade, setGrade] = useState('')
  const [className, setClassName] = useState('')
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!user) return
    setName(user.name)
    setGrade(user.grade)
    setClassName(user.class_name)
  }, [user])

  const changed = !!user && (name.trim() !== user.name || grade !== user.grade || className.trim() !== user.class_name)

  const submitRequest = async () => {
    setSubmitting(true)
    try {
      await api('/api/me/profile-requests', {
        method: 'POST',
        body: { name: name.trim(), grade, class_name: className.trim(), reason: reason.trim() },
      })
      toast.success('申请已提交，等待团委或管理员审核')
      setReason('')
      void qc.invalidateQueries({ queryKey: ['my-profile-requests'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '提交失败')
    } finally {
      setSubmitting(false)
    }
  }

  const cancelRequest = async (id: string) => {
    try {
      await api(`/api/me/profile-requests/${id}/cancel`, { method: 'POST' })
      toast.success('已撤回申请')
      void qc.invalidateQueries({ queryKey: ['my-profile-requests'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '撤回失败')
    }
  }

  // 修改密码
  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [pwdBusy, setPwdBusy] = useState(false)
  const changePassword = async () => {
    if (!oldPwd || !newPwd) {
      toast.error('请填写当前密码和新密码')
      return
    }
    if (newPwd !== confirmPwd) {
      toast.error('两次输入的新密码不一致')
      return
    }
    setPwdBusy(true)
    try {
      await api('/api/auth/change-password', { method: 'POST', body: { old_password: oldPwd, new_password: newPwd } })
      toast.success('密码已修改')
      setOldPwd('')
      setNewPwd('')
      setConfirmPwd('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '修改失败')
    } finally {
      setPwdBusy(false)
    }
  }

  const grades = Array.from(new Set([...(user?.grade ? [user.grade] : []), ...gradeOptions()]))

  return (
    <div className={styles.grid}>
      <div className={styles.column}>
        <section className={styles.card}>
          <div className={styles.cardTitle}>我的资料</div>
          <dl className={styles.info}>
            <dt>学号</dt>
            <dd>{user?.student_no}</dd>
            <dt>身份</dt>
            <dd>{ROLE_LABEL[user?.role ?? ''] ?? '—'}</dd>
            <dt>姓名</dt>
            <dd>{user?.name || '—'}</dd>
            <dt>年级</dt>
            <dd>{user?.grade || '—'}</dd>
            <dt>班级</dt>
            <dd>{user?.class_name || '—'}</dd>
          </dl>
        </section>

        <section className={styles.card}>
          <div className={styles.cardTitle}>申请修改资料</div>
          {pending ? (
            <div className={styles.form}>
              <div className={styles.pendingBox}>
                <strong>有一条申请正在等待审核</strong>（{formatDateTime(pending.created_at)} 提交）
                {requestChanges(pending).map((c) => (
                  <div key={c}>{c}</div>
                ))}
                {pending.reason && <div className={styles.muted}>说明：{pending.reason}</div>}
              </div>
              <div className={styles.actions}>
                <Button variant="secondary" icon={<Undo2 size={14} />} onClick={() => void cancelRequest(pending.id)}>
                  撤回申请
                </Button>
              </div>
            </div>
          ) : (
            <div className={styles.form}>
              <TextField label="姓名" value={name} onChange={(e) => setName(e.target.value)} maxLength={32} />
              <div className={styles.row2}>
                <SelectField
                  label="年级"
                  value={grade}
                  onChange={setGrade}
                  options={grades.map((g) => ({ value: g, label: g }))}
                  ariaLabel="年级"
                />
                <TextField label="班级" value={className} onChange={(e) => setClassName(e.target.value)} placeholder="如：3班" maxLength={32} />
              </div>
              <TextField label="申请说明（选填）" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="如：转班、姓名录入有误" maxLength={200} />
              <div className={styles.actions}>
                <span className={styles.muted} style={{ marginRight: 'auto', alignSelf: 'center' }}>提交后需团委或管理员审核</span>
                <Button variant="primary" icon={<Send size={14} />} disabled={!changed} loading={submitting} onClick={() => void submitRequest()}>
                  提交申请
                </Button>
              </div>
            </div>
          )}
          {history.length > 0 && (
            <div className={styles.history} style={{ marginTop: 14 }}>
              {history.map((r) => (
                <div key={r.id} className={styles.historyItem}>
                  <div className={styles.historyHead}>
                    <span>{formatDateTime(r.created_at)}</span>
                    <Pill tone={r.status === 'approved' ? 'dark' : r.status === 'rejected' ? 'danger' : 'default'}>{REQUEST_STATUS[r.status]}</Pill>
                  </div>
                  {requestChanges(r).map((c) => (
                    <div key={c}>{c}</div>
                  ))}
                  {r.review_note && <div className={styles.muted}>审核意见：{r.review_note}</div>}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className={styles.card}>
        <div className={styles.cardTitle}>修改密码</div>
        <div className={styles.form}>
          <PasswordField label="当前密码" value={oldPwd} onChange={(e) => setOldPwd(e.target.value)} autoComplete="current-password" />
          <PasswordField label="新密码" value={newPwd} onChange={(e) => setNewPwd(e.target.value)} autoComplete="new-password" />
          {newPwd && <PasswordChecklist password={newPwd} studentNo={user?.student_no} />}
          <PasswordField
            label="确认新密码"
            value={confirmPwd}
            onChange={(e) => setConfirmPwd(e.target.value)}
            autoComplete="new-password"
            onKeyDown={(e) => e.key === 'Enter' && void changePassword()}
          />
          <div className={styles.actions}>
            <Button variant="primary" icon={<KeyRound size={14} />} loading={pwdBusy} onClick={() => void changePassword()}>
              修改密码
            </Button>
          </div>
        </div>
      </section>
    </div>
  )
}

export function AdminProfilePage() {
  return (
    <>
      <PageHeader title="个人信息" />
      <ProfileContent />
    </>
  )
}

export function StudentProfilePage() {
  const navigate = useNavigate()
  return (
    <div className={styles.studentShell}>
      <main className={styles.studentMain}>
        <button type="button" className={styles.back} onClick={() => navigate('/work')}>
          <ArrowLeft size={13} /> 返回工作台
        </button>
        <PageHeader title="个人信息" />
        <ProfileContent />
      </main>
    </div>
  )
}
