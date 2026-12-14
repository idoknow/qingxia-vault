import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Download, File, RotateCcw, ShieldCheck } from 'lucide-react'
import { api, downloadFiles } from '@/lib/api'
import { formatBytes, formatDateTime, remainText, isTaskEnded } from '@/lib/format'
import { toast } from '@/stores/ui'
import { Button } from '@/components/Button'
import { Pill, Spinner } from '@/components/Common'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { FilePreview } from '@/components/FilePreview'
import { UploadPanel } from '@/features/upload/UploadPanel'
import type { FileItem, Task } from '@/lib/types'
import { useAuth } from '@/stores/auth'
import styles from './Workbench.module.css'

interface ClassSubmission {
  user_id: string
  student_no: string
  name: string
  is_completed: boolean
  completed_at: string | null
  file_count: number
}

interface Detail {
  task: Task
  submission: {
    is_completed: boolean
    completed_at: string | null
    file_count: number
    last_upload_at: string | null
  }
  folder: { id: string; name: string }
  quota: { max_upload_bytes: number; chunk_size: number }
}

export function TaskWorkPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [preview, setPreview] = useState<FileItem | null>(null)
  const [completeOpen, setCompleteOpen] = useState(false)
  const [reopenOpen, setReopenOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [askComplete, setAskComplete] = useState(0)
  const user = useAuth((s) => s.user)
  const isSecretary = user?.role === 'secretary'

  const detail = useQuery({
    queryKey: ['my-task', id],
    queryFn: () => api<Detail>(`/api/my/tasks/${id}`),
    enabled: Boolean(id),
  })
  const classSubs = useQuery({
    queryKey: ['class-subs', id],
    queryFn: () => api<{ items: ClassSubmission[] }>(`/api/my/tasks/${id}/class-submissions`),
    enabled: Boolean(id) && isSecretary,
  })
  const files = useQuery({
    queryKey: ['my-files', id],
    queryFn: () => api<{ items: FileItem[] }>(`/api/my/tasks/${id}/files`),
    enabled: Boolean(id),
  })

  if (detail.isLoading) {
    return (
      <div className={styles.page}>
        <div style={{ padding: 80, display: 'grid', placeItems: 'center' }}><Spinner /></div>
      </div>
    )
  }
  if (!detail.data) {
    return (
      <div className={styles.page}>
        <main className={styles.container}>
          <div className={styles.emptyWrap}>任务不存在或您不在参与名单中。</div>
        </main>
      </div>
    )
  }
  const { task, submission, folder, quota } = detail.data
  const ended = isTaskEnded(task)
  const myFiles = files.data?.items ?? []

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['my-files', id] })
    void qc.invalidateQueries({ queryKey: ['my-task', id] })
    void qc.invalidateQueries({ queryKey: ['my-tasks'] })
  }

  const complete = async () => {
    setBusy(true)
    try {
      await api(`/api/my/tasks/${id}/complete`, { method: 'POST' })
      toast.success('已确认完成，团委可见该班完成状态')
      setCompleteOpen(false)
      refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '提交失败')
    } finally {
      setBusy(false)
    }
  }

  const completeFor = async (userIds: string[]) => {
    setBusy(true)
    try {
      const res = await api<{ completed: number }>(`/api/my/tasks/${id}/class-complete`, { method: 'POST', body: { user_ids: userIds } })
      toast.success(res.completed ? `已为 ${res.completed} 位同学确认完成` : '所选同学均已完成')
      void qc.invalidateQueries({ queryKey: ['class-subs', id] })
      refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  const requestReopen = async () => {
    setBusy(true)
    try {
      await api(`/api/my/tasks/${id}/reopen-request`, { method: 'POST' })
      toast.success('已申请重新开启，可继续补传文件')
      setReopenOpen(false)
      refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '申请失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles.page}>
      <main className={styles.container} style={{ maxWidth: 980 }}>
        <button className={styles.back} onClick={() => navigate('/work')}>
          <ArrowLeft size={13} /> 返回工作台
        </button>

        <div className={styles.hero}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 className={styles.heroTitle}>{task.title}</h1>
            {submission.is_completed ? <Pill tone="dark"><CheckCircle2 size={12} /> 已完成</Pill> : ended ? <Pill>已截止</Pill> : <Pill tone="warn">进行中</Pill>}
          </div>
          <p className={styles.heroSub}>
            截止 {formatDateTime(task.end_time)} · 剩余 {remainText(task.end_time)} · 本班已上传 {submission.file_count} 份
            {task.allowed_extensions.length ? ` · 允许 ${task.allowed_extensions.map((e) => `.${e}`).join(' ')}` : ''}
          </p>
        </div>

        {ended && !submission.is_completed && (
          <div className={`${styles.banner} ${styles.bannerWarn}`}>
            <span>任务已截止，当前无法继续上传。如需补交，请联系团委退回或重新开启任务。</span>
          </div>
        )}

        {submission.is_completed && (
          <div className={styles.banner}>
            <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              您已于 {formatDateTime(submission.completed_at)} 确认完成。如需补传材料，可申请重新开启后继续上传，并再次提交完成确认。
            </span>
          </div>
        )}

        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <div className={styles.panelTitle}>上传材料</div>
            <div className={styles.workHeadActions}>
              <span className={styles.quotaHint}>
                单文件上限 {formatBytes(quota.max_upload_bytes)} · 分块 {(quota.chunk_size / 1024 / 1024).toFixed(0)}MB
              </span>
              {submission.is_completed ? (
                <Button size="sm" variant="secondary" icon={<RotateCcw size={14} />} onClick={() => setReopenOpen(true)}>
                  申请重新开启
                </Button>
              ) : (
                <Button size="sm" variant="primary" icon={<CheckCircle2 size={14} />} disabled={ended} onClick={() => setCompleteOpen(true)}>
                  完成任务
                </Button>
              )}
            </div>
          </div>
          <UploadPanel
            taskId={task.id}
            folderId={folder.id}
            disabled={ended}
            allowedExtensions={task.allowed_extensions}
            maxBytes={quota.max_upload_bytes}
            onUploaded={() => refresh()}
            onBatchDone={(n) => {
              if (!submission.is_completed && !ended) setAskComplete(n)
            }}
          />
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <div className={styles.panelTitle}>本班已上传文件（{myFiles.length}）</div>
            <span className={styles.quotaHint}>目录：{folder.name}</span>
          </div>
          {myFiles.length === 0 && <div style={{ fontSize: 12.5, color: 'var(--color-text-muted)', padding: '18px 0' }}>还没有上传文件。</div>}
          {myFiles.map((f) => (
            <div className={styles.fileRow} key={f.id}>
              <File size={15} style={{ color: 'var(--color-text-secondary)', flexShrink: 0 }} />
              <button className={styles.fileName} onClick={() => setPreview(f)} title={f.name}>
                {f.name}
              </button>
              <span className={styles.fileMeta}>{formatBytes(f.size_bytes)} · {formatDateTime(f.created_at)}</span>
              <Button
                size="sm"
                variant="ghost"
                icon={<Download size={13} />}
                onClick={async () => {
                  try {
                    await downloadFiles([f.id], 'single')
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : '下载失败')
                  }
                }}
              >
                下载
              </Button>
            </div>
          ))}
        </section>

        {isSecretary && (classSubs.data?.items.length ?? 0) > 1 && (
          <section className={styles.panel}>
            <div className={styles.panelHead}>
              <div className={styles.panelTitle}>
                本班成员完成情况（{classSubs.data!.items.filter((r) => r.is_completed).length}/{classSubs.data!.items.length}）
              </div>
              {classSubs.data!.items.some((r) => !r.is_completed) && !ended && (
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<CheckCircle2 size={14} />}
                  loading={busy}
                  onClick={() => void completeFor(classSubs.data!.items.filter((r) => !r.is_completed).map((r) => r.user_id))}
                >
                  全部标记完成
                </Button>
              )}
            </div>
            {classSubs.data!.items.map((r) => (
              <div className={styles.fileRow} key={r.user_id}>
                {r.is_completed ? <CheckCircle2 size={15} style={{ flexShrink: 0 }} /> : <span className={styles.dot} />}
                <span className={styles.fileName} style={{ cursor: 'default' }}>{r.name}</span>
                <span className={styles.fileMeta}>
                  {r.student_no} · {r.file_count} 份 · {r.is_completed ? `已完成 ${formatDateTime(r.completed_at)}` : r.file_count > 0 ? '进行中' : '未开始'}
                </span>
                {!r.is_completed && !ended && (
                  <Button size="sm" variant="ghost" loading={busy} onClick={() => void completeFor([r.user_id])}>
                    标记完成
                  </Button>
                )}
              </div>
            ))}
          </section>
        )}

        <div className={styles.secureHint}>
          <ShieldCheck size={14} style={{ flexShrink: 0 }} />
          文件上传后即加密落盘，本班无法删除；如上传错误文件，请联系团委在文件管理器中处理。
        </div>
      </main>

      <FilePreview file={preview} onClose={() => setPreview(null)} />

      <ConfirmDialog
        open={completeOpen}
        title="确认完成本班材料收集？"
        description={`确认后系统将记录本班完成时间，团委可看到“已完成”状态。当前已上传 ${submission.file_count} 份文件，完成后仍可申请重新开启补传。`}
        confirmText="确认完成"
        danger={false}
        loading={busy}
        onCancel={() => setCompleteOpen(false)}
        onConfirm={() => void complete()}
      />

      <ConfirmDialog
        open={askComplete > 0 && !submission.is_completed}
        title="上传完成，是否确认完成该任务？"
        description={`刚刚上传了 ${askComplete} 份文件，当前共 ${submission.file_count} 份。如果材料已经齐全，现在就确认完成；还要继续上传可以稍后再点「完成任务」。`}
        confirmText="确认完成"
        cancelText="稍后再说"
        danger={false}
        loading={busy}
        onCancel={() => setAskComplete(0)}
        onConfirm={() => { setAskComplete(0); void complete() }}
      />

      <ConfirmDialog
        open={reopenOpen}
        title="申请重新开启？"
        description="重新开启后本班完成状态将重置为未完成，您可以继续补传文件，补传完成后需再次点击“完成任务”。"
        confirmText="申请开启"
        danger={false}
        loading={busy}
        onCancel={() => setReopenOpen(false)}
        onConfirm={() => void requestReopen()}
      />
    </div>
  )
}
