import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ScrollText, Search, Trash2 } from 'lucide-react'
import { api } from '@/lib/api'
import { CATEGORY_LABEL, formatDateTime } from '@/lib/format'
import { toast } from '@/stores/ui'
import { Button } from '@/components/Button'
import { PageHeader, Pagination, EmptyState, Pill, Spinner } from '@/components/Common'
import { Segmented } from '@/components/Segmented'
import { Drawer, Modal } from '@/components/Modal'
import { PasswordField, TextField } from '@/components/Field'
import { DatePicker } from '@/components/DatePicker'
import { useAuth } from '@/stores/auth'
import type { AuditLog, PageMeta } from '@/lib/types'
import ui from '@/components/ui.module.css'
import styles from './Audit.module.css'

type Category = '' | 'UPLOAD' | 'LOGIN' | 'TASK' | 'CONFIG' | 'FILE' | 'SECURITY'

export function AuditPage() {
  const qc = useQueryClient()
  const me = useAuth((s) => s.user)
  const [category, setCategory] = useState<Category>('')
  const [keyword, setKeyword] = useState('')
  const [actor, setActor] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)
  const [detail, setDetail] = useState<AuditLog | null>(null)
  const [clearOpen, setClearOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)

  const query = useQuery({
    queryKey: ['audit', category, keyword, actor, from, to, page],
    queryFn: () =>
      api<{ items: AuditLog[]; page: PageMeta; retention_days: number }>(
        `/api/audit-logs?page=${page}&page_size=30&category=${category}&keyword=${encodeURIComponent(keyword)}&actor=${encodeURIComponent(actor)}&from=${from}&to=${to}`,
      ),
  })

  const items = query.data?.items ?? []
  const total = query.data?.page.total ?? 0

  const clearLogs = async () => {
    setBusy(true)
    try {
      const res = await api<{ deleted: number }>('/api/audit-logs/clear', {
        method: 'POST',
        body: { password, confirm_text: confirm },
      })
      toast.success(`已清空 ${res.deleted} 条审计日志`)
      setClearOpen(false)
      setPassword('')
      setConfirm('')
      void qc.invalidateQueries({ queryKey: ['audit'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '清空失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title="审计日志"
        subtitle={`日志默认保留 ${query.data?.retention_days ?? 7} 天，每日凌晨自动清理；仅超级管理员可清空日志`}
        actions={
          me?.role === 'super_admin' ? (
            <Button
              size="sm"
              variant="ghost"
              title="清空日志"
              style={{ flex: '0 0 auto' }}
              icon={<Trash2 size={13} />}
              onClick={() => setClearOpen(true)}
            >
              清空日志
            </Button>
          ) : null
        }
      />

      <div className={styles.toolbar}>
        <Segmented<Category>
          value={category}
          onChange={(v) => { setCategory(v); setPage(1) }}
          options={[
            { value: '', label: '全部' },
            { value: 'UPLOAD', label: '上传' },
            { value: 'LOGIN', label: '登录' },
            { value: 'TASK', label: '任务' },
            { value: 'FILE', label: '文件' },
            { value: 'CONFIG', label: '配置' },
            { value: 'SECURITY', label: '安全' },
          ]}
        />
        <div className={styles.search}>
          <Search size={14} className={styles.searchIcon} />
          <input
            className={ui.input}
            style={{ height: 38 }}
            placeholder="搜索摘要或详情内容"
            value={keyword}
            onChange={(e) => { setKeyword(e.target.value); setPage(1) }}
          />
        </div>
        <input
          className={`${ui.input} ${styles.dateInput}`}
          placeholder="操作人 / 班级"
          value={actor}
          onChange={(e) => { setActor(e.target.value); setPage(1) }}
        />
        <DatePicker
          className={styles.dateInput}
          size="sm"
          value={from}
          onChange={(v) => { setFrom(v); setPage(1) }}
          placeholder="开始日期"
          ariaLabel="开始日期"
          allowClear={false}
        />
        <span className={ui.muted}>至</span>
        <DatePicker
          className={styles.dateInput}
          size="sm"
          value={to}
          onChange={(v) => { setTo(v); setPage(1) }}
          placeholder="结束日期"
          ariaLabel="结束日期"
        />
      </div>

      {query.isLoading && <div style={{ padding: 60, display: 'grid', placeItems: 'center' }}><Spinner /></div>}
      {!query.isLoading && items.length === 0 && (
        <EmptyState icon={<ScrollText size={26} strokeWidth={1.4} />} title="没有符合条件的日志" hint="可通过上方筛选条件调整时间范围、日志类型或关键字。" />
      )}

      {items.length > 0 && (
        <>
          <div className={`${ui.tableWrap} ${styles.logWrap}`}>
            <table className={`${ui.table} ${styles.logTable}`}>
              <thead>
                <tr>
                  <th style={{ width: 110 }}>类型</th>
                  <th>摘要</th>
                  <th>IP</th>
                  <th>设备</th>
                  <th>时间</th>
                  <th style={{ textAlign: 'right', width: 80 }}>详情</th>
                </tr>
              </thead>
              <tbody>
                {items.map((log) => (
                  <tr key={log.id} style={{ cursor: 'pointer' }} onClick={() => setDetail(log)}>
                    <td><Pill tone={log.category === 'SECURITY' ? 'danger' : log.category === 'UPLOAD' ? 'dark' : 'default'}>{CATEGORY_LABEL[log.category] ?? log.category}</Pill></td>
                    <td>
                      <div className={styles.summary}>{log.summary}</div>
                      <div className={styles.meta}>{log.actor_label || '匿名/系统'}</div>
                    </td>
                    <td className={ui.mono}>{log.ip || '—'}</td>
                    <td style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>{log.browser} · {log.device}</td>
                    <td className={ui.nowrap} style={{ fontSize: 12 }}>{formatDateTime(log.created_at)}</td>
                    <td style={{ textAlign: 'right' }}>
                      <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setDetail(log) }}>查看</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {total > 30 && <Pagination page={page} pageSize={30} total={total} onChange={setPage} />}
        </>
      )}

      <Drawer
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail ? `${CATEGORY_LABEL[detail.category] ?? detail.category} · 详情` : ''}
        description={detail ? formatDateTime(detail.created_at) : ''}
        wide
      >
        {detail && (
          <>
            <dl className={styles.detailGrid}>
              <dt>日志摘要</dt>
              <dd>{detail.summary}</dd>
              <dt>操作人</dt>
              <dd>{detail.actor_label || '—'}</dd>
              <dt>网络 IP</dt>
              <dd>{detail.ip || '—'}</dd>
              <dt>使用设备</dt>
              <dd>{detail.device || '—'}</dd>
              <dt>浏览器</dt>
              <dd>{detail.browser || '—'}</dd>
              <dt>浏览器指纹</dt>
              <dd className={ui.mono}>{detail.fingerprint || '—'}</dd>
              <dt>日志编号</dt>
              <dd className={ui.mono}>{detail.id}</dd>
            </dl>
            <div className={ui.label} style={{ marginBottom: 8 }}>详细数据</div>
            <pre className={styles.json}>{JSON.stringify(detail.detail, null, 2)}</pre>
          </>
        )}
      </Drawer>

      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="清空审计日志"
        description="该操作将永久删除全部审计日志，且无法恢复。需要二次输入管理员密码确认。"
        footer={
          <>
            <Button variant="secondary" onClick={() => setClearOpen(false)}>取消</Button>
            <Button
              variant="solidDanger"
              loading={busy}
              disabled={confirm.trim() !== '清空审计日志' || !password}
              onClick={() => void clearLogs()}
            >
              确认清空
            </Button>
          </>
        }
      >
        <div className={ui.vstack}>
          <PasswordField label="当前登录密码" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
          <TextField label="请输入「清空审计日志」" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="清空审计日志" />
          <div className={ui.hint}>清空操作本身会作为一条新的管理员操作日志被记录。</div>
        </div>
      </Modal>
    </>
  )
}
