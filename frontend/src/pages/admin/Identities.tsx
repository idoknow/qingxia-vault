import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BadgeCheck, Building2, GraduationCap, Plus, School, Tag, Trash2, Users } from 'lucide-react'
import { api } from '@/lib/api'
import { toast } from '@/stores/ui'
import { Button, IconButton } from '@/components/Button'
import { PageHeader, EmptyState, Spinner, Pill } from '@/components/Common'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Modal } from '@/components/Modal'
import { SelectField, TextField } from '@/components/Field'
import { Tabs } from '@/components/Segmented'
import type { IdentityGroup, IdentityGroupOptions, IdentityScopeType, IdentityType } from '@/lib/types'
import { cx } from '@/lib/cx'
import ui from '@/components/ui.module.css'
import styles from './Identities.module.css'

type Tab = 'types' | 'groups'

const SCOPE_LABEL: Record<IdentityScopeType, string> = {
  global: '全校身份组',
  grade: '年级身份组',
  class: '班级身份组',
}

export function IdentitiesPage() {
  const qc = useQueryClient()
  const [tab, setTab] = useState<Tab>('types')

  // ---- 身份类型 ----
  const typesQuery = useQuery({
    queryKey: ['identity-types'],
    queryFn: () => api<{ items: IdentityType[] }>('/api/identity-types'),
  })
  const [createTypeOpen, setCreateTypeOpen] = useState(false)
  const [typeName, setTypeName] = useState('')
  const [typeBusy, setTypeBusy] = useState(false)
  const [renameTarget, setRenameTarget] = useState<IdentityType | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [deleteType, setDeleteType] = useState<IdentityType | null>(null)

  const types = typesQuery.data?.items ?? []

  const createType = async () => {
    const name = typeName.trim()
    if (!name) {
      toast.error('请输入身份名称')
      return
    }
    setTypeBusy(true)
    try {
      await api('/api/identity-types', { method: 'POST', body: { name } })
      toast.success('身份已新增')
      setCreateTypeOpen(false)
      setTypeName('')
      void qc.invalidateQueries({ queryKey: ['identity-types'] })
      void qc.invalidateQueries({ queryKey: ['identity-options'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '新增失败')
    } finally {
      setTypeBusy(false)
    }
  }

  const doRename = async () => {
    if (!renameTarget) return
    setTypeBusy(true)
    try {
      await api(`/api/identity-types/${renameTarget.id}`, { method: 'PATCH', body: { name: renameValue.trim() } })
      toast.success('已重命名')
      setRenameTarget(null)
      void qc.invalidateQueries({ queryKey: ['identity-types'] })
      void qc.invalidateQueries({ queryKey: ['identity-options'] })
      void qc.invalidateQueries({ queryKey: ['identity-groups'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '重命名失败')
    } finally {
      setTypeBusy(false)
    }
  }

  const doDeleteType = async () => {
    if (!deleteType) return
    setTypeBusy(true)
    try {
      await api(`/api/identity-types/${deleteType.id}`, { method: 'DELETE' })
      toast.success('身份已删除')
      setDeleteType(null)
      void qc.invalidateQueries({ queryKey: ['identity-types'] })
      void qc.invalidateQueries({ queryKey: ['identity-options'] })
      void qc.invalidateQueries({ queryKey: ['identity-groups'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    } finally {
      setTypeBusy(false)
    }
  }

  // ---- 身份组 ----
  const optionsQuery = useQuery({
    queryKey: ['identity-options'],
    queryFn: () => api<IdentityGroupOptions>('/api/identity-groups/options'),
  })
  const options = optionsQuery.data
  const [scope, setScope] = useState<IdentityScopeType>('global')
  const [grade, setGrade] = useState('')
  const [className, setClassName] = useState('')
  const [groupIdentity, setGroupIdentity] = useState('')
  const [groupName, setGroupName] = useState('')
  const [groupNote, setGroupNote] = useState('')
  const [groupBusy, setGroupBusy] = useState(false)
  const [deleteGroup, setDeleteGroup] = useState<IdentityGroup | null>(null)

  const classOptions = useMemo(
    () => (options?.classes ?? []).filter((c) => scope !== 'grade' || !grade || c.grade === grade),
    [options, scope, grade],
  )

  const allGroups = useMemo<IdentityGroup[]>(
    () => [...(options?.global ?? []), ...(options?.grade ?? []), ...(options?.class ?? [])],
    [options],
  )

  const createGroup = async () => {
    if (!groupIdentity) {
      toast.error('请选择身份类型')
      return
    }
    if (scope === 'grade' && !grade) {
      toast.error('请选择年级')
      return
    }
    if (scope === 'class' && (!grade || !className)) {
      toast.error('请选择年级与班级')
      return
    }
    setGroupBusy(true)
    try {
      await api('/api/identity-groups', {
        method: 'POST',
        body: {
          identity_type_id: groupIdentity,
          scope_type: scope,
          grade: scope === 'global' ? '' : grade,
          class_name: scope === 'class' ? className : '',
          name: groupName.trim(),
          note: groupNote.trim(),
        },
      })
      toast.success('身份组已创建')
      setGroupName('')
      setGroupNote('')
      void qc.invalidateQueries({ queryKey: ['identity-options'] })
      void qc.invalidateQueries({ queryKey: ['identity-groups'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '创建失败')
    } finally {
      setGroupBusy(false)
    }
  }

  const doDeleteGroup = async () => {
    if (!deleteGroup) return
    setGroupBusy(true)
    try {
      await api(`/api/identity-groups/${deleteGroup.id}`, { method: 'DELETE' })
      toast.success('身份组已删除')
      setDeleteGroup(null)
      void qc.invalidateQueries({ queryKey: ['identity-options'] })
      void qc.invalidateQueries({ queryKey: ['identity-groups'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    } finally {
      setGroupBusy(false)
    }
  }

  const identityOptions = (options?.identity_types ?? []).map((t) => ({
    value: t.id,
    label: t.name,
  }))

  const groupsByScope = (s: IdentityScopeType) => allGroups.filter((g) => g.scope_type === s)

  return (
    <>
      <PageHeader
        title="身份管理"
        subtitle="维护身份类型（团员 / 入团积极分子等）与全校、年级、班级三级身份组，发布任务时可直接按身份组圈定人员。"
        actions={
          tab === 'types' ? (
            <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => setCreateTypeOpen(true)}>
              新增身份
            </Button>
          ) : null
        }
      />

      <div className={styles.tabRow}>
        <Tabs<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'types', label: <span><Tag size={13} /> 身份类型</span> },
            { value: 'groups', label: <span><Users size={13} /> 身份组</span> },
          ]}
        />
      </div>

      {tab === 'types' && (
        <>
          {typesQuery.isLoading ? (
            <div style={{ padding: 60, display: 'grid', placeItems: 'center' }}><Spinner /></div>
          ) : (
            <div className={ui.tableWrap}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th>身份名称</th>
                    <th>标识</th>
                    <th>类型</th>
                    <th>账号数</th>
                    <th style={{ textAlign: 'right', width: 120 }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {types.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <div className={styles.typeName}>
                          <BadgeCheck size={15} strokeWidth={1.6} />
                          <span>{t.name}</span>
                        </div>
                      </td>
                      <td className={styles.mono}>{t.code}</td>
                      <td>{t.is_system ? <Pill>系统内置</Pill> : <Pill tone="dark">自定义</Pill>}</td>
                      <td className={styles.mono}>{t.member_count ?? 0}</td>
                      <td>
                        <div className={styles.actions}>
                          <IconButton
                            size="sm"
                            label="重命名"
                            icon={<Tag size={14} />}
                            onClick={() => {
                              setRenameTarget(t)
                              setRenameValue(t.name)
                            }}
                          />
                          <IconButton
                            size="sm"
                            label="删除"
                            icon={<Trash2 size={14} />}
                            onClick={() => setDeleteType(t)}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!typesQuery.isLoading && types.length === 0 && (
            <EmptyState icon={<Tag size={26} strokeWidth={1.4} />} title="还没有身份类型" hint="点击右上角「新增身份」创建。" />
          )}
        </>
      )}

      {tab === 'groups' && (
        <>
          <div className={styles.builder}>
            <div className={styles.builderHead}>
              <span className={styles.builderTitle}>新建身份组</span>
              <span className={ui.hint}>选择作用域 + 身份类型，系统按实际账号自动统计人数。</span>
            </div>
            <div className={styles.scopeSwitch}>
              {(['global', 'grade', 'class'] as IdentityScopeType[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={cx(styles.scopeBtn, scope === s && styles.scopeBtnActive)}
                  onClick={() => {
                    setScope(s)
                    if (s === 'global') {
                      setGrade('')
                      setClassName('')
                    }
                    if (s === 'grade') setClassName('')
                  }}
                >
                  {s === 'global' ? <School size={14} /> : s === 'grade' ? <GraduationCap size={14} /> : <Building2 size={14} />}
                  {SCOPE_LABEL[s]}
                </button>
              ))}
            </div>
            <div className={styles.builderGrid}>
              {scope !== 'global' && (
                <SelectField
                  label="年级"
                  required
                  value={grade}
                  onChange={(v) => {
                    setGrade(v)
                    setClassName('')
                  }}
                  placeholder="选择年级"
                  options={(options?.grades ?? []).map((g) => ({ value: g, label: g }))}
                />
              )}
              {scope === 'class' && (
                <SelectField
                  label="班级"
                  required
                  value={className}
                  onChange={setClassName}
                  placeholder="选择班级"
                  options={classOptions
                    .filter((c) => !grade || c.grade === grade)
                    .map((c) => ({ value: c.class_name, label: `${c.grade}${c.class_name}` }))}
                />
              )}
              <SelectField
                label="身份类型"
                required
                value={groupIdentity}
                onChange={setGroupIdentity}
                placeholder="选择身份"
                options={identityOptions}
              />
              <TextField
                label="身份组名称（可留空自动生成）"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="留空则按「作用域 + 身份」自动命名"
              />
            </div>
            <div className={styles.builderFoot}>
              <Button variant="primary" size="sm" icon={<Plus size={14} />} loading={groupBusy} onClick={() => void createGroup()}>
                创建身份组
              </Button>
            </div>
          </div>

          {optionsQuery.isLoading ? (
            <div style={{ padding: 60, display: 'grid', placeItems: 'center' }}><Spinner /></div>
          ) : allGroups.length === 0 ? (
            <EmptyState
              icon={<Users size={26} strokeWidth={1.4} />}
              title="还没有身份组"
              hint="在上方选择作用域与身份类型，即可创建全校 / 年级 / 班级身份组。"
            />
          ) : (
            <div className={styles.groupColumns}>
              {(['global', 'grade', 'class'] as IdentityScopeType[]).map((s) => (
                <section className={styles.groupColumn} key={s}>
                  <header className={styles.groupColumnHead}>
                    <span>{SCOPE_LABEL[s]}</span>
                    <span className={styles.groupCount}>{groupsByScope(s).length}</span>
                  </header>
                  <div className={styles.groupList}>
                    {groupsByScope(s).length === 0 && <div className={styles.groupEmpty}>暂无</div>}
                    {groupsByScope(s).map((g) => (
                      <div className={styles.groupItem} key={g.id}>
                        <div className={styles.groupItemMain}>
                          <div className={styles.groupItemName}>{g.name}</div>
                          <div className={styles.groupItemMeta}>
                            <span>{g.identity_name}</span>
                            <span className={styles.dot} />
                            <span>{g.scope_label}</span>
                            <span className={styles.dot} />
                            <span>{g.member_count} 个账号</span>
                          </div>
                        </div>
                        <IconButton size="sm" label="删除" icon={<Trash2 size={14} />} onClick={() => setDeleteGroup(g)} />
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
      )}

      <Modal
        open={createTypeOpen}
        onClose={() => setCreateTypeOpen(false)}
        title="新增身份"
        description="新增的身份可用于身份组配置、任务发布范围与账号人员筛选。"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateTypeOpen(false)}>取消</Button>
            <Button variant="primary" loading={typeBusy} onClick={() => void createType()}>创建</Button>
          </>
        }
      >
        <TextField label="身份名称" required value={typeName} onChange={(e) => setTypeName(e.target.value)} autoFocus placeholder="如：优秀团员" />
      </Modal>

      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title="重命名身份"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRenameTarget(null)}>取消</Button>
            <Button variant="primary" loading={typeBusy} onClick={() => void doRename()}>保存</Button>
          </>
        }
      >
        <TextField label="身份名称" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} autoFocus />
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteType)}
        title="删除身份？"
        description={`删除「${deleteType?.name ?? ''}」后，该身份下的身份组也会一并移除；若仍有账号使用该身份将无法删除。`}
        confirmText="删除"
        danger
        loading={typeBusy}
        onCancel={() => setDeleteType(null)}
        onConfirm={() => void doDeleteType()}
      />

      <ConfirmDialog
        open={Boolean(deleteGroup)}
        title="删除身份组？"
        description={`删除「${deleteGroup?.name ?? ''}」不会影响已发布任务中的文件，仅后续不能再选择该身份组。`}
        confirmText="删除"
        danger
        loading={groupBusy}
        onCancel={() => setDeleteGroup(null)}
        onConfirm={() => void doDeleteGroup()}
      />
    </>
  )
}
