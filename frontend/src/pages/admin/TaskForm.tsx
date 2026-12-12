import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { BadgeCheck, Building2, GraduationCap, Search, UserCheck, Users, X } from 'lucide-react'
import { api } from '@/lib/api'
import { fromLocalInput, toLocalInput } from '@/lib/format'
import { toast } from '@/stores/ui'
import { Modal } from '@/components/Modal'
import { Button } from '@/components/Button'
import { Checkbox, TextField } from '@/components/Field'
import { DatePicker } from '@/components/DatePicker'
import { cx } from '@/lib/cx'
import type { ClassRow, ParticipantMember, ParticipantOptions, Task, TaskTargetScope } from '@/lib/types'
import ui from '@/components/ui.module.css'
import styles from './TaskForm.module.css'

const SAFE_EXTENSIONS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'zip', 'rar', '7z']

/** 参与成员的四个可选来源：可任意组合，最终取并集去重。 */
type Source = 'grades' | 'classes' | 'identities' | 'members'

interface Props {
  open: boolean
  task?: Task | null
  onClose: () => void
  onSaved?: (task: Task) => void
}

const SOURCE_META: { value: Source; label: string; icon: typeof Users; hint: string }[] = [
  { value: 'grades', label: '按年级', icon: GraduationCap, hint: '整年级纳入，适用于全年级统一收集' },
  { value: 'classes', label: '按班级', icon: Building2, hint: '可跨年级勾选多个班级' },
  { value: 'identities', label: '按身份', icon: BadgeCheck, hint: '如 团员 / 入团积极分子，按身份圈定人员' },
  { value: 'members', label: '按成员', icon: UserCheck, hint: '精确指定到具体团支书账号' },
]

export function TaskForm({ open, task, onClose, onSaved }: Props) {
  const editing = Boolean(task)
  const [title, setTitle] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [exts, setExts] = useState<string[]>([])

  // 四类来源各自的已选集合，互不覆盖，保存时一并提交后由后端取并集。
  const [grades, setGrades] = useState<string[]>([])
  const [classes, setClasses] = useState<string[]>([])
  const [identityIds, setIdentityIds] = useState<string[]>([])
  const [userIds, setUserIds] = useState<string[]>([])
  // 历史任务可能带有已下线的「身份组」范围，只做只读回显与移除，不再作为发布入口。
  const [legacyGroupIds, setLegacyGroupIds] = useState<string[]>([])
  const [legacyGroupLabels, setLegacyGroupLabels] = useState<string[]>([])

  const [source, setSource] = useState<Source>('classes')
  const [keyword, setKeyword] = useState('')
  const [error, setError] = useState('')

  const optionsQuery = useQuery({
    queryKey: ['identity-options'],
    queryFn: () => api<ParticipantOptions>('/api/identity-types/options'),
    enabled: open,
  })
  const options = optionsQuery.data

  const accountsQuery = useQuery({
    queryKey: ['secretaries', keyword],
    queryFn: () =>
      api<{ items: { id: string; student_no: string; name: string; grade: string; class_name: string }[] }>(
        `/api/users?role=secretary&page_size=200&keyword=${encodeURIComponent(keyword)}`,
      ),
    enabled: open && source === 'members',
  })

  const classRows: ClassRow[] = options?.classes ?? []
  const allGrades = useMemo(() => options?.grades ?? [], [options])
  const identityTypes = options?.identity_types ?? []

  const grouped = useMemo(() => {
    const map = new Map<string, ClassRow[]>()
    classRows.forEach((c) => {
      const list = map.get(c.grade) ?? []
      list.push(c)
      map.set(c.grade, list)
    })
    return Array.from(map.entries())
  }, [classRows])

  // ---------- 参与范围展开（真实计算成员，而不是只显示标签）----------
  // 选择变化后稍作防抖，交给后端按「年级 ∪ 班级 ∪ 身份 ∪ 成员 ∪ 历史身份组」合并去重。
  const scopeBody = useMemo(
    () => ({
      grades,
      classes,
      identity_type_ids: identityIds,
      user_ids: userIds,
      identity_group_ids: legacyGroupIds,
    }),
    [grades, classes, identityIds, userIds, legacyGroupIds],
  )
  const [previewBody, setPreviewBody] = useState<typeof scopeBody | null>(null)
  useEffect(() => {
    if (!open) return
    const empty =
      scopeBody.grades.length === 0 &&
      scopeBody.classes.length === 0 &&
      scopeBody.identity_type_ids.length === 0 &&
      scopeBody.user_ids.length === 0 &&
      scopeBody.identity_group_ids.length === 0
    if (empty) {
      setPreviewBody(null)
      return
    }
    const timer = window.setTimeout(() => setPreviewBody(scopeBody), 220)
    return () => window.clearTimeout(timer)
  }, [open, scopeBody])

  const previewQuery = useQuery({
    queryKey: ['task-participants-preview', previewBody],
    queryFn: () =>
      api<{ items: ParticipantMember[]; total: number; notice?: string }>('/api/tasks/participants/preview', {
        method: 'POST',
        body: previewBody,
      }),
    enabled: open && previewBody !== null,
  })
  const previewMembers = previewQuery.data?.items ?? []
  const previewTotal = previewQuery.data?.total ?? 0

  const identityName = (id: string) => identityTypes.find((t) => t.id === id)?.name ?? '未知身份'

  const selectedCount = grades.length + classes.length + identityIds.length + userIds.length + legacyGroupIds.length

  // ---------- 打开时同步表单 ----------
  useEffect(() => {
    if (!open) return
    setError('')
    if (task) {
      setTitle(task.title)
      setStart(toLocalInput(task.start_time))
      setEnd(toLocalInput(task.end_time))
      setExts(task.allowed_extensions ?? [])
      const scope: TaskTargetScope = task.target_scope ?? {}
      setGrades(scope.grades ?? [])
      setClasses(scope.classes ?? [])
      setIdentityIds(scope.identity_type_ids ?? [])
      setUserIds(scope.user_ids ?? [])
      setLegacyGroupIds(scope.identity_group_ids ?? [])
      setLegacyGroupLabels(scope.identity_group_labels ?? [])
      // 默认停在最常用的来源；旧任务若只有身份组范围则不需要切换。
      setSource(
        (scope.user_ids?.length && 'members') ||
          (scope.identity_type_ids?.length && 'identities') ||
          (scope.classes?.length && 'classes') ||
          'grades',
      )
    } else {
      setTitle('')
      const now = new Date()
      const later = new Date(now.getTime() + 7 * 86400000)
      setStart(toLocalInput(now.toISOString()))
      setEnd(toLocalInput(later.toISOString()))
      setExts(['pdf', 'docx', 'jpg', 'png'])
      setGrades([])
      setClasses([])
      setIdentityIds([])
      setUserIds([])
      setLegacyGroupIds([])
      setLegacyGroupLabels([])
      setKeyword('')
      setSource('classes')
    }
  }, [open, task])

  const save = useMutation({
    mutationFn: async () => {
      const payload: Record<string, unknown> = {
        title,
        start_time: fromLocalInput(start),
        end_time: fromLocalInput(end),
        allowed_extensions: exts,
        // 四类条件同时提交，后端按并集展开并按 user_id 去重。
        grades,
        classes,
        identity_type_ids: identityIds,
        user_ids: userIds,
      }
      if (legacyGroupIds.length > 0) payload.identity_group_ids = legacyGroupIds
      const res = await api<{ task: Task }>(editing ? `/api/tasks/${task!.id}` : '/api/tasks', {
        method: editing ? 'PATCH' : 'POST',
        body: payload,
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

  const clearAll = () => {
    setGrades([])
    setClasses([])
    setIdentityIds([])
    setUserIds([])
    setLegacyGroupIds([])
    setLegacyGroupLabels([])
  }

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
    if (selectedCount === 0) {
      setError('请至少选择一种参与范围：年级、班级、身份或具体成员')
      return
    }
    if (previewQuery.isSuccess && previewTotal === 0) {
      setError(previewQuery.data?.notice || '所选范围没有匹配到任何团支书账号，请调整选择')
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
          <div className={ui.label} style={{ marginBottom: 8 }}>参与成员（四种方式可任意组合，结果自动合并去重）</div>
          <div className={styles.sourceSwitch}>
            {SOURCE_META.map((meta) => {
              const Icon = meta.icon
              const count =
                meta.value === 'grades'
                  ? grades.length
                  : meta.value === 'classes'
                    ? classes.length
                    : meta.value === 'identities'
                      ? identityIds.length
                      : userIds.length
              return (
                <button
                  key={meta.value}
                  type="button"
                  className={cx(styles.sourceBtn, source === meta.value && styles.sourceBtnActive)}
                  onClick={() => setSource(meta.value)}
                >
                  <Icon size={13} />
                  {meta.label}
                  {count > 0 && <span className={styles.sourceCount}>{count}</span>}
                </button>
              )
            })}
          </div>
          <div className={ui.hint} style={{ marginBottom: 10 }}>
            {SOURCE_META.find((m) => m.value === source)?.hint}
          </div>

          {(source === 'grades' || source === 'classes') && (
            <div className={styles.scopeBox}>
              <div className={styles.scopeTitle}>年级</div>
              <div className={styles.chips}>
                {allGrades.map((g) => (
                  <button
                    key={g}
                    type="button"
                    className={cx(styles.chip, styles.scopeChip, grades.includes(g) && styles.chipActive)}
                    onClick={() => setGrades(toggle(grades, g))}
                  >
                    {g}
                  </button>
                ))}
                {allGrades.length === 0 && <span className={ui.muted}>暂无团支书账号，请先在账号管理中创建</span>}
              </div>
              {source === 'classes' && (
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

          {source === 'identities' && (
            <div className={styles.scopeBox}>
              <div className={styles.scopeTitle}>按身份圈定人员</div>
              <div className={styles.chips}>
                {identityTypes.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={cx(styles.chip, styles.scopeChip, identityIds.includes(t.id) && styles.chipActive)}
                    onClick={() => setIdentityIds(toggle(identityIds, t.id))}
                  >
                    {t.name}
                    <span className={styles.chipMeta}>{t.member_count ?? 0}</span>
                  </button>
                ))}
                {identityTypes.length === 0 && <span className={ui.muted}>暂无身份数据</span>}
              </div>
              <div className={ui.hint} style={{ marginTop: 10 }}>
                数字为该身份下在册团支书账号数量；选中后与年级 / 班级 / 成员条件取并集。
              </div>
            </div>
          )}

          {source === 'members' && (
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
                    label={`${u.grade}${u.class_name} · ${u.name || '—'} (${u.student_no})`}
                  />
                ))}
                {accountsQuery.isLoading && <span className={ui.muted}>加载中…</span>}
                {!accountsQuery.isLoading && (accountsQuery.data?.items ?? []).length === 0 && (
                  <span className={ui.muted}>没有匹配的团支书账号</span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* ---------- 已选范围：分组展示 + 单项移除 + 一键清空 ---------- */}
        <div className={styles.selectedBar}>
          <span className={styles.selectedTitle}>
            <Users size={13} /> 已选范围 {selectedCount} 项
            {previewTotal > 0 ? ` · 展开后覆盖 ${previewTotal} 个账号` : ''}
          </span>
          <div className={styles.selectedChips}>
            {selectedCount === 0 && <span className={ui.muted}>尚未选择，请在上方按年级 / 班级 / 身份 / 成员选择</span>}
            {grades.map((g) => (
              <span className={styles.selectedChip} key={`grade-${g}`}>
                <span className={styles.chipTag}>年级</span>
                {g}
                <button type="button" aria-label={`移除 ${g}`} onClick={() => setGrades((prev) => prev.filter((x) => x !== g))}>
                  <X size={12} />
                </button>
              </span>
            ))}
            {classes.map((c) => (
              <span className={styles.selectedChip} key={`class-${c}`}>
                <span className={styles.chipTag}>班级</span>
                {c}
                <button type="button" aria-label={`移除 ${c}`} onClick={() => setClasses((prev) => prev.filter((x) => x !== c))}>
                  <X size={12} />
                </button>
              </span>
            ))}
            {identityIds.map((id) => (
              <span className={styles.selectedChip} key={`identity-${id}`}>
                <span className={styles.chipTag}>身份</span>
                {identityName(id)}
                <button type="button" aria-label={`移除 ${identityName(id)}`} onClick={() => setIdentityIds((prev) => prev.filter((x) => x !== id))}>
                  <X size={12} />
                </button>
              </span>
            ))}
            {userIds.map((id) => {
              const member = previewMembers.find((m) => m.id === id)
              const fallback = accountsQuery.data?.items.find((u) => u.id === id)
              const label = member
                ? `${member.name || '—'}(${member.student_no})`
                : fallback
                  ? `${fallback.name || '—'}(${fallback.student_no})`
                  : id.slice(0, 8)
              return (
                <span className={styles.selectedChip} key={`user-${id}`}>
                  <span className={styles.chipTag}>成员</span>
                  {label}
                  <button type="button" aria-label={`移除 ${label}`} onClick={() => setUserIds((prev) => prev.filter((x) => x !== id))}>
                    <X size={12} />
                  </button>
                </span>
              )
            })}
            {legacyGroupIds.map((id, i) => (
              <span className={styles.selectedChip} key={`group-${id}`}>
                <span className={styles.chipTag}>历史身份组</span>
                {legacyGroupLabels[i] || id.slice(0, 8)}
                <button
                  type="button"
                  aria-label={`移除 ${legacyGroupLabels[i] || id}`}
                  onClick={() => {
                    setLegacyGroupIds((prev) => prev.filter((x) => x !== id))
                    setLegacyGroupLabels((prev) => prev.filter((_, idx) => idx !== i))
                  }}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
          {selectedCount > 0 && (
            <button type="button" className={styles.clearSelected} onClick={clearAll}>
              清空全部
            </button>
          )}
        </div>

        {/* ---------- 展开结果预览：验证「选了就生效」 ---------- */}
        {selectedCount > 0 && (
          <div className={styles.previewBox}>
            <div className={styles.previewHead}>
              <span>
                展开结果：{previewQuery.isFetching ? '计算中…' : `${previewTotal} 个班级/账号`}
              </span>
              {previewQuery.data?.notice && <span className={styles.previewWarn}>{previewQuery.data.notice}</span>}
            </div>
            {previewTotal > 0 && (
              <div className={styles.previewList}>
                {previewMembers.slice(0, 120).map((m) => (
                  <span className={styles.previewItem} key={m.id}>
                    {m.grade}
                    {m.class_name} · {m.name || '—'}
                  </span>
                ))}
                {previewTotal > 120 && <span className={ui.muted}>还有 {previewTotal - 120} 个…</span>}
              </div>
            )}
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
