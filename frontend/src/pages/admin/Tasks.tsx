import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { ClipboardList, Pencil, Search, Trash2, XCircle } from 'lucide-react'
import { cx } from '@/lib/cx'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { toast } from '@/stores/ui'
import { Button, IconButton } from '@/components/Button'
import { PageHeader, Pagination, Pill, EmptyState } from '@/components/Common'
import { Segmented } from '@/components/Segmented'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { TaskForm } from './TaskForm'
import type { PageMeta, Task } from '@/lib/types'
import ui from '@/components/ui.module.css'
import styles from './Tasks.module.css'

type StatusFilter = 'all' | 'active' | 'closed'

export function TasksPage() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [status, setStatus] = useState<StatusFilter>('all')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Task | null>(null)
  const [deleting, setDeleting] = useState<Task | null>(null)
  const [closing, setClosing] = useState<Task | null>(null)

  const query = useQuery({
    queryKey: ['tasks', status, keyword, page],
    queryFn: () =>
      api<{ items: Task[]; page: PageMeta }>(
        `/api/tasks?page=${page}&page_size=20${status !== 'all' ? `&status=${status}` : ''}&keyword=${encodeURIComponent(keyword)}`,
      ),
  })

  const closeTask = useMutation({
    mutationFn: (id: string) => api(`/api/tasks/${id}/close`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('任务已结束，参与成员将无法继续上传')
      void qc.invalidateQueries({ queryKey: ['tasks'] })
      setClosing(null)
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '操作失败'),
  })

  const deleteTask = useMutation({
    mutationFn: (id: string) => api(`/api/tasks/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('任务已归档，文件已转入回收站')
      void qc.invalidateQueries({ queryKey: ['tasks'] })
      setDeleting(null)
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除失败'),
  })

  const items = query.data?.items ?? []
  return (
    <>
      <PageHeader
        title="收集任务"
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              发布任务
            </Button>
            <Button variant="primary" size="sm" onClick={() => navigate('/app/files')}>
              进入文件管理
            </Button>
          </>
        }
      />

      <div className={styles.toolbar}>
        <Segmented<StatusFilter>
          value={status}
          onChange={(v) => {
            setStatus(v)
            setPage(1)
          }}
          options={[
            { value: 'all', label: '全部' },
            { value: 'active', label: '进行中' },
            { value: 'closed', label: '已结束' },
          ]}
        />
        <div className={styles.search}>
          <Search size={14} className={styles.searchIcon} />
          <input
            className={ui.input}
            placeholder="搜索任务名称"
            value={keyword}
            onChange={(e) => {
              setKeyword(e.target.value)
              setPage(1)
            }}
          />
        </div>
        <span className={ui.muted} style={{ fontSize: 12 }}>
          共 {query.data?.page.total ?? 0} 个任务
        </span>
      </div>

      <div className={cx(ui.tableWrap, styles.taskTableWrap)}>
        <table className={cx(ui.table, styles.taskTable)}>
          <thead>
            <tr>
              <th>任务</th>
              <th>时间范围</th>
              <th style={{ width: 180 }}>班级完成度</th>
              <th>文件</th>
              <th>状态</th>
              <th style={{ width: 150, textAlign: 'right' }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {query.isLoading && (
              <tr>
                <td colSpan={6} className={ui.tableEmpty}>加载中…</td>
              </tr>
            )}
            {!query.isLoading && items.length === 0 && (
              <tr>
                <td colSpan={6}>
                  <EmptyState
                    icon={<ClipboardList size={26} strokeWidth={1.4} />}
                    title="还没有收集任务"
                    hint="发布后参与成员登录即可上传"
                    action={
                      <Button variant="primary" size="sm" onClick={() => setFormOpen(true)}>
                        发布第一个任务
                      </Button>
                    }
                  />
                </td>
              </tr>
            )}
            {items.map((task) => {
              const pct = task.stats.participants ? Math.round((task.stats.completed / task.stats.participants) * 100) : 0
              const ended = task.status !== 'active'
              return (
                <tr key={task.id}>
                  <td className={styles.cTitle}>
                    <div className={styles.titleCell}>
                      <Link to={`/app/tasks/${task.id}`} className={styles.titleLink}>
                        {task.title}
                      </Link>
                      <div className={styles.metaRow}>
                        <span>发起人 {task.created_by_name || '—'}</span>
                        <span>{task.allowed_extensions.length ? task.allowed_extensions.map((e) => `.${e}`).join(' · ') : '全部安全格式'}</span>
                      </div>
                    </div>
                  </td>
                  <td className={cx(ui.nowrap, styles.cTime)} data-label="时间">
                    <div style={{ fontSize: 12 }}>{formatDateTime(task.start_time)}</div>
                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>至 {formatDateTime(task.end_time)}</div>
                  </td>
                  <td className={styles.cProgress} data-label="完成度">
                    <div className={styles.progressCell}>
                      <div className={styles.progressTrack}>
                        <div className={styles.progressBar} style={{ width: `${pct}%` }} />
                      </div>
                      <span className={styles.progressText}>
                        {task.stats.completed}/{task.stats.participants}
                      </span>
                    </div>
                  </td>
                  <td className={cx(ui.nowrap, styles.cFiles)} data-label="文件">
                    {task.stats.file_count} 份
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                      进行中 {task.stats.in_progress} · 未开始 {task.stats.not_started}
                    </div>
                  </td>
                  <td className={styles.cStatus}>{ended ? <Pill>已结束</Pill> : task.closed_for_upload ? <Pill tone="warn">已截止</Pill> : <Pill tone="dark">进行中</Pill>}</td>
                  <td className={styles.cActions}>
                    <div className={styles.actions}>
                      <IconButton
                        size="sm"
                        label="编辑任务"
                        icon={<Pencil size={14} />}
                        onClick={() => {
                          setEditing(task)
                          setFormOpen(true)
                        }}
                      />
                      {!ended && (
                        <IconButton size="sm" label="结束任务" icon={<XCircle size={14} />} onClick={() => setClosing(task)} />
                      )}
                      <IconButton size="sm" label="删除任务" icon={<Trash2 size={14} />} onClick={() => setDeleting(task)} />
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {query.data && query.data.page.total > 0 && (
        <Pagination page={page} pageSize={20} total={query.data.page.total} onChange={setPage} />
      )}

      <TaskForm
        open={formOpen}
        task={editing}
        onClose={() => setFormOpen(false)}
        onSaved={() => void qc.invalidateQueries({ queryKey: ['tasks'] })}
      />

      <ConfirmDialog
        open={Boolean(closing)}
        title="结束收集任务？"
        description={
          <>
            结束后 <strong>{closing?.title}</strong> 的参与成员将无法继续上传文件，已上传文件与统计结果保留。该操作可随时通过重新发布任务恢复。
          </>
        }
        confirmText="结束任务"
        danger
        loading={closeTask.isPending}
        onCancel={() => setClosing(null)}
        onConfirm={() => closing && closeTask.mutate(closing.id)}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除收集任务？"
        description={
          <>
            任务将被归档，其下所有文件会转入回收站。归档后任务不再出现在列表与成员工作台。
          </>
        }
        confirmText="删除任务"
        requireText="删除任务"
        danger
        loading={deleteTask.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && deleteTask.mutate(deleting.id)}
      />
    </>
  )
}
