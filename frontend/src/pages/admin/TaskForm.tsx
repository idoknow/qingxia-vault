import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { api } from '@/lib/api'
import { fromLocalInput, toLocalInput } from '@/lib/format'
import { toast } from '@/stores/ui'
import { Modal } from '@/components/Modal'
import { Button } from '@/components/Button'
import { Checkbox, TextField } from '@/components/Field'
import { DatePicker } from '@/components/DatePicker'
import { Segmented } from '@/components/Segmented'
import { cx } from '@/lib/cx'
import type { ClassRow, Task } from '@/lib/types'
import ui from '@/components/ui.module.css'
import styles from './TaskForm.module.css'

const SAFE_EXTENSIONS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'zip', 'rar', '7z']

type ScopeMode = 'grades' | 'classes' | 'accounts'

interface Props {
  open: boolean
  task?: Task | null
  onClose: () => void
  onSaved?: (task: Task) => void
}

export function TaskForm({ open, task, onClose, onSaved }: Props) {
  const editing = Boolean(task)
  const [title, setTitle] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [exts, setExts] = useState<string[]>([])
  const [mode, setMode] = useState<ScopeMode>('classes')
  const [grades, setGrades] = useState<string[]>([])
  const [classes, setClasses] = useState<string[]>([])
  const [userIds, setUserIds] = useState<string[]>([])
  const [keyword, setKeyword] = useState('')
  const [error, setError] = useState('')

  const classesQuery = useQuery({ queryKey: ['classes'], queryFn: () => api<{ items: ClassRow[] }>('/api/users/classes') })
  const accountsQuery = useQuery({
    queryKey: ['secretaries', keyword],
    queryFn: () => api<{ items: { id: string; student_no: string; name: string; grade: string; class_name: string }[] }>(
      `/api/users?role=secretary&page_size=200&keyword=${encodeURIComponent(keyword)}`,
    ),
    enabled: open && mode === 'accounts',
  })

  useEffect(() => {
    if (!open) return
    setError('')
    if (task) {
      setTitle(task.title)
      setStart(toLocalInput(task.start_time))
      setEnd(toLocalInput(task.end_time))
      setExts(task.allowed_extensions ?? [])
      const scope = (task.target_scope ?? {}) as { grades?: string[]; classes?: string[]; user_ids?: string[] }
      if (scope.user_ids?.length) {
        setMode('accounts')
        setUserIds(scope.user_ids)
      } else if (scope.classes?.length) {
        setMode('classes')
        setClasses(scope.classes)
      } else if (scope.grades?.length) {
        setMode('grades')
        setGrades(scope.grades)
      }
    } else {
      setTitle('')
      const now = new Date()
      const later = new Date(now.getTime() + 7 * 86400000)
      setStart(toLocalInput(now.toISOString()))
      setEnd(toLocalInput(later.toISOString()))
      setExts(['pdf', 'docx', 'jpg', 'png'])
      setGrades([])
      setClasses([])
      setUserIds([])
      setMode('classes')
    }
  }, [open, task])

  const classRows = classesQuery.data?.items ?? []
  const allGrades = useMemo(() => Array.from(new Set(classRows.map((c) => c.grade))).sort().reverse(), [classRows])
  const filteredClasses = useMemo(
    () => classRows.filter((c) => grades.length === 0 || grades.includes(c.grade)),
    [classRows, grades],
  )
  const grouped = useMemo(() => {
    const map = new Map<string, ClassRow[]>()
    filteredClasses.forEach((c) => {
      const list = map.get(c.grade) ?? []
      list.push(c)
      map.set(c.grade, list)
    })
    return Array.from(map.entries())
  }, [filteredClasses])

  const save = useMutation({
    mutationFn: async () => {
      const payload: Record<string, unknown> = {
        title,
        start_time: fromLocalInput(start),
        end_time: fromLocalInput(end),
        allowed_extensions: exts,
      }
      if (mode === 'grades') payload.grades = grades
      if (mode === 'classes') payload.classes = classes
      if (mode === 'accounts') payload.user_ids = userIds
      const res = await api<{ task: Task }>(editing ? `/api/tasks/${task!.id}` : '/api/tasks', {
        method: editing ? 'PATCH' : 'POST',
        body: editing ? { title, start_time: payload.start_time, end_time: payload.end_time, allowed_extensions: exts, ...(mode === 'grades' ? { grades } : mode === 'classes' ? { classes } : { user_ids: userIds }) } : payload,
      })
      return res.task
    },
    onSuccess: (saved) => {
      toast.success(editing ? '任务已更新' : '任务已发布')
      onSaved?.(saved)
      onClose()
    },
    onError: (err) => setError(err instanceof Error ? err.message : '保存失败'),
  })

  const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value])

  const submit = () => {
    setError('')
    if (!title.trim()) {
      setError('请输入任务名称')
      return
    }
    if (!start || !end || new Date(end) <= new Date(start)) {
      setError('截止时间必须晚于开始时间')
      return
    }
    if (mode === 'grades' && grades.length === 0) {
      setError('请选择参与年级')
      return
    }
    if (mode === 'classes' && classes.length === 0) {
      setError('请选择参与班级')
      return
    }
    if (mode === 'accounts' && userIds.length === 0) {
      setError('请选择参与账号')
      return
    }
    save.mutate()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={editing ? '编辑收集任务' : '发布收集任务'}
      description="任务创建后自动建立存储目录与班级文件夹；已上传文件不受范围调整影响。"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button variant="primary" loading={save.isPending} onClick={submit}>{editing ? '保存修改' : '发布任务'}</Button>
        </>
      }
    >
      <div className={styles.form}>
        <div className={ui.grid2}>
          <TextField label="任务名称" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="如：2026年秋季入团申请书收集" />
          <div />
          <label className={ui.field}>
            <span className={`${ui.label} ${ui.required}`}>开始时间</span>
            <DatePicker withTime value={start} onChange={setStart} ariaLabel="开始时间" placeholder="选择开始时间" allowClear={false} showNow />
          </label>
          <label className={ui.field}>
            <span className={`${ui.label} ${ui.required}`}>截止时间</span>
            <DatePicker withTime value={end} onChange={setEnd} ariaLabel="截止时间" placeholder="选择截止时间" allowClear={false} />
          </label>
        </div>

        <div>
          <div className={ui.label} style={{ marginBottom: 8 }}>允许上传的格式（留空则使用系统全局安全白名单）</div>
          <div className={styles.chips}>
            {SAFE_EXTENSIONS.map((ext) => (
              <button
                key={ext}
                type="button"
                className={cx(styles.chip, exts.includes(ext) && styles.chipActive)}
                onClick={() => setExts(toggle(exts, ext))}
              >
                .{ext}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className={ui.label} style={{ marginBottom: 8 }}>参与成员</div>
          <Segmented<ScopeMode>
            value={mode}
            onChange={setMode}
            options={[
              { value: 'grades', label: '按年级全选' },
              { value: 'classes', label: '按班级多选' },
              { value: 'accounts', label: '指定账号' },
            ]}
          />
        </div>

        {mode !== 'accounts' && (
          <div className={styles.scopeBox}>
            <div className={styles.scopeTitle}>年级</div>
            <div className={styles.chips}>
              {allGrades.map((g) => (
                <button key={g} type="button" className={cx(styles.chip, styles.scopeChip, grades.includes(g) && styles.chipActive)} onClick={() => setGrades(toggle(grades, g))}>
                  {g}
                </button>
              ))}
              {allGrades.length === 0 && <span className={ui.muted}>暂无团支书账号，请先在账号管理中创建</span>}
            </div>
            {mode === 'classes' && (
              <>
                <div className={styles.scopeTitle} style={{ marginTop: 14 }}>班级</div>
                {grouped.map(([grade, list]) => (
                  <div key={grade} className={styles.gradeGroup}>
                    <div className={styles.gradeLabel}>{grade}</div>
                    <div className={styles.chips}>
                      {list.map((c) => {
                        const key = `${c.grade}${c.class_name}`
                        return (
                          <button
                            key={key}
                            type="button"
                            className={cx(styles.chip, styles.scopeChip, classes.includes(key) && styles.chipActive)}
                            onClick={() => setClasses(toggle(classes, key))}
                          >
                            {c.class_name}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
                {grouped.length === 0 && <div className={ui.muted}>暂无班级</div>}
              </>
            )}
          </div>
        )}

        {mode === 'accounts' && (
          <div className={styles.scopeBox}>
            <div className={ui.inputWrap} style={{ marginBottom: 10 }}>
              <input className={ui.input} placeholder="搜索姓名或学号" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
              <span className={ui.adornment}><Search size={15} /></span>
            </div>
            <div className={styles.accountList}>
              {(accountsQuery.data?.items ?? []).map((u) => (
                <Checkbox
                  key={u.id}
                  checked={userIds.includes(u.id)}
                  onChange={() => setUserIds(toggle(userIds, u.id))}
                  label={`${u.grade}${u.class_name} · ${u.name} (${u.student_no})`}
                />
              ))}
              {accountsQuery.isLoading && <span className={ui.muted}>加载中…</span>}
            </div>
          </div>
        )}

        {error && <div className={ui.error}>{error}</div>}
        {editing && (
          <div className={ui.hint}>
            修改参与范围只会追加新的班级与账号；如需移除，请在任务详情中单独退回或删除对应文件。
          </div>
        )}
      </div>
    </Modal>
  )
}
