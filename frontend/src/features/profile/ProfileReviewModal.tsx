import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, X } from 'lucide-react'
import { api } from '@/lib/api'
import { formatDateTime, ROLE_LABEL } from '@/lib/format'
import { toast } from '@/stores/ui'
import { useAuth } from '@/stores/auth'
import { Button } from '@/components/Button'
import { Modal } from '@/components/Modal'
import { TextField } from '@/components/Field'
import { requestChanges, type ProfileRequest } from './ProfileRequests'
import styles from './Profile.module.css'

export function usePendingProfileRequests() {
  return useQuery({
    queryKey: ['profile-requests', 'pending'],
    queryFn: () => api<{ items: ProfileRequest[]; pending: number }>('/api/profile-requests?status=pending'),
    refetchInterval: 60_000,
  })
}

/** 团委 / 管理员审核成员的资料修改申请 */
export function ProfileReviewModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const me = useAuth((s) => s.user)
  const query = usePendingProfileRequests()
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState('')
  const items = query.data?.items ?? []

  const review = async (r: ProfileRequest, approve: boolean) => {
    setBusy(r.id)
    try {
      await api(`/api/profile-requests/${r.id}/${approve ? 'approve' : 'reject'}`, { method: 'POST', body: { note: notes[r.id] ?? '' } })
      toast.success(approve ? '已通过，资料已更新' : '已驳回')
      void qc.invalidateQueries({ queryKey: ['profile-requests'] })
      void qc.invalidateQueries({ queryKey: ['users'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '操作失败')
    } finally {
      setBusy('')
    }
  }

  return (
    <Modal open={open} onClose={onClose} wide title="资料修改申请" footer={<Button variant="secondary" onClick={onClose}>关闭</Button>}>
      {items.length === 0 ? (
        <div className={styles.muted} style={{ padding: '24px 0', textAlign: 'center' }}>没有待审核的申请</div>
      ) : (
        <div className={styles.reviewList}>
          {items.map((r) => {
            const self = r.user_id === me?.id
            const needSuper = (r.role === 'committee' || r.role === 'super_admin') && me?.role !== 'super_admin'
            return (
              <div key={r.id} className={styles.reviewItem}>
                <div className={styles.reviewWho}>
                  <span>{r.old_name || r.student_no} · {r.student_no} · {ROLE_LABEL[r.role] ?? r.role}</span>
                  <span>{formatDateTime(r.created_at)}</span>
                </div>
                <ul className={styles.reviewChanges}>
                  {requestChanges(r).map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
                {r.reason && <div className={styles.muted}>说明：{r.reason}</div>}
                {self || needSuper ? (
                  <div className={styles.muted} style={{ marginTop: 8 }}>{self ? '不能审核自己的申请' : '团委账号的申请需由超级管理员审核'}</div>
                ) : (
                  <>
                    <div style={{ marginTop: 10 }}>
                      <TextField
                        placeholder="审核意见（选填）"
                        value={notes[r.id] ?? ''}
                        onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })}
                        aria-label="审核意见"
                      />
                    </div>
                    <div className={styles.reviewActions}>
                      <Button size="sm" variant="secondary" icon={<X size={14} />} loading={busy === r.id} onClick={() => void review(r, false)}>
                        驳回
                      </Button>
                      <Button size="sm" variant="primary" icon={<Check size={14} />} loading={busy === r.id} onClick={() => void review(r, true)}>
                        通过
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}
    </Modal>
  )
}
