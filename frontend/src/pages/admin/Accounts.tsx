import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as XLSX from 'xlsx'
import { Ban, Clipboard, Copy, Download, KeyRound, Pencil, Search, ShieldCheck, Trash2, Upload, UserPlus, Users } from 'lucide-react'
import { api } from '@/lib/api'
import { gradeOptions, ROLE_LABEL } from '@/lib/format'
import { toast } from '@/stores/ui'
import { Button, IconButton } from '@/components/Button'
import { PageHeader, Pagination, EmptyState, Pill, Spinner } from '@/components/Common'
import { Modal } from '@/components/Modal'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Checkbox, SelectField, TextField, TextareaField } from '@/components/Field'
import { Select } from '@/components/Select'
import { Segmented } from '@/components/Segmented'
import { useAuth } from '@/stores/auth'
import type { ClassRow, IdentityType, MatchRosterRow, PageMeta, User } from '@/lib/types'
import { cx } from '@/lib/cx'
import ui from '@/components/ui.module.css'
import styles from './Accounts.module.css'

type RoleFilter = '' | 'secretary' | 'committee'

/** 身份与角色的匹配规则：团委账号只能使用「团委」身份，团支书账号可选 团支书 / 团员 / 入团积极分子。 */
function identityOptionsForRole(types: IdentityType[], role: 'secretary' | 'committee' | 'super_admin') {
  const isStaff = role === 'committee' || role === 'super_admin'
  const allowed = types.filter((t) => (isStaff ? t.code === 'committee' : t.code !== 'committee'))
  return allowed.map((t) => ({ value: t.id, label: t.name }))
}

/** 角色切换后，若当前身份不再适用则回落到该角色的默认身份。 */
function defaultIdentityId(types: IdentityType[], role: 'secretary' | 'committee' | 'super_admin') {
  const isStaff = role === 'committee' || role === 'super_admin'
  const code = isStaff ? 'committee' : 'secretary'
  return types.find((t) => t.code === code)?.id ?? ''
}

/** 身份下拉：一次性取回全部身份，再按当前角色收敛候选（切换角色不重新请求）。 */
function useIdentityOptions(role: 'secretary' | 'committee' | 'super_admin') {
  const query = useQuery({
    queryKey: ['identity-types'],
    queryFn: () => api<{ items: IdentityType[] }>('/api/identity-types'),
  })
  const types = query.data?.items ?? []
  return { types, options: identityOptionsForRole(types, role) }
}

interface Credential {
  student_no: string
  name?: string
  class_name?: string
  grade?: string
  initial_password: string
  id?: string
}

export function AccountsPage() {
  const qc = useQueryClient()
  const me = useAuth((s) => s.user)
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [role, setRole] = useState<RoleFilter>('')
  const [grade, setGrade] = useState('')
  const [status, setStatus] = useState('')
  const [identity, setIdentity] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [batchOpen, setBatchOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<User | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<User | null>(null)
  const [banTarget, setBanTarget] = useState<User | null>(null)
  const [banReason, setBanReason] = useState('')
  const [unbanTarget, setUnbanTarget] = useState<User | null>(null)
  const [resetTarget, setResetTarget] = useState<User | null>(null)
  const [credentials, setCredentials] = useState<Credential[] | null>(null)
  const [busy, setBusy] = useState(false)

  const query = useQuery({
    queryKey: ['users', page, keyword, role, grade, status, identity],
    queryFn: () =>
      api<{ items: User[]; page: PageMeta }>(
        `/api/users?page=${page}&page_size=20&keyword=${encodeURIComponent(keyword)}&role=${role}&grade=${encodeURIComponent(grade)}&status=${status}&identity_type_id=${identity}`,
      ),
  })
  const classesQuery = useQuery({ queryKey: ['classes'], queryFn: () => api<{ items: ClassRow[] }>('/api/users/classes') })
  const identityTypesQuery = useQuery({
    queryKey: ['identity-types'],
    queryFn: () => api<{ items: IdentityType[] }>('/api/identity-types'),
  })
  const identityTypes = identityTypesQuery.data?.items ?? []

  const items = query.data?.items ?? []
  const total = query.data?.page.total ?? 0
  const grades = Array.from(new Set((classesQuery.data?.items ?? []).map((c) => c.grade))).sort().reverse()

  const exportCredentials = (list: Credential[], filename: string) => {
    const ws = XLSX.utils.json_to_sheet(
      list.map((c) => ({
        年级: c.grade ?? '',
        班级: c.class_name ?? '',
        姓名: c.name ?? '',
        学号: c.student_no,
        初始密码: c.initial_password,
        提示: '首次登录必须修改密码',
      })),
    )
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, '初始密码分发清单')
    XLSX.writeFile(wb, filename)
  }

  const credentialText = (list: Credential[]) => {
    const now = new Date().toLocaleString('zh-CN', { hour12: false })
    const blocks = list.map((c, i) => {
      const klass = [c.grade ?? '', c.class_name ?? ''].filter(Boolean).join('') || '未分配班级'
      return [
        `【${i + 1}】${klass}`,
        `姓名：${c.name || '信息待补全'}`,
        `学号：${c.student_no}`,
        `初始密码：${c.initial_password}`,
      ].join('\n')
    })
    return [
      `青匣账号信息 · 共 ${list.length} 个 · ${now}`,
      '密码仅本次显示，首次登录必须修改密码。',
      '',
      ...blocks.flatMap((block, i) => (i === blocks.length - 1 ? [block] : [block, ''])),
    ].join('\n')
  }

  const credentialTable = (list: Credential[]) =>
    [
      ['年级', '班级', '姓名', '学号', '初始密码', '提示'].join('\t'),
      ...list.map((c) =>
        [c.grade ?? '', c.class_name ?? '', c.name ?? '', c.student_no, c.initial_password, '首次登录必须修改密码'].join('\t'),
      ),
    ].join('\n')

  const copyText = async (text: string, success: string) => {
    try {
      let copied = false
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(text)
          copied = true
        } catch {
          // 非 HTTPS 或权限受限时回退到传统复制方式
        }
      }
      if (!copied) {
        const textarea = document.createElement('textarea')
        textarea.value = text
        textarea.style.position = 'fixed'
        textarea.style.opacity = '0'
        document.body.appendChild(textarea)
        textarea.select()
        try {
          copied = document.execCommand('copy')
        } finally {
          document.body.removeChild(textarea)
        }
      }
      if (!copied) throw new Error('copy failed')
      toast.success(success)
    } catch {
      toast.error('复制失败，请检查浏览器剪贴板权限')
    }
  }

  const copyCredentials = (list: Credential[]) =>
    copyText(credentialText(list), `已复制 ${list.length} 个账号信息，可直接粘贴到聊天窗口分发`)

  const resetPassword = async () => {
    if (!resetTarget) return
    setBusy(true)
    try {
      const res = await api<{ initial_password: string }>(`/api/users/${resetTarget.id}/reset-password`, { method: 'POST' })
      setCredentials([
        {
          student_no: resetTarget.student_no,
          name: resetTarget.name,
          grade: resetTarget.grade,
          class_name: resetTarget.class_name,
          initial_password: res.initial_password,
          id: resetTarget.id,
        },
      ])
      setResetTarget(null)
      toast.success('初始密码已重置，该账号下次登录必须改密')
      void qc.invalidateQueries({ queryKey: ['users'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '重置失败')
    } finally {
      setBusy(false)
    }
  }

  const banUser = async () => {
    if (!banTarget || !banReason.trim()) return
    setBusy(true)
    try {
      await api(`/api/users/${banTarget.id}/ban`, { method: 'POST', body: { reason: banReason.trim() } })
      toast.success(`已封禁 ${banTarget.name || banTarget.student_no}`)
      setBanTarget(null)
      setBanReason('')
      void qc.invalidateQueries({ queryKey: ['users'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '封禁失败')
    } finally {
      setBusy(false)
    }
  }

  const unbanUser = async () => {
    if (!unbanTarget) return
    setBusy(true)
    try {
      await api(`/api/users/${unbanTarget.id}/unban`, { method: 'POST' })
      toast.success('已解除封禁')
      setUnbanTarget(null)
      void qc.invalidateQueries({ queryKey: ['users'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '解封失败')
    } finally {
      setBusy(false)
    }
  }

  const deleteUser = async () => {
    if (!deleteTarget) return
    setBusy(true)
    try {
      await api(`/api/users/${deleteTarget.id}`, { method: 'DELETE' })
      toast.success('账号已删除')
      setDeleteTarget(null)
      void qc.invalidateQueries({ queryKey: ['users'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title="账号管理"
        subtitle="团支书账号支持单个创建、班级框架批量生成与表格导入；初始密码仅展示一次，数据库仅保存 Argon2id 哈希"
        actions={
          <>
            <Button size="sm" variant="secondary" icon={<Upload size={14} />} onClick={() => setImportOpen(true)}>
              表格导入
            </Button>
            <Button size="sm" variant="secondary" icon={<Users size={14} />} onClick={() => setBatchOpen(true)}>
              批量生成班级
            </Button>
            <Button size="sm" variant="primary" icon={<UserPlus size={14} />} onClick={() => setCreateOpen(true)}>
              新建账号
            </Button>
          </>
        }
      />

      <div className={styles.toolbar}>
        <div className={styles.search}>
          <Search size={14} className={styles.searchIcon} />
          <input
            className={ui.input}
            style={{ height: 38 }}
            placeholder="搜索学号 / 姓名 / 班级"
            value={keyword}
            onChange={(e) => { setKeyword(e.target.value); setPage(1) }}
          />
        </div>
        <Segmented<RoleFilter>
          value={role}
          onChange={(v) => { setRole(v); setPage(1) }}
          options={[
            { value: '', label: '全部角色' },
            { value: 'secretary', label: '团支书' },
            { value: 'committee', label: '团委' },
          ]}
        />
        <Select
          className={styles.selectSmall}
          value={grade}
          onChange={(v) => { setGrade(v); setPage(1) }}
          ariaLabel="年级筛选"
          options={[{ value: '', label: '全部年级' }, ...grades.map((g) => ({ value: g, label: g }))]}
        />
        <Select
          className={styles.selectSmall}
          value={status}
          onChange={(v) => { setStatus(v); setPage(1) }}
          ariaLabel="状态筛选"
          options={[
            { value: '', label: '全部状态' },
            { value: 'active', label: '正常' },
            { value: 'disabled', label: '禁用' },
            { value: 'banned', label: '封禁' },
          ]}
        />
        <Select
          className={styles.selectSmall}
          value={identity}
          onChange={(v) => { setIdentity(v); setPage(1) }}
          ariaLabel="身份筛选"
          options={[
            { value: '', label: '全部身份' },
            ...identityTypes.map((t) => ({ value: t.id, label: t.name })),
            { value: 'none', label: '未设置身份' },
          ]}
        />
        <span className={ui.muted} style={{ fontSize: 12 }}>共 {total} 个账号</span>
      </div>

      {query.isLoading && <div style={{ padding: 60, display: 'grid', placeItems: 'center' }}><Spinner /></div>}
      {!query.isLoading && items.length === 0 && (
        <EmptyState icon={<Users size={26} strokeWidth={1.4} />} title="没有符合条件的账号" hint="可通过新建、批量生成或表格导入创建团支书账号。" />
      )}

      {items.length > 0 && (
        <>
          <div className={cx(ui.tableWrap, styles.userWrap)}>
            <table className={cx(ui.table, styles.userTable)}>
              <thead>
                <tr>
                  <th>学号</th>
                  <th>姓名</th>
                  <th>年级 / 班级</th>
                  <th>角色</th>
                  <th>身份</th>
                  <th>状态</th>
                  <th>密码状态</th>
                  <th style={{ textAlign: 'right' }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((u) => (
                  <tr key={u.id}>
                    <td className={ui.mono}>{u.student_no}</td>
                    <td>{u.name || '—'}</td>
                    <td>{u.role === 'secretary' ? `${u.grade}${u.class_name}` : '—'}</td>
                    <td><Pill tone={u.role === 'super_admin' ? 'dark' : 'default'}>{ROLE_LABEL[u.role]}</Pill></td>
                    <td>
                      {u.identity_name ? (
                        <Pill>{u.identity_name}</Pill>
                      ) : (
                        <span style={{ color: 'var(--color-text-muted)', fontSize: 12 }}>未设置</span>
                      )}
                    </td>
                    <td>
                      <Pill tone={u.status === 'active' ? 'default' : 'danger'}>
                        {u.status === 'active' ? '正常' : u.status === 'disabled' ? '禁用' : '封禁'}
                      </Pill>
                      {u.status === 'banned' && u.ban_reason && (
                        <div style={{ fontSize: 10.5, color: 'var(--color-status-danger)', marginTop: 4, maxWidth: 220 }} title={u.ban_reason}>
                          理由：{u.ban_reason}
                        </div>
                      )}
                    </td>
                    <td>
                      <span style={{ fontSize: 11.5, color: u.must_change_password ? 'var(--color-status-warning)' : 'var(--color-text-muted)' }}>
                        {u.must_change_password ? '待首次改密' : '已设置强密码'}
                      </span>
                    </td>
                    <td>
                      <div className={styles.rowActions}>
                        <IconButton size="sm" label="编辑" icon={<Pencil size={14} />} onClick={() => setEditTarget(u)} />
                        <IconButton size="sm" label="重置密码" icon={<KeyRound size={14} />} onClick={() => setResetTarget(u)} />
                        {u.role !== 'super_admin' && (me?.role === 'super_admin' || u.role !== 'committee') && (
                          u.status === 'banned' ? (
                            <IconButton size="sm" label="解封" icon={<ShieldCheck size={14} />} onClick={() => setUnbanTarget(u)} />
                          ) : (
                            <IconButton
                              size="sm"
                              label="封禁"
                              icon={<Ban size={14} />}
                              onClick={() => { setBanTarget(u); setBanReason('') }}
                            />
                          )
                        )}
                        {u.role !== 'super_admin' && (
                          <IconButton size="sm" label="删除" icon={<Trash2 size={14} />} onClick={() => setDeleteTarget(u)} />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {total > 20 && <Pagination page={page} pageSize={20} total={total} onChange={setPage} />}
        </>
      )}

      <CreateUserModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        allowCommittee={me?.role === 'super_admin'}
        grades={grades}
        onCreated={(list) => {
          setCredentials(list)
          setCreateOpen(false)
          void qc.invalidateQueries({ queryKey: ['users'] })
        }}
      />

      <BatchModal
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        grades={grades}
        onCreated={(list) => {
          setCredentials(list)
          setBatchOpen(false)
          void qc.invalidateQueries({ queryKey: ['users'] })
        }}
      />

      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onCreated={(list) => {
          setCredentials(list)
          setImportOpen(false)
          void qc.invalidateQueries({ queryKey: ['users'] })
          void qc.invalidateQueries({ queryKey: ['classes'] })
        }}
      />

      <EditUserModal
        user={editTarget}
        allowCommittee={me?.role === 'super_admin'}
        onClose={() => setEditTarget(null)}
        onSaved={() => {
          setEditTarget(null)
          void qc.invalidateQueries({ queryKey: ['users'] })
        }}
      />

      <Modal
        open={Boolean(credentials)}
        onClose={() => setCredentials(null)}
        wide
        title="初始密码分发清单"
        description="密码仅本次显示，请立即复制或导出并通过安全渠道分发。关闭后将无法再次查看明文。"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCredentials(null)}>关闭</Button>
            <Button variant="secondary" icon={<Copy size={14} />} onClick={() => void copyCredentials(credentials ?? [])}>
              复制账号文本
            </Button>
            <Button
              variant="secondary"
              icon={<Clipboard size={14} />}
              onClick={() => void copyText(credentialTable(credentials ?? []), `已复制 ${credentials?.length ?? 0} 行表格内容，可直接粘贴到 Excel`)}
            >
              复制表格
            </Button>
            <Button
              variant="primary"
              icon={<Download size={14} />}
              onClick={() => exportCredentials(credentials ?? [], `青匣_初始密码_${new Date().toISOString().slice(0, 10)}.xlsx`)}
            >
              导出 Excel
            </Button>
          </>
        }
      >
        <div className={styles.hintBox} style={{ marginBottom: 12 }}>
          数据库仅保存 Argon2id 哈希，系统无法找回这些密码。若清单遗失，请对相应账号执行“重置密码”。
        </div>
        <div className={cx(ui.tableWrap, styles.credWrap)}>
          <table className={cx(ui.table, styles.credTable)}>
            <thead>
              <tr>
                <th>学号</th>
                <th>姓名</th>
                <th>班级</th>
                <th>初始密码</th>
              </tr>
            </thead>
            <tbody>
              {(credentials ?? []).map((c) => (
                <tr key={c.student_no + c.initial_password}>
                  <td className={ui.mono}>{c.student_no}</td>
                  <td>{c.name || '—'}</td>
                  <td>{(c.grade ?? '') + (c.class_name ?? '') || '—'}</td>
                  <td><span className={styles.credential}>{c.initial_password}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Modal>

      <Modal
        open={Boolean(banTarget)}
        onClose={() => setBanTarget(null)}
        title="封禁账号"
        description={`封禁后 ${banTarget?.name || banTarget?.student_no || '该账号'} 将无法登录，填写的理由会直接展示给本人。`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setBanTarget(null)}>取消</Button>
            <Button variant="danger" loading={busy} disabled={!banReason.trim()} onClick={() => void banUser()}>
              确认封禁
            </Button>
          </>
        }
      >
        <TextareaField
          label="封禁理由"
          required
          value={banReason}
          onChange={(e) => setBanReason(e.target.value)}
          placeholder="例如：多次上传无关材料且拒不整改"
          hint="理由将出现在登录失败提示中，请填写清晰、客观的说明（最多 300 字）。"
          maxLength={300}
          autoFocus
        />
      </Modal>

      <ConfirmDialog
        open={Boolean(unbanTarget)}
        title="解除封禁？"
        description={
          <>
            将恢复 <strong>{unbanTarget?.name}（{unbanTarget?.student_no}）</strong> 的登录权限，并清除原封禁理由。
          </>
        }
        confirmText="确认解封"
        loading={busy}
        onCancel={() => setUnbanTarget(null)}
        onConfirm={() => void unbanUser()}
      />

      <ConfirmDialog
        open={Boolean(resetTarget)}
        title="重置初始密码？"
        description={
          <>
            将为 <strong>{resetTarget?.name}（{resetTarget?.student_no}）</strong> 生成新的随机初始密码，并把状态重置为“首次登录必须改密”。原密码立即失效。
          </>
        }
        confirmText="重置密码"
        loading={busy}
        onCancel={() => setResetTarget(null)}
        onConfirm={() => void resetPassword()}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除账号？"
        description={
          <>
            将删除 <strong>{deleteTarget?.name}（{deleteTarget?.student_no}）</strong> 的账号。该账号在任务中的提交记录会一并移除，已上传文件保留但上传者信息置空。
          </>
        }
        confirmText="删除账号"
        requireText="删除账号"
        loading={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void deleteUser()}
      />
    </>
  )
}

function CreateUserModal({
  open,
  onClose,
  onCreated,
  allowCommittee,
  grades,
}: {
  open: boolean
  onClose: () => void
  onCreated: (list: Credential[]) => void
  allowCommittee: boolean
  grades: string[]
}) {
  const [studentNo, setStudentNo] = useState('')
  const [name, setName] = useState('')
  const [grade, setGrade] = useState(grades[0] ?? gradeOptions()[1])
  const [className, setClassName] = useState('')
  const [role, setRole] = useState<'secretary' | 'committee'>('secretary')
  const [identityId, setIdentityId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { types: allTypes, options: identityOptions } = useIdentityOptions(role)

  // 身份数据加载完成后，若尚未选择则落到当前角色的默认身份（团支书 / 团委）。
  useEffect(() => {
    if (!open || identityId || allTypes.length === 0) return
    setIdentityId(defaultIdentityId(allTypes, role))
  }, [open, identityId, allTypes, role])

  // 切换角色时把不匹配的身份换成该角色的默认身份，避免提交非法组合。
  const changeRole = (next: 'secretary' | 'committee') => {
    setRole(next)
    const allowed = identityOptionsForRole(allTypes, next)
    if (!allowed.some((o) => o.value === identityId)) {
      setIdentityId(defaultIdentityId(allTypes, next))
    }
  }

  const submit = async () => {
    setError('')
    setBusy(true)
    try {
      const res = await api<{ user: User; initial_password: string }>('/api/users', {
        method: 'POST',
        body: { student_no: studentNo, name, grade, class_name: className, role, identity_type_id: identityId },
      })
      onCreated([{ ...res.user, initial_password: res.initial_password }])
      toast.success('账号已创建')
      setStudentNo('')
      setName('')
      setClassName('')
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="新建账号"
      description="初始密码将在创建后一次性展示，支持导出 Excel 分发清单。"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>创建并生成密码</Button>
        </>
      }
    >
      <div className={ui.vstack}>
        <div className={ui.grid2}>
          <TextField label="学号" required value={studentNo} onChange={(e) => setStudentNo(e.target.value)} placeholder="唯一登录凭证" />
          <TextField label="姓名" value={name} onChange={(e) => setName(e.target.value)} />
          <TextField label="年级" required value={grade} onChange={(e) => setGrade(e.target.value)} placeholder="2026级" hint="必须为“入学年份+级”格式" />
          <TextField label="班级" required value={className} onChange={(e) => setClassName(e.target.value)} placeholder="如 3班" />
        </div>
        <div className={ui.grid2}>
          <SelectField
            label="角色"
            value={role}
            onChange={(v) => changeRole(v as 'secretary' | 'committee')}
            options={[
              { value: 'secretary', label: '团支书' },
              ...(allowCommittee ? [{ value: 'committee', label: '团委' }] : []),
            ]}
          />
          <SelectField
            label="身份"
            value={identityId}
            onChange={setIdentityId}
            placeholder="选择身份"
            options={identityOptions}
            hint="团支书可选 团支书 / 团员 / 入团积极分子；身份用于人员筛选与任务范围"
          />
        </div>
        {error && <div className={ui.error}>{error}</div>}
      </div>
    </Modal>
  )
}

function BatchModal({ open, onClose, onCreated, grades }: { open: boolean; onClose: () => void; onCreated: (list: Credential[]) => void; grades: string[] }) {
  const [grade, setGrade] = useState(grades[0] ?? gradeOptions()[1])
  const [from, setFrom] = useState(1)
  const [to, setTo] = useState(20)
  const [prefix, setPrefix] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    setError('')
    setBusy(true)
    try {
      const res = await api<{ items: { student_no: string; class_name: string; initial_password: string; id: string }[]; count: number }>('/api/users/batch', {
        method: 'POST',
        body: { grade, class_from: from, class_to: to, name_prefix: prefix },
      })
      if (res.count === 0) {
        setError('所选班级均已存在团支书账号，未创建新账号')
        return
      }
      onCreated(res.items.map((i) => ({ ...i, grade, name: prefix || '信息待补全' })))
      toast.success(`已生成 ${res.count} 个班级账号`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '批量创建失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="批量生成班级账号"
      description="按“年级 + 班级区间”一键生成班级账号框架，学号自动生成，姓名标记为“信息待补全”，可后续在账号列表补充。"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>批量生成</Button>
        </>
      }
    >
      <div className={ui.vstack}>
        <div className={ui.grid2}>
          <TextField label="年级" required value={grade} onChange={(e) => setGrade(e.target.value)} placeholder="2026级" />
          <TextField label="姓名占位" value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="信息待补全" />
          <TextField label="起始班级号" type="number" value={from} onChange={(e) => setFrom(Number(e.target.value))} />
          <TextField label="结束班级号" type="number" value={to} onChange={(e) => setTo(Number(e.target.value))} />
        </div>
        <div className={styles.hintBox}>
          将为 {grade} {from}班 ~ {to}班 生成 <strong>{Math.max(0, to - from + 1)}</strong> 个团支书账号，每个账号附带独立随机初始密码。
          已存在团支书的班级会自动跳过。
        </div>
        {error && <div className={ui.error}>{error}</div>}
      </div>
    </Modal>
  )
}

function ImportModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (list: Credential[]) => void }) {
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [rows, setRows] = useState<MatchRosterRow[]>([])
  const [defaultGrade, setDefaultGrade] = useState('')
  const [allowIncomplete, setAllowIncomplete] = useState(true)
  const [fileName, setFileName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const preview = async (file: File) => {
    setError('')
    setBusy(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await api<{ rows: MatchRosterRow[]; missing_count: number }>('/api/users/import/preview', { method: 'POST', formData: fd })
      setRows(res.rows)
      setFileName(file.name)
      if (res.missing_count > 0) {
        toast.info(`检测到 ${res.missing_count} 行信息缺失，已高亮标记，可直接在表格中补充`)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '解析失败')
    } finally {
      setBusy(false)
    }
  }

  const commit = async () => {
    setBusy(true)
    setError('')
    try {
      const res = await api<{ items: Credential[]; count: number; failed: { row: string; error: string }[] }>('/api/users/import/commit', {
        method: 'POST',
        body: { rows, allow_incomplete: allowIncomplete, default_grade: defaultGrade },
      })
      if (res.count === 0) {
        setError('没有成功创建任何账号，请检查学号是否重复或字段格式')
        return
      }
      onCreated(res.items)
      toast.success(`成功创建 ${res.count} 个账号${res.failed.length ? `，${res.failed.length} 行失败` : ''}`)
      setRows([])
      setFileName('')
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入失败')
    } finally {
      setBusy(false)
    }
  }

  const updateRow = (index: number, key: keyof MatchRosterRow, value: string) => {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, [key]: value, missing: r.missing?.filter((m) => m !== key) } : r)))
  }

  const missingCount = rows.filter((r) => (r.missing?.length ?? 0) > 0).length

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title="表格导入团支书账号"
      description="支持 .xlsx / .csv，自动识别表头（学号、姓名、年级、班级）；缺漏字段会在预览表高亮，可直接补充或勾选“信息待补全”先行建号。"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button variant="primary" loading={busy} disabled={rows.length === 0} onClick={() => void commit()}>
            确认生成 {rows.length > 0 ? `(${rows.length})` : ''}
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void preview(f)
            e.target.value = ''
          }}
        />
        <Button size="sm" variant="secondary" icon={<Upload size={14} />} onClick={() => fileRef.current?.click()}>
          选择表格
        </Button>
        <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>{fileName || '尚未选择文件'}</span>
        {rows.length > 0 && <Pill tone="warn">{missingCount} 行缺漏</Pill>}
      </div>

      {rows.length > 0 && (
        <>
          <div className={styles.importSummary}>
            <span>共 {rows.length} 行</span>
            <span className={missingCount ? styles.warn : undefined}>缺漏 {missingCount} 行</span>
            <span>重复学号 {rows.filter((r) => r.duplicate).length} 行</span>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
            <TextField
              label="缺失年级一键填充"
              value={defaultGrade}
              onChange={(e) => setDefaultGrade(e.target.value)}
              placeholder="2026级"
              style={{ width: 200 }}
            />
            <Checkbox label="信息不全时先行建号（标记待补全）" checked={allowIncomplete} onChange={setAllowIncomplete} />
          </div>
          <div className={styles.importTable}>
            <div className={cx(styles.importRow, styles.importHead)}>
              <span>#</span>
              <span>学号</span>
              <span>姓名</span>
              <span>年级</span>
              <span>班级</span>
              <span>提示</span>
            </div>
            {rows.map((r, i) => (
              <div className={styles.importRow} key={i}>
                <span className={styles.rowIndex}>{i + 1}</span>
                <input
                  className={cx(styles.cell, r.missing?.includes('student_no') && styles.cellMissing)}
                  value={r.student_no}
                  onChange={(e) => updateRow(i, 'student_no', e.target.value)}
                  placeholder="学号"
                  aria-label="学号"
                />
                <input
                  className={cx(styles.cell, r.missing?.includes('name') && styles.cellMissing)}
                  value={r.name}
                  onChange={(e) => updateRow(i, 'name', e.target.value)}
                  placeholder="姓名"
                  aria-label="姓名"
                />
                <input
                  className={cx(styles.cell, r.missing?.includes('grade') && styles.cellMissing)}
                  value={r.grade}
                  onChange={(e) => updateRow(i, 'grade', e.target.value)}
                  placeholder="年级 2026级"
                  aria-label="年级"
                />
                <input
                  className={cx(styles.cell, r.missing?.includes('class_name') && styles.cellMissing)}
                  value={r.class_name}
                  onChange={(e) => updateRow(i, 'class_name', e.target.value)}
                  placeholder="班级 3班"
                  aria-label="班级"
                />
                <span style={{ fontSize: 11, color: r.duplicate || r.error ? 'var(--color-status-danger)' : 'var(--color-text-muted)' }}>
                  {r.error || (r.duplicate ? '学号重复' : r.missing?.length ? '信息待补全' : '就绪')}
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      {rows.length === 0 && (
        <div className={styles.hintBox}>
          表格建议首行为表头，列名包含“学号”“姓名”“年级”“班级”。若无表头，系统按此顺序解析。单次最多导入 1000 行。
        </div>
      )}
      {error && <div className={ui.error} style={{ marginTop: 10 }}>{error}</div>}
      {busy && rows.length === 0 && <div style={{ padding: 24, display: 'grid', placeItems: 'center' }}><Spinner /></div>}
    </Modal>
  )
}

function EditUserModal({
  user,
  onClose,
  onSaved,
  allowCommittee,
}: {
  user: User | null
  onClose: () => void
  onSaved: () => void
  allowCommittee: boolean
}) {
  const [name, setName] = useState(user?.name ?? '')
  const [studentNo, setStudentNo] = useState(user?.student_no ?? '')
  const [grade, setGrade] = useState(user?.grade ?? '')
  const [className, setClassName] = useState(user?.class_name ?? '')
  const [status, setStatus] = useState(user?.status ?? 'active')
  const [role, setRole] = useState<'secretary' | 'committee' | 'super_admin'>(
    (user?.role as 'secretary' | 'committee' | 'super_admin' | undefined) ?? 'secretary',
  )
  const [identityId, setIdentityId] = useState(user?.identity_type_id ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadedId, setLoadedId] = useState('')
  const { types: allTypes, options: identityOptions } = useIdentityOptions(role)

  // 切换角色时把不匹配的身份换成该角色的默认身份。
  const changeRole = (next: 'secretary' | 'committee') => {
    setRole(next)
    const allowed = identityOptionsForRole(allTypes, next)
    if (!allowed.some((o) => o.value === identityId)) {
      setIdentityId(defaultIdentityId(allTypes, next))
    }
  }

  if (user && loadedId !== user.id) {
    setLoadedId(user.id)
    setName(user.name)
    setStudentNo(user.student_no)
    setGrade(user.grade)
    setClassName(user.class_name)
    setStatus(user.status)
    setRole(user.role)
    setIdentityId(user.identity_type_id ?? '')
    setError('')
  }

  const submit = async () => {
    if (!user) return
    setBusy(true)
    setError('')
    try {
      await api(`/api/users/${user.id}`, {
        method: 'PATCH',
        body: {
          name,
          student_no: studentNo,
          grade,
          class_name: className,
          status,
          ...(user.role !== 'super_admin' ? { role } : {}),
          ...(user.role !== 'super_admin' ? { identity_type_id: identityId } : {}),
        },
      })
      toast.success('账号已更新')
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={Boolean(user)}
      onClose={onClose}
      title="编辑账号"
      description="修改学号会影响该账号的登录凭证；年级必须为 XXXX级 格式。"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>保存</Button>
        </>
      }
    >
      <div className={ui.vstack}>
        <div className={ui.grid2}>
          <TextField label="学号" value={studentNo} onChange={(e) => setStudentNo(e.target.value)} />
          <TextField label="姓名" value={name} onChange={(e) => setName(e.target.value)} />
          <TextField label="年级" value={grade} onChange={(e) => setGrade(e.target.value)} />
          <TextField label="班级" value={className} onChange={(e) => setClassName(e.target.value)} />
        </div>
        <div className={ui.field}>
          <span className={ui.label}>状态</span>
          <div style={{ fontSize: 12.5, color: 'var(--color-text-secondary)' }}>
            {status === 'active' ? '正常' : status === 'disabled' ? '禁用' : '封禁'}
            {status === 'banned' && user?.ban_reason ? `（理由：${user.ban_reason}）` : ''}
            <span style={{ marginLeft: 8, color: 'var(--color-text-muted)' }}>请在列表中使用封禁 / 解封按钮调整</span>
          </div>
        </div>
        {user?.role !== 'super_admin' && (
          <div className={ui.grid2}>
            <SelectField
              label="角色"
              value={role}
              onChange={(v) => changeRole(v as 'secretary' | 'committee')}
              options={[
                { value: 'secretary', label: '团支书' },
                ...(allowCommittee ? [{ value: 'committee', label: '团委' }] : []),
              ]}
            />
            <SelectField
              label="身份"
              value={identityId}
              onChange={setIdentityId}
              placeholder="未设置身份"
              options={identityOptions}
              hint="团支书可选 团支书 / 团员 / 入团积极分子；改角色会自动切换为对应默认身份"
            />
          </div>
        )}
        {error && <div className={ui.error}>{error}</div>}
      </div>
    </Modal>
  )
}
