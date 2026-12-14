import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Image,
  Pencil,
  RotateCcw,
  Search,
  UploadCloud,
  XCircle,
} from 'lucide-react'
import { api, apiBlob, downloadFiles, saveBlob } from '@/lib/api'
import { formatBytes, formatDateTime, remainText, isTaskEnded } from '@/lib/format'
import { toast } from '@/stores/ui'
import { Button, IconButton } from '@/components/Button'
import { PageHeader, Pagination, Pill, EmptyState, Spinner } from '@/components/Common'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Modal } from '@/components/Modal'
import { UploadPanel } from '@/features/upload/UploadPanel'
import { exportTaskPoster } from '@/features/files/exportPoster'
import { useAuth } from '@/stores/auth'
import { TaskForm } from './TaskForm'
import type { ClassRow, Submission, Task } from '@/lib/types'
import ui from '@/components/ui.module.css'
import styles from './TaskDetail.module.css'

type Detail = { task: Task; stats: Task['stats']; submissions: Submission[]; grades: { grade: string; classes: number; completed: number; file_count: number }[] }

export function TaskDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const site = useAuth((s) => s.site)
  const [grade, setGrade] = useState('')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<string[]>([])
  const [editing, setEditing] = useState(false)
  const [closing, setClosing] = useState(false)
  const [reopenOpen, setReopenOpen] = useState(false)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [posterBusy, setPosterBusy] = useState(false)

  const detail = useQuery({
    queryKey: ['task', id],
    queryFn: () => api<Detail>(`/api/tasks/${id}/stats`),
    enabled: Boolean(id),
  })

  const classesQuery = useQuery({ queryKey: ['classes'], queryFn: () => api<{ items: ClassRow[] }>('/api/users/classes') })

  const task = detail.data?.task
  const rows = useMemo(() => {
    let list = detail.data?.submissions ?? []
    if (grade) list = list.filter((r) => r.grade === grade)
    if (keyword.trim()) {
      const kw = keyword.trim()
      list = list.filter((r) => r.name.includes(kw) || r.student_no.includes(kw) || r.class_name.includes(kw))
    }
    return list
  }, [detail.data, grade, keyword])

  const paged = rows.slice((page - 1) * 20, page * 20)

  const reopen = useMutation({
    mutationFn: (userIds: string[]) => api(`/api/tasks/${id}/reopen`, { method: 'POST', body: { user_ids: userIds } }),
    onSuccess: () => {
      toast.success('已退回，参与成员可继续补传')
      setSelected([])
      setReopenOpen(false)
      void qc.invalidateQueries({ queryKey: ['task', id] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '操作失败'),
  })

  const complete = useMutation({
    mutationFn: (userIds: string[]) => api<{ completed: number }>(`/api/tasks/${id}/complete`, { method: 'POST', body: { user_ids: userIds } }),
    onSuccess: (res) => {
      toast.success(res.completed ? `已代为确认完成 ${res.completed} 人` : '所选成员均已完成')
      setSelected([])
      void qc.invalidateQueries({ queryKey: ['task', id] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '操作失败'),
  })

  const openMemberFiles = (r: { user_id: string; name: string; grade: string; class_name: string }) => {
    const sp = new URLSearchParams({ task_id: id ?? '', grade: r.grade, class_name: r.class_name, owner_id: r.user_id, owner_name: r.name })
    navigate(`/app/files?${sp.toString()}`)
  }

  const closeTask = useMutation({
    mutationFn: () => api(`/api/tasks/${id}/close`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('任务已结束')
      setClosing(false)
      void qc.invalidateQueries({ queryKey: ['task', id] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '操作失败'),
  })

  if (detail.isLoading) {
    return <div style={{ padding: 80, display: 'grid', placeItems: 'center' }}><Spinner /></div>
  }
  if (!task) {
    return <EmptyState title="任务不存在" hint="任务可能已被归档或删除。" />
  }

  const stats = detail.data!.stats
  const rate = stats.participants ? Math.round((stats.completed / stats.participants) * 1000) / 10 : 0
  const gradeList = Array.from(new Set((detail.data?.submissions ?? []).map((s) => s.grade)))

  const exportFile = async (kind: 'xlsx' | 'csv') => {
    try {
      const blob = await apiBlob(`/api/tasks/${id}/export.${kind}`)
      saveBlob(blob, `${task.title}_提交汇总.${kind}`)
      toast.success('导出已开始下载')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出失败')
    }
  }

  const exportPng = async () => {
    setPosterBusy(true)
    try {
      await exportTaskPoster(task, detail.data?.submissions ?? [], site.school_name, site.logo_path ? '/api/media/logo' : '')
      toast.success('统计长图已生成')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '生成失败')
    } finally {
      setPosterBusy(false)
    }
  }

  return (
    <>
      <Link to="/app/tasks" className={styles.backLink}>
        <ArrowLeft size={13} /> 返回任务列表
      </Link>
      <PageHeader
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {task.title}
            {!isTaskEnded(task) ? <Pill tone="dark">进行中</Pill> : <Pill>已结束</Pill>}
          </span>
        }
        subtitle={`${formatDateTime(task.start_time)} 至 ${formatDateTime(task.end_time)} · 剩余 ${remainText(task.end_time)} · ${task.allowed_extensions.length ? task.allowed_extensions.map((e) => `.${e}`).join('、') : '全部安全格式'}`}
        actions={
          <>
            <Button size="sm" variant="secondary" icon={<Pencil size={14} />} onClick={() => setEditing(true)}>
              编辑
            </Button>
            <Button size="sm" variant="secondary" icon={<UploadCloud size={14} />} onClick={() => setUploadOpen(true)}>
              上传补充文件
            </Button>
            {!isTaskEnded(task) && (
              <Button size="sm" variant="secondary" icon={<XCircle size={14} />} onClick={() => setClosing(true)}>
                结束任务
              </Button>
            )}
            <Button size="sm" variant="primary" icon={<FolderOpen size={14} />} onClick={() => navigate(`/app/files?task_id=${task.id}`)}>
              文件管理器
            </Button>
          </>
        }
      />

      <div className={styles.kpiRow}>
        <div className={styles.kpi}>
          <div className={styles.kpiLabel}>参与班级</div>
          <div className={styles.kpiValue}>{stats.participants}</div>
        </div>
        <div className={styles.kpi}>
          <div className={styles.kpiLabel}>已完成</div>
          <div className={styles.kpiValue}>{stats.completed}</div>
        </div>
        <div className={styles.kpi}>
          <div className={styles.kpiLabel}>进行中</div>
          <div className={styles.kpiValue}>{stats.in_progress}</div>
        </div>
        <div className={styles.kpi}>
          <div className={styles.kpiLabel}>未开始</div>
          <div className={styles.kpiValue}>{stats.not_started}</div>
        </div>
        <div className={styles.kpi}>
          <div className={styles.kpiLabel}>文件份数 / 占用</div>
          <div className={styles.kpiValue}>{stats.file_count}</div>
          <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{formatBytes(stats.total_size)}</div>
        </div>
      </div>

      <div className={styles.barPanel}>
        <div className={styles.donut} style={{ ['--pct' as string]: `${rate}%` }}>
          <div className={styles.donutInner}>
            <div className={styles.donutValue}>{rate}%</div>
            <div className={styles.donutLabel}>完成率</div>
          </div>
        </div>
        <div style={{ flex: 1, minWidth: 240 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>结果导出</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button size="sm" variant="secondary" icon={<FileSpreadsheet size={14} />} onClick={() => void exportFile('xlsx')}>
              导出 Excel
            </Button>
            <Button size="sm" variant="secondary" icon={<FileText size={14} />} onClick={() => void exportFile('csv')}>
              导出 CSV
            </Button>
            <Button size="sm" variant="secondary" icon={<Image size={14} />} loading={posterBusy} onClick={() => void exportPng()}>
              生成统计长图
            </Button>
            <Button
              size="sm"
              variant="ghost"
              icon={<Download size={14} />}
              onClick={async () => {
                const ids = rows.filter((r) => r.folder_id).map((r) => r.folder_id)
                if (ids.length === 0) {
                  toast.error('暂无可打包的班级目录')
                  return
                }
                try {
                  await downloadFiles(ids, 'zip')
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : '打包失败')
                }
              }}
            >
              打包全部班级
            </Button>
          </div>
        </div>
      </div>

      <div className={styles.toolbar}>
        <div className={styles.gradeTabs}>
          <button className={`${styles.gradeChip} ${grade === '' ? styles.gradeChipActive : ''}`} onClick={() => { setGrade(''); setPage(1) }}>
            全部年级
          </button>
          {gradeList.map((g) => (
            <button
              key={g}
              className={`${styles.gradeChip} ${grade === g ? styles.gradeChipActive : ''}`}
              onClick={() => { setGrade(g); setPage(1) }}
            >
              {g}
            </button>
          ))}
        </div>
        <div className={styles.right}>
          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: 12, color: 'var(--color-text-muted)' }} />
            <input
              className={ui.input}
              style={{ paddingLeft: 32, width: 200, height: 36 }}
              placeholder="搜索班级 / 姓名 / 学号"
              value={keyword}
              onChange={(e) => { setKeyword(e.target.value); setPage(1) }}
            />
          </div>
          <Button
            size="sm"
            variant="secondary"
            icon={<CheckCircle2 size={14} />}
            disabled={selected.length === 0}
            loading={complete.isPending}
            onClick={() => complete.mutate(selected)}
          >
            标记完成（{selected.length}）
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<RotateCcw size={14} />}
            disabled={selected.length === 0}
            onClick={() => setReopenOpen(true)}
          >
            退回所选（{selected.length}）
          </Button>
        </div>
      </div>

      {selected.length > 0 && (
        <div className={styles.selectedBar}>
          <span>已选择 {selected.length} 人</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={() => complete.mutate(selected)}>批量标记完成</button>
            <button onClick={() => setReopenOpen(true)}>批量退回</button>
            <button onClick={() => setSelected([])}>取消选择</button>
          </div>
        </div>
      )}

      <div className={ui.tableWrap}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th style={{ width: 40 }}>
                <input
                  type="checkbox"
                  checked={paged.length > 0 && paged.every((r) => selected.includes(r.user_id))}
                  onChange={(e) => {
                    if (e.target.checked) setSelected(Array.from(new Set([...selected, ...paged.map((r) => r.user_id)])))
                    else setSelected(selected.filter((id) => !paged.some((r) => r.user_id === id)))
                  }}
                />
              </th>
              <th>年级</th>
              <th>班级</th>
              <th>参与人</th>
              <th>学号</th>
              <th>状态</th>
              <th>份数</th>
              <th>最后上传</th>
              <th>完成时间</th>
              <th style={{ textAlign: 'right' }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {paged.length === 0 && (
              <tr>
                <td colSpan={10} className={ui.tableEmpty}>暂无符合条件的成员</td>
              </tr>
            )}
            {paged.map((r) => (
              <tr key={r.user_id}>
                <td>
                  <input
                    type="checkbox"
                    checked={selected.includes(r.user_id)}
                    onChange={() =>
                      setSelected(selected.includes(r.user_id) ? selected.filter((x) => x !== r.user_id) : [...selected, r.user_id])
                    }
                  />
                </td>
                <td>{r.grade}</td>
                <td>{r.class_name}</td>
                <td>
                  <button type="button" className={styles.memberLink} onClick={() => openMemberFiles(r)} title="查看该成员提交的文件">
                    {r.name}
                  </button>
                </td>
                <td className={ui.mono}>{r.student_no}</td>
                <td>
                  <div className={styles.doneCell}>
                    {r.is_completed ? <CheckCircle2 size={14} /> : <span style={{ width: 14, height: 14, borderRadius: '50%', border: '1px solid var(--color-border-default)', display: 'inline-block' }} />}
                    <span style={{ fontSize: 12 }}>{r.is_completed ? '已完成' : r.file_count > 0 ? '进行中' : '未开始'}</span>
                  </div>
                </td>
                <td>{r.file_count}</td>
                <td className={ui.nowrap} style={{ fontSize: 12 }}>{formatDateTime(r.last_upload_at)}</td>
                <td className={ui.nowrap} style={{ fontSize: 12 }}>{formatDateTime(r.completed_at)}</td>
                <td>
                  <div className={styles.actions}>
                    <IconButton
                      size="sm"
                      label="查看该成员的提交"
                      icon={<FolderOpen size={14} />}
                      onClick={() => openMemberFiles(r)}
                    />
                    {!r.is_completed && (
                      <IconButton
                        size="sm"
                        label="代为确认完成"
                        icon={<CheckCircle2 size={14} />}
                        onClick={() => complete.mutate([r.user_id])}
                      />
                    )}
                    {r.is_completed && (
                      <IconButton
                        size="sm"
                        label="退回重新收集"
                        icon={<RotateCcw size={14} />}
                        onClick={() => {
                          setSelected([r.user_id])
                          setReopenOpen(true)
                        }}
                      />
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {rows.length > 20 && <Pagination page={page} pageSize={20} total={rows.length} onChange={setPage} />}

      <TaskForm
        open={editing}
        task={task}
        onClose={() => setEditing(false)}
        onSaved={() => void qc.invalidateQueries({ queryKey: ['task', id] })}
      />

      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        wide
        title="上传补充文件"
      >
        <UploadPanel
          taskId={task.id}
          folderId=""
          maxBytes={4096 * 1024 * 1024}
          onUploaded={() => void qc.invalidateQueries({ queryKey: ['task', id] })}
        />
      </Modal>

      <ConfirmDialog
        open={closing}
        title="结束收集任务？"
        description="结束后参与成员无法继续上传，已完成状态与文件全部保留。"
        confirmText="结束任务"
        danger
        loading={closeTask.isPending}
        onCancel={() => setClosing(false)}
        onConfirm={() => closeTask.mutate()}
      />

      <ConfirmDialog
        open={reopenOpen}
        title="退回所选班级？"
        description="退回后这些班级的完成状态将重置为未完成，参与成员可继续补传并重新提交完成确认。已有文件不受影响。"
        confirmText="确认退回"
        danger
        loading={reopen.isPending}
        onCancel={() => setReopenOpen(false)}
        onConfirm={() => reopen.mutate(selected)}
      />

      <div style={{ display: 'none' }}>{classesQuery.data?.items.length}</div>
    </>
  )
}
