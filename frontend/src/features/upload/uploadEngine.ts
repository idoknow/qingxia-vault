import { api, ApiError } from '@/lib/api'
import type { FileItem, UploadInitResult } from '@/lib/types'
import type { UploadInitResult as Init } from '@/lib/types'

export type UploadStatus = 'waiting' | 'hashing' | 'uploading' | 'paused' | 'done' | 'error' | 'instant'

export interface UploadItem {
  id: string
  name: string
  size: number
  status: UploadStatus
  progress: number
  uploadedBytes: number
  speed: number
  error?: string
  fileNode?: FileItem
}

export interface UploadStats {
  totalFiles: number
  doneFiles: number
  totalBytes: number
  uploadedBytes: number
  speed: number
  etaSeconds: number
  active: boolean
}

interface HashPending {
  resolve: (hash: string) => void
  reject: (err: Error) => void
  onProgress?: (loaded: number) => void
}

const CHUNK_CONCURRENCY = 4

export class UploadEngine {
  private worker: Worker | null = null
  private seq = 0
  private pending = new Map<number, HashPending>()
  private files = new Map<string, File>()
  private items: UploadItem[] = []
  private listeners = new Set<(items: UploadItem[], stats: UploadStats) => void>()
  private paused = false
  private running = false
  private taskId: string
  private folderId: string
  private speedWindow: { t: number; bytes: number }[] = []

  constructor(taskId: string, folderId: string) {
    this.taskId = taskId
    this.folderId = folderId
  }

  setFolder(folderId: string) {
    this.folderId = folderId
  }

  subscribe(listener: (items: UploadItem[], stats: UploadStats) => void): () => void {
    this.listeners.add(listener)
    listener(this.snapshot(), this.stats())
    return () => this.listeners.delete(listener)
  }

  getItems() {
    return this.snapshot()
  }

  addFiles(files: File[]) {
    for (const file of files) {
      const id = `u_${++this.seq}_${Date.now()}`
      this.files.set(id, file)
      this.items.push({
        id,
        name: file.name,
        size: file.size,
        status: 'waiting',
        progress: 0,
        uploadedBytes: 0,
        speed: 0,
      })
    }
    this.emit()
  }

  remove(id: string) {
    this.files.delete(id)
    this.items = this.items.filter((i) => i.id !== id)
    this.emit()
  }

  pause() {
    this.paused = true
    this.items = this.items.map((i) => (i.status === 'uploading' || i.status === 'waiting' ? { ...i, status: 'paused' } : i))
    this.emit()
  }

  resume() {
    this.paused = false
    this.items = this.items.map((i) => (i.status === 'paused' ? { ...i, status: 'waiting' } : i))
    this.emit()
    void this.run()
  }

  async retry(id: string) {
    const item = this.items.find((i) => i.id === id)
    if (!item) return
    item.status = 'waiting'
    item.error = undefined
    item.progress = 0
    item.uploadedBytes = 0
    this.emit()
    void this.run()
  }

  start() {
    this.paused = false
    void this.run()
  }

  private async run() {
    if (this.running) return
    this.running = true
    try {
      for (const item of this.items) {
        if (this.paused) break
        if (item.status === 'done' || item.status === 'instant') continue
        if (item.status === 'uploading' || item.status === 'hashing') continue
        item.status = 'waiting'
        try {
          await this.uploadOne(item)
        } catch (err) {
          if (this.paused) {
            item.status = 'paused'
          } else {
            item.status = 'error'
            item.error = err instanceof ApiError ? err.message : err instanceof Error ? err.message : '上传失败'
          }
          this.emit()
        }
      }
    } finally {
      this.running = false
      // 关键：复位 running 后必须重新广播，否则 UI 拿到的 stats.active 一直为 true，
      // 上传完成的结果提示永远无法显示。
      this.emit()
    }
    if (!this.paused && this.items.some((i) => i.status === 'waiting')) {
      void this.run()
    }
  }

  private async uploadOne(item: UploadItem) {
    const file = this.files.get(item.id)
    if (!file) throw new Error('文件已被移除')
    item.status = 'hashing'
    this.emit()
    const sha = await this.hashFile(file, (loaded) => {
      item.progress = Math.min(0.02, (loaded / Math.max(1, file.size)) * 0.02)
      this.emit()
    })

    item.status = 'uploading'
    item.progress = 0.03
    this.emit()

    const init = await api<Init>('/api/upload/init', {
      method: 'POST',
      body: {
        task_id: this.taskId,
        filename: file.name,
        size: file.size,
        sha256: sha,
        folder_id: this.folderId,
      },
    })
    if (init.instant) {
      item.status = 'instant'
      item.progress = 1
      item.uploadedBytes = file.size
      item.fileNode = init.file
      this.emit()
      return
    }
    const uploaded = new Set(init.uploaded_chunks ?? [])
    const key = await importPayloadKey(init.payload_key)
    const total = init.total_chunks
    const chunkSize = init.chunk_size
    let sentBytes = file.size * (uploaded.size / Math.max(1, total))
    item.uploadedBytes = sentBytes
    item.progress = 0.05 + (uploaded.size / Math.max(1, total)) * 0.9
    this.emit()

    let cursor = 0
    const worker = async () => {
      while (true) {
        if (this.paused) return
        const index = cursor++
        if (index >= total) return
        if (uploaded.has(index)) continue
        const start = index * chunkSize
        const end = Math.min(start + chunkSize, file.size)
        const plain = await file.slice(start, end).arrayBuffer()
        const digest = await this.hashChunk(plain.slice(0))
        const iv = crypto.getRandomValues(new Uint8Array(12))
        let body: BodyInit = plain
        const headers: Record<string, string> = { 'X-Chunk-SHA256': digest, 'Content-Type': 'application/octet-stream' }
        if (key && globalThis.crypto?.subtle) {
          try {
            const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain)
            body = encrypted
            headers['X-Encrypted'] = '1'
            headers['X-Chunk-IV'] = toHex(iv)
          } catch {
            // 非安全上下文或浏览器不支持时回退为明文分片，服务端仍会加密落盘
          }
        }
        await api(`/api/upload/${init.upload_id}/chunk/${index}`, {
          method: 'PUT',
          raw: body,
          headers,
          signal: undefined,
        })
        sentBytes += end - start
        item.uploadedBytes = sentBytes
        item.progress = Math.min(0.97, 0.05 + (sentBytes / Math.max(1, file.size)) * 0.92)
        this.recordSpeed(end - start)
        this.emit()
        if (this.paused) return
      }
    }
    await Promise.all(Array.from({ length: Math.min(CHUNK_CONCURRENCY, total) }, () => worker()))
    if (this.paused) {
      item.status = 'paused'
      this.emit()
      return
    }
    const result = await api<{ file: FileItem }>(`/api/upload/${init.upload_id}/complete`, { method: 'POST' })
    item.fileNode = result.file
    item.status = 'done'
    item.progress = 1
    item.uploadedBytes = file.size
    item.speed = 0
    this.emit()
  }

  private recordSpeed(delta: number) {
    const now = performance.now()
    this.speedWindow.push({ t: now, bytes: delta })
    this.speedWindow = this.speedWindow.filter((p) => now - p.t < 4000)
  }

  private currentSpeed(): number {
    const now = performance.now()
    this.speedWindow = this.speedWindow.filter((p) => now - p.t < 4000)
    if (this.speedWindow.length === 0) return 0
    const total = this.speedWindow.reduce((sum, p) => sum + p.bytes, 0)
    const span = Math.max(500, now - this.speedWindow[0].t)
    return (total / span) * 1000
  }

  private snapshot(): UploadItem[] {
    return this.items.map((i) => ({ ...i }))
  }

  private stats(): UploadStats {
    const totalFiles = this.items.length
    const doneFiles = this.items.filter((i) => i.status === 'done' || i.status === 'instant').length
    const totalBytes = this.items.reduce((s, i) => s + i.size, 0)
    const uploadedBytes = this.items.reduce((s, i) => s + Math.min(i.uploadedBytes, i.size), 0)
    const speed = this.currentSpeed()
    // 单文件速度回填，用于逐项展示。
    this.items.forEach((i) => {
      i.speed = i.status === 'uploading' && speed > 0 ? speed / Math.max(1, this.items.filter((x) => x.status === 'uploading').length) : 0
    })
    const remaining = Math.max(0, totalBytes - uploadedBytes)
    const etaSeconds = speed > 1000 ? remaining / speed : 0
    return {
      totalFiles,
      doneFiles,
      totalBytes,
      uploadedBytes,
      speed,
      etaSeconds,
      active: this.running || this.items.some((i) => i.status === 'uploading' || i.status === 'hashing'),
    }
  }

  private emit() {
    const items = this.snapshot()
    const stats = this.stats()
    this.listeners.forEach((l) => l(items, stats))
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker
    const worker = new Worker(new URL('./sha256.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<{ type: string; id: number; hash?: string; message?: string; loaded?: number }>) => {
      const data = event.data
      const pending = this.pending.get(data.id)
      if (!pending) return
      if (data.type === 'progress') {
        pending.onProgress?.(data.loaded ?? 0)
        return
      }
      this.pending.delete(data.id)
      if (data.type === 'result' && data.hash) pending.resolve(data.hash)
      else pending.reject(new Error(data.message ?? '哈希计算失败'))
    }
    worker.onerror = () => {
      this.pending.forEach((p) => p.reject(new Error('哈希计算线程异常')))
      this.pending.clear()
      this.worker?.terminate()
      this.worker = null
    }
    this.worker = worker
    return worker
  }

  private hashFile(file: File, onProgress?: (loaded: number) => void): Promise<string> {
    const worker = this.ensureWorker()
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress })
      worker.postMessage({ type: 'file', id, file })
    })
  }

  private hashChunk(buffer: ArrayBuffer): Promise<string> {
    const worker = this.ensureWorker()
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      worker.postMessage({ type: 'chunk', id, buffer }, [buffer])
    })
  }

  dispose() {
    this.worker?.terminate()
    this.worker = null
    this.listeners.clear()
  }
}

async function importPayloadKey(hex: string): Promise<CryptoKey | null> {
  if (!hex || hex.length !== 64) return null
  // Web Crypto 的 subtle 仅在安全上下文（HTTPS / localhost）可用，
  // 通过局域网 IP 访问时缺失，此时回退到明文分片上传。
  if (!globalThis.crypto?.subtle) return null
  try {
    const raw = new Uint8Array(hex.match(/.{2}/g)!.map((h) => parseInt(h, 16)))
    return await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt'])
  } catch {
    return null
  }
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export function formatSpeed(bytesPerSecond: number): string {
  if (!bytesPerSecond) return '0 MB/s'
  return `${(bytesPerSecond / 1024 / 1024).toFixed(2)} MB/s`
}

export function formatEta(seconds: number): string {
  if (!seconds || seconds <= 0 || !Number.isFinite(seconds)) return '—'
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  return m > 0 ? `${m} 分 ${s} 秒` : `${s} 秒`
}

export type { UploadInitResult }
