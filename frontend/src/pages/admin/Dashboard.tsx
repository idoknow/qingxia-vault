import { useQuery } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { api } from '@/lib/api'
import { formatBytes, formatNumber } from '@/lib/format'
import { PageHeader, Spinner } from '@/components/Common'
import type { DashboardMetrics } from '@/lib/types'
import styles from './Dashboard.module.css'

interface Overview {
  org: {
    classes: number
    accounts: number
    grades: number
    committees: number
    tasks: number
    active_tasks: number
    files: number
    trash: number
    storage_bytes: number
  }
  traffic: { today_upload: number; today_download: number }
  disk: { total_bytes: number; used_bytes: number; free_bytes: number; used_pct: number }
  system: DashboardMetrics['system']
}

export function DashboardPage() {
  const overview = useQuery({
    queryKey: ['dashboard', 'overview'],
    queryFn: () => api<Overview>('/api/dashboard/overview'),
    refetchInterval: 5000,
  })
  const metrics = useQuery({
    queryKey: ['dashboard', 'metrics'],
    queryFn: () => api<DashboardMetrics>('/api/dashboard/metrics'),
    refetchInterval: 5000,
  })

  if (overview.isLoading || metrics.isLoading) {
    return <div style={{ padding: 80, display: 'grid', placeItems: 'center' }}><Spinner /></div>
  }
  if (overview.error || metrics.error) {
    return (
      <div style={{ padding: 40, display: 'flex', gap: 10, color: 'var(--color-status-danger)', fontSize: 13 }}>
        <AlertTriangle size={17} />
        {(overview.error as Error)?.message || (metrics.error as Error)?.message || '数据加载失败'}
      </div>
    )
  }
  const o = overview.data!
  const m = metrics.data!
  const disk = m.disk
  const total = Math.max(disk.total_bytes, 1)
  const usedFiles = o.org.storage_bytes
  const usedDb = m.storage.db_bytes
  const usedLogs = m.storage.logs_bytes
  const usedOther = Math.max(0, disk.used_bytes - usedFiles - usedDb - usedLogs)
  const parts = [
    { label: '文件占用', value: usedFiles, color: 'var(--color-text-primary)' },
    { label: '数据库', value: usedDb, color: '#3f3f46' },
    { label: '日志', value: usedLogs, color: '#71717a' },
    { label: '系统与其他', value: usedOther, color: '#a1a1aa' },
  ]

  const typeTotal = m.types.reduce((s, t) => s + t.count, 0) || 1
  const kpis = [
    { label: '班级数量', value: o.org.classes, sub: `${o.org.grades} 个年级` },
    { label: '账号数量', value: o.org.accounts, sub: `团委 ${o.org.committees} 人` },
    { label: '进行中任务', value: o.org.active_tasks, sub: `累计 ${o.org.tasks} 个任务` },
    { label: '文件总数', value: o.org.files, sub: `回收站 ${o.org.trash} 项` },
    { label: '存储占用', value: formatBytes(usedFiles), sub: `磁盘已用 ${disk.used_pct.toFixed(1)}%` },
    { label: '今日流量', value: formatBytes(o.traffic.today_upload + o.traffic.today_download), sub: `上传 ${formatBytes(o.traffic.today_upload)}` },
  ]

  return (
    <>
      <PageHeader title="数据总览" />
      <div className={styles.kpiGrid}>
        {kpis.map((k) => (
          <div className={styles.kpi} key={k.label}>
            <div className={styles.kpiLabel}>{k.label}</div>
            <div className={styles.kpiValue}>{typeof k.value === 'number' ? formatNumber(k.value) : k.value}</div>
            <div className={styles.kpiSub}>{k.sub}</div>
          </div>
        ))}
      </div>

      <section className={styles.dialPanel} aria-label="仪表盘">
        <Dial label="CPU" value={m.system.cpu} text={`${m.system.cpu.toFixed(0)}%`} />
        <Dial label="内存" value={m.system.memory} text={`${m.system.memory.toFixed(0)}%`} />
        <Dial label="磁盘" value={disk.used_pct} text={`${disk.used_pct.toFixed(0)}%`} sub={`剩余 ${formatBytes(disk.free_bytes)}`} />
        <Dial
          label="API P95 延迟"
          value={Math.min(100, m.system.latency_p95 / 10)}
          text={`${m.system.latency_p95.toFixed(0)}`}
          unit="ms"
        />
      </section>

      <div className={styles.layout}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section className={styles.panel}>
            <div className={styles.panelHead}>
              <div className={styles.panelTitle}>硬盘空间监控</div>
              <div className={styles.panelHint}>剩余可用 {formatBytes(disk.free_bytes)}</div>
            </div>
            <div className={styles.stack}>
              {parts.map((p) => (
                <div
                  key={p.label}
                  className={styles.stackPart}
                  style={{ width: `${Math.min(100, (p.value / total) * 100)}%`, background: p.color }}
                  title={`${p.label} ${formatBytes(p.value)}`}
                />
              ))}
            </div>
            <div className={styles.legend}>
              {parts.map((p) => (
                <div className={styles.legendItem} key={p.label}>
                  <span className={styles.swatch} style={{ background: p.color }} />
                  {p.label}
                  <span className={styles.legendValue}>{formatBytes(p.value)}</span>
                </div>
              ))}
              <div className={styles.legendItem}>
                <span className={styles.swatch} style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border-default)' }} />
                剩余可用
                <span className={styles.legendValue}>{formatBytes(disk.free_bytes)}</span>
              </div>
              <div className={styles.legendItem}>
                总容量
                <span className={styles.legendValue}>{formatBytes(disk.total_bytes)}</span>
              </div>
            </div>
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHead}>
              <div className={styles.panelTitle}>网络流量趋势（近 30 天）</div>
              <div className={styles.panelHint}>
                自启动累计 ↑{formatBytes(m.traffic.since_boot_upload)} ↓{formatBytes(m.traffic.since_boot_download)}
              </div>
            </div>
            <TrafficChart days={m.traffic.days} />
            <div className={styles.mini}>
              <span>累计请求 <strong>{formatNumber(m.traffic.requests)}</strong></span>
              <span>数据库体积 <strong>{formatBytes(m.storage.db_bytes)}</strong></span>
              <span>日志占用 <strong>{formatBytes(m.storage.logs_bytes)}</strong></span>
            </div>
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHead}>
              <div className={styles.panelTitle}>文件类型分布</div>
              <div className={styles.panelHint}>共 {formatNumber(typeTotal)} 个文件</div>
            </div>
            {m.types.length === 0 && <div className={styles.emptyChart}>暂无文件数据</div>}
            {m.types.slice(0, 8).map((t) => (
              <div className={styles.typeRow} key={t.ext || 'none'}>
                <span className={styles.typeLabel}>{(t.ext || '其他').toUpperCase()}</span>
                <span className={styles.track}>
                  <span className={styles.bar} style={{ width: `${(t.count / typeTotal) * 100}%` }} />
                </span>
                <span className={styles.typeValue}>
                  {formatNumber(t.count)} · {formatBytes(t.size)}
                </span>
              </div>
            ))}
          </section>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section className={styles.panel}>
            <div className={styles.panelHead}>
              <div className={styles.panelTitle}>系统负载与延迟</div>
            </div>
            <div className={styles.loadGrid}>
              <div className={styles.loadCell}>
                <div className={styles.loadLabel}>1 分钟 Load</div>
                <div className={styles.loadValue}>{m.system.load1.toFixed(2)}</div>
              </div>
              <div className={styles.loadCell}>
                <div className={styles.loadLabel}>5 分钟 Load</div>
                <div className={styles.loadValue}>{m.system.load5.toFixed(2)}</div>
              </div>
              <div className={styles.loadCell}>
                <div className={styles.loadLabel}>15 分钟 Load</div>
                <div className={styles.loadValue}>{m.system.load15.toFixed(2)}</div>
              </div>
            </div>
            <div className={styles.mini}>
              <span>采样点 <strong>{m.history.length}</strong></span>
              <span>上传流量 <strong>{formatBytes(o.traffic.today_upload)}</strong></span>
            </div>
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHead}>
              <div className={styles.panelTitle}>业务规模</div>
            </div>
            <div className={styles.legend} style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
              <Row label="班级数量" value={formatNumber(o.org.classes)} />
              <Row label="账号数量" value={formatNumber(o.org.accounts)} />
              <Row label="年级数量" value={formatNumber(o.org.grades)} />
              <Row label="团委人数" value={formatNumber(o.org.committees)} />
              <Row label="任务总数" value={`${formatNumber(o.org.active_tasks)} / ${formatNumber(o.org.tasks)}`} />
              <Row label="文件总数" value={formatNumber(o.org.files)} />
              <Row label="回收站" value={formatNumber(o.org.trash)} />
            </div>
          </section>
        </div>
      </div>
    </>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.legendItem}>
      {label}
      <span className={styles.legendValue}>{value}</span>
    </div>
  )
}

/** 270° 圆弧仪表：value 为 0~100 的占比，超过 80 用警示色。 */
function Dial({ label, value, text, unit, sub }: { label: string; value: number; text: string; unit?: string; sub?: string }) {
  const pct = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0))
  const r = 44
  const c = 2 * Math.PI * r
  const arc = c * 0.75
  const tone = pct >= 90 ? 'var(--color-status-danger)' : pct >= 80 ? 'var(--color-status-warning)' : 'var(--color-text-primary)'
  return (
    <div className={styles.dial}>
      <svg viewBox="0 0 120 120" className={styles.dialSvg} role="img" aria-label={`${label} ${text}${unit ?? ''}`}>
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke="var(--color-border-default)"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${arc} ${c}`}
          transform="rotate(135 60 60)"
        />
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke={tone}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${(arc * pct) / 100} ${c}`}
          transform="rotate(135 60 60)"
          className={styles.dialValueArc}
        />
        <text x="60" y="62" textAnchor="middle" className={styles.dialText}>
          {text}
          {unit && <tspan className={styles.dialUnit}> {unit}</tspan>}
        </text>
      </svg>
      <div className={styles.dialLabel}>{label}</div>
      {sub && <div className={styles.dialSub}>{sub}</div>}
    </div>
  )
}

function TrafficChart({ days }: { days: DashboardMetrics['traffic']['days'] }) {
  if (days.length < 2) {
    const today = days[0]
    return (
      <div className={styles.emptyChart}>
        {today ? (
          <span>
            今日上传 {formatBytes(today.upload_bytes)} · 下载 {formatBytes(today.download_bytes)}
            <span style={{ display: 'block', marginTop: 6, fontSize: 11 }}>跨天累计后自动生成 30 天趋势曲线</span>
          </span>
        ) : (
          '暂无流量数据'
        )}
      </div>
    )
  }
  const width = 640
  const height = 150
  const max = Math.max(1, ...days.map((d) => Math.max(d.upload_bytes, d.download_bytes)))
  const step = days.length > 1 ? width / (days.length - 1) : width
  const path = (key: 'upload_bytes' | 'download_bytes') =>
    days.map((d, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${(height - (d[key] / max) * (height - 18) - 6).toFixed(1)}`).join(' ')
  return (
    <>
      <svg className={styles.chart} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img">
        {[0.25, 0.5, 0.75].map((p) => (
          <line key={p} x1={0} x2={width} y1={height * p} y2={height * p} stroke="var(--color-border-default)" strokeWidth="1" />
        ))}
        <path d={path('upload_bytes')} fill="none" stroke="var(--color-text-primary)" strokeWidth="1.6" />
        <path d={path('download_bytes')} fill="none" stroke="var(--color-text-muted)" strokeWidth="1.6" strokeDasharray="4 4" />
      </svg>
      <div className={styles.chartLegend}>
        <span>—— 上传</span>
        <span>---- 下载</span>
        <span style={{ marginLeft: 'auto' }}>
          {days[0]?.day} ~ {days[days.length - 1]?.day}
        </span>
      </div>
    </>
  )
}
