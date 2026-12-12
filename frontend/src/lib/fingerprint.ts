/**
 * 浏览器指纹采集：Canvas / WebGL / AudioContext / 屏幕 / 时区 / 字体 / 硬件并发。
 * 结果哈希后作为 X-Device-Fpx 上报，用于失败锁定与双维度封禁。
 */
const DEVICE_KEY = 'qx.device'

export async function ensureFingerprint(): Promise<string> {
  try {
    const cached = sessionStorage.getItem(DEVICE_KEY)
    if (cached) return cached
  } catch {
    /* ignore */
  }
  const raw = await collect()
  const hash = await sha256(raw)
  try {
    sessionStorage.setItem(DEVICE_KEY, hash)
  } catch {
    /* ignore */
  }
  return hash
}

export function cachedFingerprint(): string {
  try {
    return sessionStorage.getItem(DEVICE_KEY) ?? ''
  } catch {
    return ''
  }
}

async function collect(): Promise<string> {
  const parts: string[] = []
  const nav = navigator
  parts.push(nav.userAgent, nav.language, (nav.languages ?? []).join(','), nav.platform ?? '')
  parts.push(String(screen.width), String(screen.height), String(screen.colorDepth), String(window.devicePixelRatio || 1))
  parts.push(Intl.DateTimeFormat().resolvedOptions().timeZone ?? '')
  parts.push(String(nav.hardwareConcurrency ?? 0))
  parts.push(String((nav as unknown as { deviceMemory?: number }).deviceMemory ?? 0))
  parts.push(String(new Date().getTimezoneOffset()))
  parts.push(canvasSignature())
  parts.push(webglSignature())
  parts.push(audioSignature())
  parts.push(fontSignature())
  return parts.join('|')
}

function canvasSignature(): string {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 60
    const ctx = canvas.getContext('2d')
    if (!ctx) return 'no-canvas'
    ctx.textBaseline = 'top'
    ctx.font = '14px "PingFang SC", "Noto Sans SC", sans-serif'
    ctx.fillStyle = '#0a0a0a'
    ctx.fillRect(0, 0, 240, 60)
    ctx.fillStyle = 'rgba(255,255,255,0.9)'
    ctx.fillText('青匣 QingXia 设备指纹 2026', 4, 8)
    const gradient = ctx.createLinearGradient(0, 0, 240, 60)
    gradient.addColorStop(0, 'rgba(255,255,255,0.08)')
    gradient.addColorStop(1, 'rgba(255,255,255,0.32)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 240, 60)
    return canvas.toDataURL()
  } catch {
    return 'canvas-error'
  }
}

function webglSignature(): string {
  try {
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl') as WebGLRenderingContext | null
    if (!gl) return 'no-webgl'
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    const vendor = info ? gl.getParameter(info.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR)
    const renderer = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
    return `${vendor}~${renderer}`
  } catch {
    return 'webgl-error'
  }
}

function audioSignature(): string {
  try {
    const Ctor = window.OfflineAudioContext || (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext
    if (!Ctor) return 'no-audio'
    const ctx = new Ctor(1, 44100, 44100)
    const oscillator = ctx.createOscillator()
    oscillator.type = 'triangle'
    oscillator.frequency.value = 880
    const gain = ctx.createGain()
    gain.gain.value = 0.12
    oscillator.connect(gain)
    gain.connect(ctx.destination)
    oscillator.start(0)
    let result = 'audio-pending'
    ctx.startRendering().then((buffer) => {
      const data = buffer.getChannelData(0)
      let sum = 0
      for (let i = 0; i < data.length; i += 97) sum += Math.abs(data[i])
      result = sum.toFixed(4)
    })
    return result
  } catch {
    return 'audio-error'
  }
}

const FONT_LIST = [
  'Arial', 'Helvetica', 'Times New Roman', 'Courier New', 'Georgia', 'Verdana',
  'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'SimSun', 'Noto Sans SC',
]

function fontSignature(): string {
  try {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) return 'no-fonts'
    const base = 'mmmmmmmmmmlli'
    ctx.font = '72px monospace'
    const baseWidth = ctx.measureText(base).width
    return FONT_LIST.map((font) => {
      ctx.font = `72px "${font}", monospace`
      return `${font}:${(ctx.measureText(base).width - baseWidth).toFixed(1)}`
    }).join(',')
  } catch {
    return 'font-error'
  }
}

async function sha256(input: string): Promise<string> {
  try {
    const data = new TextEncoder().encode(input)
    const digest = await crypto.subtle.digest('SHA-256', data)
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    let h1 = 0x811c9dc5
    let h2 = 0x1000193
    for (let i = 0; i < input.length; i++) {
      h1 = (h1 ^ input.charCodeAt(i)) >>> 0
      h1 = Math.imul(h1, 16777619) >>> 0
      h2 = (h2 + input.charCodeAt(i) * (i + 7)) >>> 0
    }
    return (h1.toString(16) + h2.toString(16)).padStart(32, '0').slice(0, 32)
  }
}
