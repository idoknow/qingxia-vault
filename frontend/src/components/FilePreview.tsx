import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, FileQuestion, Maximize2, RotateCw, ZoomIn, ZoomOut } from 'lucide-react'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { apiBlob, downloadFiles } from '@/lib/api'
import { formatBytes, formatDateTime } from '@/lib/format'
import { Button } from '@/components/Button'
import { Drawer } from '@/components/Modal'
import { Spinner } from '@/components/Common'
import type { FileItem } from '@/lib/types'
import styles from './FilePreview.module.css'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker

const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif'])
const TEXT_EXT = new Set(['txt', 'md', 'csv'])
const OFFICE_EXT = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'])

export function FilePreview({
  file,
  onClose,
  files,
  onNavigate,
}: {
  file: FileItem | null
  onClose: () => void
  /** 同一列表中的文件，用于「上一个 / 下一个」切换 */
  files?: FileItem[]
  onNavigate?: (file: FileItem) => void
}) {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [message, setMessage] = useState('')
  const [text, setText] = useState('')
  const [imageUrl, setImageUrl] = useState('')
  const [pdfData, setPdfData] = useState<ArrayBuffer | null>(null)
  const canvasHost = useRef<HTMLDivElement | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [pdf, setPdf] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  const [pageNumber, setPageNumber] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [rendering, setRendering] = useState(false)
  const [retry, setRetry] = useState(0)
  const [imgZoom, setImgZoom] = useState(1)
  const [rotate, setRotate] = useState(0)

  const index = file && files ? files.findIndex((f) => f.id === file.id) : -1
  const prevFile = index > 0 && files ? files[index - 1] : null
  const nextFile = index >= 0 && files && index < files.length - 1 ? files[index + 1] : null

  // 左右方向键切换文件（输入框内不响应）
  useEffect(() => {
    if (!file || !onNavigate) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
      if (e.key === 'ArrowLeft' && prevFile) onNavigate(prevFile)
      if (e.key === 'ArrowRight' && nextFile) onNavigate(nextFile)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [file, prevFile, nextFile, onNavigate])

  useEffect(() => {
    if (!file) return
    let cancelled = false
    let objectUrl = ''
    setState('loading')
    setMessage('')
    setText('')
    setPdfData(null)
    setPdf(null)
    setPageNumber(1)
    setZoom(1)
    setImgZoom(1)
    setRotate(0)
    setImageUrl('')

    const ext = (file.ext || '').toLowerCase()
    const kind = ext === 'pdf' ? 'pdf' : IMAGE_EXT.has(ext) ? 'image' : TEXT_EXT.has(ext) ? 'text' : OFFICE_EXT.has(ext) ? 'office' : 'none'

    if (kind === 'none') {
      setState('error')
      setMessage('该格式暂不支持在线预览，请下载后查看。')
      return
    }

    void (async () => {
      try {
        const blob = await apiBlob(`/api/files/${file.id}/preview`)
        if (cancelled) return
        if (kind === 'image') {
          objectUrl = URL.createObjectURL(blob)
          setImageUrl(objectUrl)
        } else if (kind === 'text') {
          const content = await blob.text()
          if (cancelled) return
          setText(content.length > 400_000 ? `${content.slice(0, 400_000)}\n\n…（内容过长，仅展示前 40 万字符）` : content)
        } else {
          const buffer = await blob.arrayBuffer()
          if (cancelled) return
          setPdfData(buffer)
        }
        setState('ready')
      } catch (err) {
        if (cancelled) return
        setState('error')
        setMessage(err instanceof Error ? err.message : '预览加载失败')
      }
    })()

    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [file, retry])

  useEffect(() => {
    if (!file || !pdfData) return
    let cancelled = false
    const task = pdfjsLib.getDocument({ data: pdfData.slice(0) })
    void task.promise.then((doc) => {
      if (!cancelled) setPdf(doc)
    }).catch(() => {
      if (!cancelled) {
        setState('error')
        setMessage('PDF 无法打开：文件可能损坏或需要密码，请下载后查看。')
      }
    })
    return () => {
      cancelled = true
      void task.destroy()
    }
  }, [pdfData, file])

  useEffect(() => {
    if (!file || !pdf || !canvasHost.current) return
    let cancelled = false
    const host = canvasHost.current
    host.innerHTML = ''
    let renderTask: pdfjsLib.RenderTask | undefined
    setRendering(true)
    void (async () => {
      try {
          const page = await pdf.getPage(pageNumber)
          if (cancelled) return
          const natural = page.getViewport({ scale: 1 })
          const scale = Math.min(host.clientWidth || 600, 1200) / natural.width * zoom
          const ratio = Math.min(window.devicePixelRatio || 1, 2)
          const viewport = page.getViewport({ scale: scale * ratio })
          const canvas = document.createElement('canvas')
          canvas.width = viewport.width
          canvas.height = viewport.height
          canvas.style.width = `${viewport.width / ratio}px`
          canvas.style.height = `${viewport.height / ratio}px`
          canvas.setAttribute('aria-label', `第 ${pageNumber} 页`)
          const ctx = canvas.getContext('2d')
          if (!ctx) throw new Error('Canvas unavailable')
          renderTask = page.render({ canvasContext: ctx, viewport })
          await renderTask.promise
          if (cancelled) return
          host.appendChild(canvas)
      } catch {
        if (!cancelled) {
          setState('error')
          setMessage('PDF 渲染失败，可尝试下载后查看。')
        }
      } finally {
        if (!cancelled) setRendering(false)
      }
    })()
    return () => {
      cancelled = true
      renderTask?.cancel()
      host.innerHTML = ''
    }
  }, [pdf, pageNumber, zoom, file])

  const ext = (file?.ext || '').toLowerCase()
  const kind = ext === 'pdf' ? 'pdf' : IMAGE_EXT.has(ext) ? 'image' : TEXT_EXT.has(ext) ? 'text' : OFFICE_EXT.has(ext) ? 'office' : 'none'

  return (
    <Drawer
      open={Boolean(file)}
      onClose={onClose}
      wide
      title={file?.name ?? ''}
      description={file ? [(file.grade || '') + (file.class_name || ''), file.owner_name, formatBytes(file.size_bytes), formatDateTime(file.created_at)].filter(Boolean).join(' · ') : ''}
      footer={
        file ? (
          <div className={styles.footer}>
            {files && files.length > 1 && onNavigate && (
              <div className={styles.navGroup}>
                <Button variant="secondary" icon={<ChevronLeft size={15} />} disabled={!prevFile} onClick={() => prevFile && onNavigate(prevFile)}>
                  上一个
                </Button>
                <span className={styles.navCount}>{index + 1} / {files.length}</span>
                <Button variant="secondary" disabled={!nextFile} onClick={() => nextFile && onNavigate(nextFile)}>
                  下一个 <ChevronRight size={15} />
                </Button>
              </div>
            )}
            <Button
              variant="primary"
              loading={downloading}
              icon={<Download size={16} />}
              onClick={async () => {
                setDownloading(true)
                try {
                  await downloadFiles([file.id], 'single')
                } finally {
                  setDownloading(false)
                }
              }}
            >
              下载
            </Button>
          </div>
        ) : null
      }
    >
      <div className={styles.viewer}>
        {state === 'loading' && <Spinner />}
        {state === 'ready' && (kind === 'pdf' || kind === 'office') && (
          <>
            <div className={styles.controls}>
              <div className={styles.controlGroup}>
                <button type="button" className={styles.ctrl} aria-label="上一页" disabled={!pdf || pageNumber <= 1} onClick={() => setPageNumber((n) => n - 1)}><ChevronLeft size={15} /></button>
                <span className={styles.ctrlText} aria-live="polite">{pdf ? `${pageNumber} / ${pdf.numPages}` : '解析中…'}</span>
                <button type="button" className={styles.ctrl} aria-label="下一页" disabled={!pdf || pageNumber >= pdf.numPages} onClick={() => setPageNumber((n) => n + 1)}><ChevronRight size={15} /></button>
              </div>
              <div className={styles.controlGroup}>
                <button type="button" className={styles.ctrl} aria-label="缩小" disabled={zoom <= 0.5} onClick={() => setZoom((n) => Math.max(0.5, n - 0.25))}><ZoomOut size={15} /></button>
                <span className={styles.ctrlText}>{Math.round(zoom * 100)}%</span>
                <button type="button" className={styles.ctrl} aria-label="放大" disabled={zoom >= 3} onClick={() => setZoom((n) => Math.min(3, n + 0.25))}><ZoomIn size={15} /></button>
                <button type="button" className={styles.ctrl} aria-label="适合宽度" onClick={() => setZoom(1)}><Maximize2 size={14} /></button>
              </div>
            </div>
            {(!pdf || rendering) && <span role="status" className={styles.status}>正在渲染…</span>}
          </>
        )}
        {state === 'error' && (
          <div className={styles.message}>
            <FileQuestion size={26} strokeWidth={1.4} style={{ marginBottom: 10 }} />
            <div>{message}</div>
            <Button onClick={() => setRetry((n) => n + 1)}>重试预览</Button>
          </div>
        )}
        {state === 'ready' && kind === 'image' && (
          <>
            <div className={styles.controls}>
              <div className={styles.controlGroup}>
                <button type="button" className={styles.ctrl} aria-label="缩小" disabled={imgZoom <= 0.25} onClick={() => setImgZoom((n) => Math.max(0.25, n - 0.25))}><ZoomOut size={15} /></button>
                <span className={styles.ctrlText}>{Math.round(imgZoom * 100)}%</span>
                <button type="button" className={styles.ctrl} aria-label="放大" disabled={imgZoom >= 4} onClick={() => setImgZoom((n) => Math.min(4, n + 0.25))}><ZoomIn size={15} /></button>
                <button type="button" className={styles.ctrl} aria-label="适应窗口" onClick={() => { setImgZoom(1); setRotate(0) }}><Maximize2 size={14} /></button>
                <button type="button" className={styles.ctrl} aria-label="旋转" onClick={() => setRotate((r) => (r + 90) % 360)}><RotateCw size={14} /></button>
              </div>
            </div>
            <div className={styles.imageStage} data-zoomed={imgZoom !== 1 ? 'true' : undefined} onDoubleClick={() => setImgZoom((n) => (n === 1 ? 2 : 1))}>
              <img
                className={styles.image}
                src={imageUrl}
                alt={file?.name ?? ''}
                style={
                  imgZoom === 1
                    ? { transform: `rotate(${rotate}deg)` }
                    : { transform: `rotate(${rotate}deg)`, width: `${imgZoom * 100}%`, maxWidth: 'none', maxHeight: 'none' }
                }
                draggable={false}
              />
            </div>
          </>
        )}
        {state === 'ready' && kind === 'text' && <pre className={styles.text}>{text}</pre>}
        {state === 'ready' && (kind === 'pdf' || kind === 'office') && (
          <div className={styles.canvasWrap} ref={canvasHost} />
        )}
      </div>

      {file && (
        <>
          <div className={styles.sectionTitle} style={{ marginTop: 20 }}>
            文件信息
          </div>
          <dl className={styles.meta}>
            <dt>文件名称</dt>
            <dd>{file.name}</dd>
            <dt>上传者</dt>
            <dd>
              {file.owner_name || '—'}
              {file.owner_student_no ? ` · ${file.owner_student_no}` : ''}
            </dd>
            <dt>所属班级</dt>
            <dd>{(file.grade || '—') + (file.class_name || '')}</dd>
            <dt>所属任务</dt>
            <dd>{file.task_title || '—'}</dd>
            <dt>文件类型</dt>
            <dd>{(file.ext || '—').toUpperCase()}</dd>
            <dt>文件大小</dt>
            <dd>{formatBytes(file.size_bytes)}</dd>
            <dt>上传时间</dt>
            <dd>{formatDateTime(file.created_at)}</dd>
          </dl>
        </>
      )}
    </Drawer>
  )
}
