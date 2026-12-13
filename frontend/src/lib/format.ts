export function formatBytes(bytes: number | undefined | null, digits = 1): string {
  const n = Number(bytes ?? 0)
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = n
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx++
  }
  return `${value.toFixed(idx === 0 ? 0 : digits)} ${units[idx]}`
}

export function formatNumber(n: number | undefined | null): string {
  return Number(n ?? 0).toLocaleString('zh-CN')
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatDate(value?: string | null): string {
  return formatDateTime(value).slice(0, 10)
}

export function toLocalInput(value?: string | null): string {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function fromLocalInput(value: string): string {
  if (!value) return ''
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString()
}

export function remainText(until?: string | null): string {
  if (!until) return '—'
  const diff = new Date(until).getTime() - Date.now()
  if (diff <= 0) return '已截止'
  const days = Math.floor(diff / 86400000)
  const hours = Math.floor((diff % 86400000) / 3600000)
  if (days > 0) return `${days} 天 ${hours} 小时`
  const mins = Math.floor((diff % 3600000) / 60000)
  return hours > 0 ? `${hours} 小时 ${mins} 分` : `${mins} 分`
}

export function countdownText(expiresAt?: string | null): string {
  if (!expiresAt) return '—'
  const diff = new Date(expiresAt).getTime() - Date.now()
  if (diff <= 0) return '会话已过期'
  const h = Math.floor(diff / 3600000)
  const m = Math.floor((diff % 3600000) / 60000)
  const s = Math.floor((diff % 60000) / 1000)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function taskProgress(task: { stats?: { participants: number; completed: number } }): number {
  const p = task.stats?.participants ?? 0
  return p === 0 ? 0 : Math.round(((task.stats?.completed ?? 0) / p) * 1000) / 10
}

export function extLabel(ext?: string): string {
  if (!ext) return '—'
  return ext.toUpperCase()
}

export function maskSecret(value: string): string {
  if (value.length <= 4) return '••••'
  return `${value.slice(0, 2)}${'•'.repeat(Math.max(4, value.length - 4))}${value.slice(-2)}`
}

export const CATEGORY_LABEL: Record<string, string> = {
  UPLOAD: '上传日志',
  LOGIN: '登录日志',
  TASK: '任务操作',
  CONFIG: '修改配置',
  FILE: '文件操作',
  SECURITY: '安全拦截',
}

export const ROLE_LABEL: Record<string, string> = {
  super_admin: '超级管理员',
  committee: '团委',
  secretary: '团支书',
  member: '团员',
  activist: '入团积极分子',
}

export function gradeOptions(): string[] {
  const year = new Date().getFullYear()
  return [year + 1, year, year - 1, year - 2].map((y) => `${y}级`)
}

/** 任务是否已结束：手动结束 / 归档，或截止时间已过。 */
export function isTaskEnded(task: { status: string; end_time: string }): boolean {
  return task.status !== 'active' || new Date(task.end_time).getTime() <= Date.now()
}
