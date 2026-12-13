import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ImagePlus, Save } from 'lucide-react'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { toast } from '@/stores/ui'
import { Button } from '@/components/Button'
import { PageHeader } from '@/components/Common'
import { TextField } from '@/components/Field'
import { useAuth } from '@/stores/auth'
import styles from './Settings.module.css'

interface Settings {
  id: number
  school_name: string
  logo_path: string
  favicon_path: string
  updated_by: string
  updated_at: string
}

interface Effective {
  enforce_https: boolean
  trash_retention_days: number
  audit_retention_days: number
}

interface SettingsResponse {
  settings: Settings
  effective: Effective
}

const MIN_DAYS = 1
const MAX_DAYS = 365

export function SettingsPage() {
  const qc = useQueryClient()
  const setSite = useAuth((s) => s.setSite)
  const site = useAuth((s) => s.site)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [httpsBusy, setHttpsBusy] = useState(false)
  const [trashDays, setTrashDays] = useState('')
  const [auditDays, setAuditDays] = useState('')
  const [daysBusy, setDaysBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const query = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsResponse>('/api/settings') })
  const effective = query.data?.effective

  useEffect(() => {
    if (query.data?.settings.school_name) setName(query.data.settings.school_name)
    if (query.data?.effective) {
      setTrashDays(String(query.data.effective.trash_retention_days))
      setAuditDays(String(query.data.effective.audit_retention_days))
    }
  }, [query.data])

  const applyResponse = (res: SettingsResponse) => {
    qc.setQueryData(['settings'], res)
  }

  const saveName = async () => {
    setBusy(true)
    try {
      const res = await api<SettingsResponse>('/api/settings', { method: 'PUT', body: { school_name: name } })
      applyResponse(res)
      setSite({ ...site, school_name: name })
      document.title = `${name} · 青匣文件收集`
      toast.success('学校名称已更新')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  const toggleHTTPS = async () => {
    if (!effective) return
    const next = !effective.enforce_https
    setHttpsBusy(true)
    try {
      const res = await api<SettingsResponse>('/api/settings', { method: 'PUT', body: { enforce_https: next } })
      applyResponse(res)
      toast.success(next ? '已开启强制 HTTPS' : '已关闭强制 HTTPS')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败')
    } finally {
      setHttpsBusy(false)
    }
  }

  const parseDays = (v: string) => {
    const n = Number(v)
    return Number.isInteger(n) && n >= MIN_DAYS && n <= MAX_DAYS ? n : null
  }
  const trashValue = parseDays(trashDays)
  const auditValue = parseDays(auditDays)
  const daysDirty =
    !!effective && (trashValue !== effective.trash_retention_days || auditValue !== effective.audit_retention_days)

  const saveDays = async () => {
    if (trashValue === null || auditValue === null) {
      toast.error(`保留天数需为 ${MIN_DAYS}~${MAX_DAYS} 之间的整数`)
      return
    }
    setDaysBusy(true)
    try {
      const res = await api<SettingsResponse>('/api/settings', {
        method: 'PUT',
        body: { trash_retention_days: trashValue, audit_retention_days: auditValue },
      })
      applyResponse(res)
      void qc.invalidateQueries({ queryKey: ['trash'] })
      void qc.invalidateQueries({ queryKey: ['audit'] })
      toast.success('保留天数已更新')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败')
    } finally {
      setDaysBusy(false)
    }
  }

  const uploadLogo = async (file: File) => {
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await api<{ logo_path: string; favicon_path: string }>('/api/settings/logo', {
        method: 'POST',
        formData: fd,
      })
      setSite({ ...site, logo_path: res.logo_path, favicon_path: res.favicon_path })
      toast.success('校徽已更新')
      void qc.invalidateQueries({ queryKey: ['settings'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '上传失败')
    } finally {
      setUploading(false)
    }
  }

  const logoPath = query.data?.settings.logo_path ? `/api/media/logo?v=${query.data.settings.updated_at}` : ''

  return (
    <>
      <PageHeader title="网站管理" />
      <div className={styles.grid}>
        <div className={styles.column}>
          <section className={styles.card}>
            <div className={styles.cardTitle}>学校名称</div>
            <div className={styles.inlineForm}>
              <TextField
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="如：桂林中学"
                aria-label="学校名称"
                className={styles.nameInput}
              />
              <Button variant="primary" icon={<Save size={14} />} loading={busy} onClick={() => void saveName()}>
                保存
              </Button>
            </div>
          </section>

          <section className={styles.card}>
            <div className={styles.cardTitle}>校徽</div>
            <div className={styles.logoRow}>
              <div className={styles.logoPreview}>
                {logoPath ? <img src={logoPath} alt="校徽" /> : <span className={styles.muted}>暂无校徽</span>}
              </div>
              <div>
                <Button
                  variant="secondary"
                  icon={<ImagePlus size={14} />}
                  loading={uploading}
                  onClick={() => fileRef.current?.click()}
                >
                  上传新校徽
                </Button>
                <div className={styles.logoHint}>PNG / JPG / SVG，不超过 3MB</div>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept=".png,.jpg,.jpeg,.svg"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void uploadLogo(f)
                  e.target.value = ''
                }}
              />
            </div>
            <div className={styles.muted}>最后更新：{query.data ? formatDateTime(query.data.settings.updated_at) : '—'}</div>
          </section>
        </div>

        <div className={styles.column}>
          <section className={styles.card}>
            <div className={styles.switchRow}>
              <div>
                <div className={styles.cardTitle}>强制 HTTPS</div>
                <div className={styles.muted}>开启后 HTTP 访问会自动跳转到 HTTPS</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={!!effective?.enforce_https}
                aria-label="强制 HTTPS"
                className={styles.switch}
                data-on={effective?.enforce_https ? 'true' : 'false'}
                disabled={!effective || httpsBusy}
                onClick={() => void toggleHTTPS()}
              >
                <span className={styles.switchKnob} />
              </button>
            </div>
          </section>

          <section className={styles.card}>
            <div className={styles.cardTitle}>数据保留</div>
            <div className={styles.daysGrid}>
              <TextField
                label="回收站保留天数"
                type="number"
                inputMode="numeric"
                min={MIN_DAYS}
                max={MAX_DAYS}
                value={trashDays}
                onChange={(e) => setTrashDays(e.target.value)}
                error={trashDays !== '' && trashValue === null ? `${MIN_DAYS}~${MAX_DAYS} 天` : undefined}
              />
              <TextField
                label="日志保留天数"
                type="number"
                inputMode="numeric"
                min={MIN_DAYS}
                max={MAX_DAYS}
                value={auditDays}
                onChange={(e) => setAuditDays(e.target.value)}
                error={auditDays !== '' && auditValue === null ? `${MIN_DAYS}~${MAX_DAYS} 天` : undefined}
              />
            </div>
            <div className={styles.cardFoot}>
              <span className={styles.muted}>每日 02:00 自动清理过期数据</span>
              <Button
                variant="primary"
                icon={<Save size={14} />}
                loading={daysBusy}
                disabled={!daysDirty || trashValue === null || auditValue === null}
                onClick={() => void saveDays()}
              >
                保存
              </Button>
            </div>
          </section>
        </div>
      </div>
    </>
  )
}
