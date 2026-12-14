import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { File, Folder, RotateCcw, Search, Trash2 } from 'lucide-react'
import { api } from '@/lib/api'
import { formatBytes, formatDateTime } from '@/lib/format'
import { toast } from '@/stores/ui'
import { Button } from '@/components/Button'
import { PageHeader, Pagination, EmptyState, Spinner } from '@/components/Common'
import { Checkbox, TextField } from '@/components/Field'
import { Modal } from '@/components/Modal'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import type { FileItem, PageMeta } from '@/lib/types'
import { cx } from '@/lib/cx'
import ui from '@/components/ui.module.css'
import styles from './Trash.module.css'

export function TrashPage() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [q, setQ] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [purgeOpen, setPurgeOpen] = useState(false)
  const [purgeConfirm, setPurgeConfirm] = useState('')
  const [purgeAck, setPurgeAck] = useState(false)
  const [busy, setBusy] = useState(false)
  const [restoreOpen, setRestoreOpen] = useState(false)

  const query = useQuery({
    queryKey: ['trash', page, q],
    queryFn: () => api<{ items: FileItem[]; retention_days: number; page: PageMeta }>(
      `/api/files/trash?page=${page}&page_size=30&q=${encodeURIComponent(q)}`,
    ),
  })

  const items = query.data?.items ?? []
  const allSelected = items.length > 0 && items.every((i) => selected.includes(i.id))

  const doRestore = async () => {
    setBusy(true)
    try {
      const res = await api<{ restored: number }>('/api/files/restore', { method: 'POST', body: { ids: selected } })
      toast.success(`已恢复 ${res.restored} 项至原目录`)
      setSelected([])
      setRestoreOpen(false)
      void qc.invalidateQueries({ queryKey: ['trash'] })
      void qc.invalidateQueries({ queryKey: ['files'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '恢复失败')
    } finally {
      setBusy(false)
    }
  }

  const doPurge = async () => {
    setBusy(true)
    try {
      const res = await api<{ purged: number }>('/api/files/purge', {
        method: 'POST',
        body: { ids: selected, confirm_text: purgeConfirm },
      })
      toast.success(`已彻底删除 ${res.purged} 项`)
      setSelected([])
      setPurgeOpen(false)
      setPurgeConfirm('')
      setPurgeAck(false)
      void qc.invalidateQueries({ queryKey: ['trash'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title="回收站"
        actions={
          <>
            <Button size="sm" variant="secondary" icon={<RotateCcw size={14} />} disabled={selected.length === 0} onClick={() => setRestoreOpen(true)}>
              恢复所选
            </Button>
            <Button size="sm" variant="danger" icon={<Trash2 size={14} />} disabled={selected.length === 0} onClick={() => setPurgeOpen(true)}>
              彻底删除
            </Button>
          </>
        }
      />

      <div className={styles.toolbar}>
        <div className={styles.search}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: 13, color: 'var(--color-text-muted)' }} />
          <input
            className={ui.input}
            style={{ paddingLeft: 32, height: 38 }}
            placeholder="搜索回收站文件"
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1) }}
          />
        </div>
        <span className={ui.muted} style={{ fontSize: 12 }}>共 {query.data?.page.total ?? 0} 项</span>
      </div>

      {selected.length > 0 && (
        <div className={styles.selectionBar}>
          <span>已选择 {selected.length} 项</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button onClick={() => setRestoreOpen(true)}>批量恢复</button>
            <button onClick={() => setSelected([])}>取消选择</button>
          </div>
        </div>
      )}

      {query.isLoading && <div style={{ padding: 60, display: 'grid', placeItems: 'center' }}><Spinner /></div>}

      {!query.isLoading && items.length === 0 && (
        <EmptyState icon={<Trash2 size={26} strokeWidth={1.4} />} title="回收站是空的" hint={`删除的文件会先进入回收站，保留 ${query.data?.retention_days ?? 14} 天后自动清理。`} />
      )}

      {items.length > 0 && (
        <>
          <div className={cx(ui.tableWrap, styles.trashWrap)}>
            <table className={cx(ui.table, styles.trashTable)}>
              <thead>
                <tr>
                  <th style={{ width: 38 }}>
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={(e) => setSelected(e.target.checked ? items.map((i) => i.id) : [])}
                    />
                  </th>
                  <th>名称</th>
                  <th>大小</th>
                  <th>删除时间</th>
                  <th>剩余保留</th>
                  <th style={{ textAlign: 'right', width: 150 }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td className={styles.cCheck}>
                      <input
                        type="checkbox"
                        aria-label={`选择 ${item.name}`}
                        checked={selected.includes(item.id)}
                        onChange={() => setSelected(selected.includes(item.id) ? selected.filter((x) => x !== item.id) : [...selected, item.id])}
                      />
                    </td>
                    <td className={styles.cName}>
                      <div className={styles.nameCell}>
                        <span className={styles.iconBox}>{item.is_dir ? <Folder size={15} /> : <File size={15} />}</span>
                        <div className={styles.nameText}>
                          <div className={styles.nameMain} title={item.name}>{item.name}</div>
                          <div className={styles.nameSub}>
                            {[item.task_title, shortPath(item.logical_path)].filter(Boolean).join(' · ') || '—'}
                          </div>
                          <div className={styles.mobileMeta}>
                            {formatBytes(item.size_bytes)} · {formatDateTime(item.deleted_at)} 删除 · 剩 {item.remain_days ?? 0} 天
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className={styles.cSize} style={{ fontSize: 12 }}>{formatBytes(item.size_bytes)}</td>
                    <td className={styles.cTime} style={{ fontSize: 12 }}>{formatDateTime(item.deleted_at)}</td>
                    <td className={styles.cRemain}>
                      <span className={cx(styles.remain, (item.remain_days ?? 0) <= 3 && styles.remainWarn)}>
                        {item.remain_days ?? 0} 天
                      </span>
                    </td>
                    <td className={styles.cActions}>
                      <div className={styles.rowActions}>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            try {
                              await api('/api/files/restore', { method: 'POST', body: { ids: [item.id] } })
                              toast.success('已恢复')
                              void qc.invalidateQueries({ queryKey: ['trash'] })
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : '恢复失败')
                            }
                          }}
                        >
                          恢复
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => {
                            setSelected([item.id])
                            setPurgeOpen(true)
                          }}
                        >
                          彻底删除
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {query.data && query.data.page.total > 30 && (
            <Pagination page={page} pageSize={30} total={query.data.page.total} onChange={setPage} />
          )}
        </>
      )}

      <ConfirmDialog
        open={restoreOpen}
        title="恢复所选文件？"
        description={`${selected.length} 项将恢复到原任务与班级目录；若原父目录已被移除，系统会自动重建路径。`}
        confirmText="恢复"
        danger={false}
        loading={busy}
        onCancel={() => setRestoreOpen(false)}
        onConfirm={() => void doRestore()}
      />

      <Modal
        open={purgeOpen}
        onClose={() => { setPurgeOpen(false); setPurgeAck(false) }}
        title="彻底删除文件"
        description="此操作将物理擦除加密文件块并清理数据库记录，不可恢复。"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPurgeOpen(false)}>取消</Button>
            <Button
              variant="solidDanger"
              loading={busy}
              disabled={purgeConfirm.trim() !== '确认彻底删除' || !purgeAck}
              onClick={() => void doPurge()}
            >
              永久删除
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.8 }}>
            即将永久删除 <strong>{selected.length}</strong> 项。删除后无法恢复，请确认已不再需要这些材料。
          </div>
          <TextField
            label="请输入「确认彻底删除」"
            value={purgeConfirm}
            onChange={(e) => setPurgeConfirm(e.target.value)}
            placeholder="确认彻底删除"
            autoFocus
          />
          <Checkbox label="我已确认上述文件不需要保留" checked={purgeAck} onChange={setPurgeAck} />
        </div>
      </Modal>
    </>
  )
}

/** 原位置只显示最后两级目录 */
function shortPath(p?: string): string {
  const parts = (p || '').split('/').filter(Boolean)
  parts.pop()
  return parts.slice(-2).join(' / ')
}
