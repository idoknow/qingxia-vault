const TOKEN_KEY = 'qx.token'
const DEVICE_KEY = 'qx.device'

export class ApiError extends Error {
  code: string
  status: number
  constructor(message: string, code = 'ERROR', status = 0) {
    super(message)
    this.code = code
    this.status = status
  }
}

export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? ''
  } catch {
    return ''
  }
}

export function setToken(token: string) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* ignore */
  }
}

export function getDeviceId(): string {
  try {
    return sessionStorage.getItem(DEVICE_KEY) ?? ''
  } catch {
    return ''
  }
}

type Options = {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  raw?: BodyInit
  signal?: AbortSignal
  formData?: FormData
}

export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(options.headers ?? {}) }
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  const device = getDeviceId()
  if (device) headers['X-Device-Fpx'] = device

  let body: BodyInit | undefined
  if (options.formData) {
    body = options.formData
  } else if (options.raw !== undefined) {
    body = options.raw
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.body)
  }

  let response: Response
  try {
    response = await fetch(path, {
      method: options.method ?? (body ? 'POST' : 'GET'),
      headers,
      body,
      signal: options.signal,
      credentials: 'same-origin',
    })
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    throw new ApiError('网络连接失败，请检查网络后重试', 'NETWORK')
  }

  const contentType = response.headers.get('Content-Type') ?? ''
  if (!response.ok) {
    let message = `请求失败（${response.status}）`
    let code = 'ERROR'
    if (contentType.includes('application/json')) {
      try {
        const payload = await response.json()
        message = payload.error ?? message
        code = payload.code ?? code
      } catch {
        /* ignore */
      }
    }
    if (response.status === 401 || code === 'UNAUTHENTICATED') {
      setToken('')
      window.dispatchEvent(new CustomEvent('qx:unauthorized'))
    }
    if (code === 'ACCOUNT_BANNED') {
      setToken('')
      window.dispatchEvent(new CustomEvent('qx:account-banned', { detail: message }))
    }
    throw new ApiError(message, code, response.status)
  }
  if (response.status === 204) return undefined as T
  if (contentType.includes('application/json')) {
    const payload = await response.json()
    return payload.data as T
  }
  return (await response.blob()) as unknown as T
}

export async function apiBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  const headers: Record<string, string> = {}
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  const device = getDeviceId()
  if (device) headers['X-Device-Fpx'] = device
  const response = await fetch(path, { headers, signal })
  if (!response.ok) {
    let message = '文件获取失败'
    try {
      const payload = await response.json()
      message = payload.error ?? message
    } catch {
      /* ignore */
    }
    throw new ApiError(message, 'PREVIEW_FAILED', response.status)
  }
  return response.blob()
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

/** 请求一次性下载令牌并触发浏览器下载（token 5 分钟且仅可使用一次）。 */
export async function downloadFiles(
  fileIds: string[],
  mode: 'single' | 'zip' | 'encrypted_zip',
  password?: string,
  captchaTicket?: string,
) {
  const res = await api<{ token: string; url: string }>('/api/files/download-token', {
    method: 'POST',
    body: { file_ids: fileIds, mode, password },
    headers: captchaTicket ? { 'X-Captcha-Ticket': captchaTicket } : undefined,
  })
  const headers: Record<string, string> = {}
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  const device = getDeviceId()
  if (device) headers['X-Device-Fpx'] = device
  const response = await fetch(`/api/files/download?token=${encodeURIComponent(res.token)}`, { headers })
  if (!response.ok) {
    let message = '下载失败，链接可能已失效'
    try {
      const payload = await response.json()
      message = payload.error ?? message
    } catch {
      /* ignore */
    }
    throw new ApiError(message, 'DOWNLOAD_FAILED', response.status)
  }
  const blob = await response.blob()
  const disposition = response.headers.get('Content-Disposition') ?? ''
  const match = /filename\*=UTF-8''([^;]+)/i.exec(disposition)
  const filename = match ? decodeURIComponent(match[1]) : '青匣下载.zip'
  saveBlob(blob, filename)
}
