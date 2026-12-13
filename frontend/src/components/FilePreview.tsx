import { useEffect, useRef, useState } from 'react'
import { Download, FileQuestion } from 'lucide-react'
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

export function FilePreview({ file, onClose }: { file: FileItem | null; onClose: () => void }) {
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
      description={file ? `${(file.grade || '') + (file.class_name || '')} · ${formatBytes(file.size_bytes)} · ${formatDateTime(file.created_at)}` : ''}
      footer={
        file ? (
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
            下载原文件
          </Button>
        ) : null
      }
    >
      <div className={styles.viewer}>
        {state === 'loading' && <Spinner />}
        {state === 'ready' && (kind === 'pdf' || kind === 'office') && (
          <>
            <div className={styles.controls}>
              <Button disabled={!pdf || pageNumber <= 1} onClick={() => setPageNumber((n) => n - 1)}>上一页</Button>
              <span aria-live="polite">{pdf ? `${pageNumber} / ${pdf.numPages} 页` : '正在解析 PDF…'}</span>
              <Button disabled={!pdf || pageNumber >= pdf.numPages} onClick={() => setPageNumber((n) => n + 1)}>下一页</Button>
              <Button disabled={zoom <= 0.5} onClick={() => setZoom((n) => Math.max(0.5, n - 0.25))}>缩小</Button>
              <Button onClick={() => setZoom(1)}>适合宽度</Button>
              <Button disabled={zoom >= 2} onClick={() => setZoom((n) => Math.min(2, n + 0.25))}>放大</Button>
            </div>
            {(!pdf || rendering) && <span role="status">正在渲染…</span>}
          </>
        )}
        {state === 'error' && (
          <div className={styles.message}>
            <FileQuestion size={26} strokeWidth={1.4} style={{ marginBottom: 10 }} />
            <div>{message}</div>
            <Button onClick={() => setRetry((n) => n + 1)}>重试预览</Button>
          </div>
        )}
        {state === 'ready' && kind === 'image' && <img className={styles.image} src={imageUrl} alt={file?.name ?? ''} />}
        {state === 'ready' && kind === 'text' && <pre className={styles.text}>{text}</pre>}
        {state === 'ready' && (kind === 'pdf' || kind === 'office') && (
          <div className={styles.canvasWrap} ref={canvasHost} />
        )}
      </div>

      {file && (
        <>
          <div className={styles.sectionTitle} style={{ marginTop: 24 }}>
            文件详情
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
            <dd>{(file.ext || '—').toUpperCase()} · {file.mime_type || '未知 MIME'}</dd>
            <dt>文件大小</dt>
            <dd>{formatBytes(file.size_bytes)}</dd>
            <dt>上传时间</dt>
            <dd>{formatDateTime(file.created_at)}</dd>
            <dt>逻辑路径</dt>
            <dd className={styles.mono}>{file.logical_path || '—'}</dd>
            <dt>SHA-256</dt>
            <dd className={styles.mono}>{file.sha256 || '—'}</dd>
          </dl>
        </>
      )}
    </Drawer>
  )
}
