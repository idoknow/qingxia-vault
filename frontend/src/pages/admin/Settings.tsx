import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ImagePlus, Save, ShieldCheck } from 'lucide-react'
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

export function SettingsPage() {
  const qc = useQueryClient()
  const setSite = useAuth((s) => s.setSite)
  const site = useAuth((s) => s.site)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const query = useQuery({ queryKey: ['settings'], queryFn: () => api<{ settings: Settings }>('/api/settings') })

  useEffect(() => {
    if (query.data?.settings.school_name) setName(query.data.settings.school_name)
  }, [query.data])

  const saveName = async () => {
    setBusy(true)
    try {
      await api('/api/settings', { method: 'PUT', body: { school_name: name } })
      setSite({ ...site, school_name: name })
      document.title = `${name} · 青匣文件收集`
      toast.success('学校名称已更新，登录页与导出抬头同步生效')
      void qc.invalidateQueries({ queryKey: ['settings'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusy(false)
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
      toast.success('校徽已更新，系统 Logo 与 Favicon 已自动生成')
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
      <PageHeader title="网站管理" subtitle="修改学校名称与校徽，实时同步登录页、导航栏、浏览器标题与导出统计抬头" />
      <div className={styles.grid}>
        <div>
          <section className={styles.card} style={{ marginBottom: 16 }}>
            <div className={styles.cardTitle}>学校名称</div>
            <div className={styles.cardDesc}>该名称将用于登录页标题、顶部导航品牌名、浏览器标题以及统计图和表格的页眉抬头。</div>
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <TextField
                label="学校名称"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="如：桂林中学"
                style={{ minWidth: 280 }}
              />
              <Button variant="primary" icon={<Save size={14} />} loading={busy} onClick={() => void saveName()}>
                保存名称
              </Button>
            </div>
          </section>

          <section className={styles.card}>
            <div className={styles.cardTitle}>校徽图标</div>
            <div className={styles.cardDesc}>支持 PNG / JPG / SVG，上传后服务端自动裁剪生成 512px 系统 Logo 与 64px Favicon，并用于登录页与导出长图。</div>
            <div className={styles.logoRow}>
              <div className={styles.logoPreview}>
                {logoPath ? <img src={logoPath} alt="校徽" /> : <span style={{ color: 'var(--color-text-muted)', fontSize: 12 }}>暂无校徽</span>}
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
                <div className={styles.logoHint} style={{ marginTop: 8 }}>
                  建议使用正方形图片，单边不小于 128px，文件不超过 3MB。
                  {query.data?.settings.logo_path ? <div>当前文件：{query.data.settings.logo_path}</div> : null}
                </div>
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
            <div className={styles.cardDesc} style={{ marginBottom: 0 }}>
              最后更新：{query.data ? formatDateTime(query.data.settings.updated_at) : '—'}
            </div>
          </section>
        </div>

        <section className={styles.card}>
          <div className={styles.cardTitle}>安全策略（只读）</div>
          <div className={styles.cardDesc}>以下策略由服务端环境变量控制，修改后需重启 API 容器生效。</div>
          <div className={styles.policy}>
            <div className={styles.policyItem}>
              <span className={styles.badge} />
              会话最长有效期 24 小时，Redis 会话与 JWT 双重校验，到期强制下线。
            </div>
            <div className={styles.policyItem}>
              <span className={styles.badge} />
              连续登录失败 5 次触发浏览器指纹 + IP 双维度封禁 30 分钟。
            </div>
            <div className={styles.policyItem}>
              <span className={styles.badge} />
              登录、加密打包等高敏操作需通过行为式滑块验证，校验缺口偏移与拖拽轨迹。
            </div>
            <div className={styles.policyItem}>
              <span className={styles.badge} />
              文件上传后先做魔数校验，再由 ClamAV 全量扫描，命中风险立即隔离销毁。
            </div>
            <div className={styles.policyItem}>
              <span className={styles.badge} />
              静态文件全部采用 AES-256-GCM 信封加密（DEK + KEK），磁盘不留明文。
            </div>
            <div className={styles.policyItem}>
              <span className={styles.badge} />
              下载均走一次性令牌，Redis GETDEL 消费，5 分钟内失效且不可重放。
            </div>
            <div className={styles.policyItem}>
              <span className={styles.badge} />
              回收站默认保留 14 天，审计日志保留 7 天，每日 02:00 自动清理。
            </div>
          </div>
          <div className={styles.env}>
            部署提示：QX_ENFORCE_TLS=true 时强制 HTTPS（TLS 1.3）；QX_GEOIP_ENABLED=true 时仅放行中国大陆 IP；QX_CLAMAV_ENABLED=true 时启用病毒扫描。
          </div>
          <div style={{ marginTop: 16, display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--color-text-muted)' }}>
            <ShieldCheck size={14} /> 黑白极简 · 同心圆角 · 禁用 TailwindCSS
          </div>
        </section>
      </div>
    </>
  )
}
