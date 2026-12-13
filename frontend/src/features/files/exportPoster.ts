import type { Submission, Task } from '@/lib/types'

const BG = '#ffffff'
const INK = '#0a0a0a'
const MUTED = '#a1a1aa'
const LINE = '#e4e4e7'

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

async function loadImage(src: string): Promise<HTMLImageElement | null> {
  if (!src) return null
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

/** 生成黑白极简风格统计长图，用于工作群通报公示。 */
export async function exportTaskPoster(task: Task, rows: Submission[], schoolName: string, logoUrl: string) {
  const width = 1080
  const padding = 64
  const rowHeight = 46
  const listStart = 640
  const height = listStart + rows.length * rowHeight + 120
  const scale = 2
  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = height * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布')
  ctx.scale(scale, scale)
  ctx.fillStyle = BG
  ctx.fillRect(0, 0, width, height)
  ctx.textBaseline = 'alphabetic'

  // 页眉
  const logo = await loadImage(logoUrl)
  if (logo) {
    const size = 68
    ctx.save()
    ctx.beginPath()
    roundedRect(ctx, padding, padding, size, size, 16)
    ctx.clip()
    ctx.drawImage(logo, padding, padding, size, size)
    ctx.restore()
  }
  const brandX = logo ? padding + 88 : padding
  ctx.fillStyle = INK
  ctx.font = '600 30px "PingFang SC", "Noto Sans SC", sans-serif'
  ctx.fillText(schoolName || '学校团委', brandX, padding + 30)
  ctx.fillStyle = MUTED
  ctx.font = '400 14px "PingFang SC", "Noto Sans SC", sans-serif'
  ctx.fillText('青匣 · 文件收集统计公示', brandX, padding + 56)

  ctx.textAlign = 'right'
  ctx.fillStyle = MUTED
  ctx.font = '400 13px "PingFang SC", sans-serif'
  ctx.fillText(new Date().toLocaleString('zh-CN'), width - padding, padding + 26)
  ctx.textAlign = 'left'

  ctx.strokeStyle = LINE
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(padding, 172)
  ctx.lineTo(width - padding, 172)
  ctx.stroke()

  // 标题
  ctx.fillStyle = INK
  ctx.font = '600 42px "PingFang SC", "Noto Sans SC", sans-serif'
  wrapText(ctx, task.title, padding, 240, width - padding * 2, 52)
  ctx.fillStyle = MUTED
  ctx.font = '400 15px "PingFang SC", sans-serif'
  ctx.fillText(
    `${new Date(task.start_time).toLocaleDateString('zh-CN')} 起 至 ${new Date(task.end_time).toLocaleDateString('zh-CN')} 止`,
    padding,
    292,
  )

  // 完成率环形图
  const stats = task.stats
  const rate = stats.participants ? stats.completed / stats.participants : 0
  const cx = padding + 120
  const cy = 440
  const radius = 92
  ctx.lineWidth = 24
  ctx.strokeStyle = '#f0f0f2'
  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  ctx.stroke()
  ctx.strokeStyle = INK
  ctx.beginPath()
  ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * rate)
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.fillStyle = INK
  ctx.font = '600 44px "PingFang SC", sans-serif'
  ctx.fillText(`${Math.round(rate * 1000) / 10}%`, cx, cy + 8)
  ctx.fillStyle = MUTED
  ctx.font = '400 14px "PingFang SC", sans-serif'
  ctx.fillText('班级完成率', cx, cy + 34)
  ctx.textAlign = 'left'

  // KPI
  const kpis = [
    { label: '参与班级', value: stats.participants },
    { label: '已完成', value: stats.completed },
    { label: '进行中', value: stats.in_progress },
    { label: '未开始', value: stats.not_started },
    { label: '文件份数', value: stats.file_count },
  ]
  let kx = 340
  kpis.forEach((k) => {
    ctx.fillStyle = MUTED
    ctx.font = '400 14px "PingFang SC", sans-serif'
    ctx.fillText(k.label, kx, 392)
    ctx.fillStyle = INK
    ctx.font = '600 34px "PingFang SC", sans-serif'
    ctx.fillText(String(k.value), kx, 436)
    kx += 140
  })

  // 年级进度
  const gradeMap = new Map<string, { total: number; completed: number }>()
  rows.forEach((r) => {
    const item = gradeMap.get(r.grade) ?? { total: 0, completed: 0 }
    item.total++
    if (r.is_completed) item.completed++
    gradeMap.set(r.grade, item)
  })
  let gy = 520
  ctx.fillStyle = MUTED
  ctx.font = '400 13px "PingFang SC", sans-serif'
  ctx.fillText('各年级进度', padding, gy - 24)
  gradeMap.forEach((value, grade) => {
    ctx.fillStyle = INK
    ctx.font = '500 15px "PingFang SC", sans-serif'
    ctx.fillText(grade, padding, gy + 4)
    const trackX = padding + 110
    const trackW = width - padding * 2 - 200
    ctx.fillStyle = '#f0f0f2'
    roundedRect(ctx, trackX, gy - 8, trackW, 10, 5)
    ctx.fill()
    const pct = value.total ? value.completed / value.total : 0
    ctx.fillStyle = INK
    roundedRect(ctx, trackX, gy - 8, Math.max(6, trackW * pct), 10, 5)
    ctx.fill()
    ctx.fillStyle = MUTED
    ctx.font = '400 13px "PingFang SC", sans-serif'
    ctx.textAlign = 'right'
    ctx.fillText(`${value.completed}/${value.total}`, width - padding, gy + 4)
    ctx.textAlign = 'left'
    gy += 48
  })

  // 班级清单
  let ly = Math.max(listStart, gy + 40)
  ctx.strokeStyle = LINE
  ctx.beginPath()
  ctx.moveTo(padding, ly - 34)
  ctx.lineTo(width - padding, ly - 34)
  ctx.stroke()
  ctx.fillStyle = MUTED
  ctx.font = '400 12px "PingFang SC", sans-serif'
  ctx.fillText('年级', padding, ly - 14)
  ctx.fillText('班级', padding + 100, ly - 14)
  ctx.fillText('参与人', padding + 240, ly - 14)
  ctx.fillText('份数', padding + 460, ly - 14)
  ctx.fillText('完成时间', padding + 540, ly - 14)
  ctx.textAlign = 'right'
  ctx.fillText('状态', width - padding, ly - 14)
  ctx.textAlign = 'left'

  rows.forEach((r) => {
    ctx.fillStyle = MUTED
    ctx.font = '400 14px "PingFang SC", sans-serif'
    ctx.fillText(r.grade, padding, ly + 22)
    ctx.fillStyle = INK
    ctx.fillText(r.class_name, padding + 100, ly + 22)
    ctx.fillText(r.name || '—', padding + 240, ly + 22)
    ctx.fillText(String(r.file_count), padding + 460, ly + 22)
    ctx.fillStyle = MUTED
    ctx.fillText(r.completed_at ? new Date(r.completed_at).toLocaleString('zh-CN') : '—', padding + 540, ly + 22)
    ctx.textAlign = 'right'
    ctx.fillStyle = r.is_completed ? INK : MUTED
    ctx.fillText(r.is_completed ? '已完成' : '未完成', width - padding, ly + 22)
    ctx.textAlign = 'left'
    ctx.strokeStyle = '#f4f4f5'
    ctx.beginPath()
    ctx.moveTo(padding, ly + 36)
    ctx.lineTo(width - padding, ly + 36)
    ctx.stroke()
    ly += rowHeight
  })

  ctx.fillStyle = MUTED
  ctx.font = '400 12px "PingFang SC", sans-serif'
  ctx.fillText(`青匣 QingXia · 生成于 ${new Date().toLocaleString('zh-CN')} · 数据以系统实时记录为准`, padding, ly + 34)

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'))
  if (!blob) throw new Error('图片生成失败')
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${task.title}_统计长图.png`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number) {
  let line = ''
  let currentY = y
  for (const char of text) {
    const test = line + char
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, currentY)
      line = char
      currentY += lineHeight
    } else {
      line = test
    }
  }
  if (line) ctx.fillText(line, x, currentY)
}
