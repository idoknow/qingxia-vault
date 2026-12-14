import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, CircleAlert, FolderUp, Pause, Play, RotateCcw, Trash2, UploadCloud, X } from 'lucide-react'
import { Button } from '@/components/Button'
import { cx } from '@/lib/cx'
import { formatBytes } from '@/lib/format'
import { toast } from '@/stores/ui'
import { UploadEngine, formatEta, formatSpeed, type UploadItem, type UploadStats } from './uploadEngine'
import styles from './UploadPanel.module.css'

interface Props {
  taskId: string
  folderId: string
  disabled?: boolean
  allowedExtensions?: string[]
  maxBytes?: number
  onUploaded?: (file: UploadItem) => void
  /** 本批次全部文件处理结束（且至少有一个成功）时触发 */
  onBatchDone?: (succeeded: number) => void
}

const EMPTY_STATS: UploadStats = {
  totalFiles: 0,
  doneFiles: 0,
  totalBytes: 0,
  uploadedBytes: 0,
  speed: 0,
  etaSeconds: 0,
  active: false,
}

export function UploadPanel({ taskId, folderId, disabled, allowedExtensions = [], maxBytes, onUploaded, onBatchDone }: Props) {
  const engineRef = useRef<UploadEngine | null>(null)
  const [items, setItems] = useState<UploadItem[]>([])
  const [stats, setStats] = useState<UploadStats>(EMPTY_STATS)
  const [dragOver, setDragOver] = useState(false)
  // 是否已点击「开始上传」：选择文件只入队，必须手动确认才开始传输
  const [started, setStarted] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const dirInputRef = useRef<HTMLInputElement | null>(null)
  const notifiedRef = useRef<Set<string>>(new Set())
  const batchDoneRef = useRef(0)
  const onBatchDoneRef = useRef(onBatchDone)
  onBatchDoneRef.current = onBatchDone

  useEffect(() => {
    const engine = new UploadEngine(taskId, folderId)
    engineRef.current = engine
    const unsubscribe = engine.subscribe((next, nextStats) => {
      setItems(next)
      setStats(nextStats)
      next.forEach((item) => {
        if ((item.status === 'done' || item.status === 'instant') && !notifiedRef.current.has(item.id)) {
          notifiedRef.current.add(item.id)
          batchDoneRef.current += 1
          onUploaded?.(item)
        }
      })
      const busy = next.some((i) => i.status === 'waiting' || i.status === 'hashing' || i.status === 'uploading')
      if (!busy && batchDoneRef.current > 0) {
        const n = batchDoneRef.current
        batchDoneRef.current = 0
        onBatchDoneRef.current?.(n)
      }
    })
    return () => {
      unsubscribe()
      engine.dispose()
      engineRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId])

  useEffect(() => {
    engineRef.current?.setFolder(folderId)
  }, [folderId])

  const addFiles = (files: File[]) => {
    if (disabled) return
    const accepted: File[] = []
    let rejected = 0
    for (const f of files) {
      const ext = (f.name.split('.').pop() ?? '').toLowerCase()
      if (allowedExtensions.length > 0 && !allowedExtensions.includes(ext)) {
        rejected++
        continue
      }
      if (maxBytes && f.size > maxBytes) {
        rejected++
        continue
      }
      accepted.push(f)
    }
    if (rejected > 0) {
      toast.error(`已跳过 ${rejected} 个不符合格式或超出大小限制的文件`)
    }
    if (accepted.length === 0) return
    // 只入队，不自动上传
    engineRef.current?.addFiles(accepted)
    setStarted(false)
  }

  const startUpload = () => {
    if (disabled || items.length === 0) return
    setStarted(true)
    engineRef.current?.start()
  }

  const retryFailed = () => {
    const failedItems = items.filter((i) => i.status === 'error')
    if (failedItems.length === 0) return
    setStarted(true)
    failedItems.forEach((i) => void engineRef.current?.retry(i.id))
  }

  const clearFinished = () => {
    items
      .filter((i) => i.status === 'done' || i.status === 'instant')
      .forEach((i) => engineRef.current?.remove(i.id))
  }

  const clearQueue = () => {
    items.forEach((i) => engineRef.current?.remove(i.id))
    setStarted(false)
  }

  const walkEntry = async (entry: FileSystemEntry, out: File[]) => {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry
      const file = await new Promise<File>((resolve, reject) => fileEntry.file(resolve, reject))
      out.push(file)
      return
    }
    if (entry.isDirectory) {
      const dir = entry as FileSystemDirectoryEntry
      const reader = dir.createReader()
      const readBatch = () =>
        new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
      let batch = await readBatch()
      while (batch.length > 0) {
        for (const child of batch) await walkEntry(child, out)
        batch = await readBatch()
      }
    }
  }

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    if (disabled) return
    const dt = e.dataTransfer
    const files: File[] = []
    const entries: FileSystemEntry[] = []
    for (const item of Array.from(dt.items ?? [])) {
      const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.()
      if (entry) entries.push(entry)
    }
    if (entries.length > 0) {
      for (const entry of entries) await walkEntry(entry, files)
    } else {
      files.push(...Array.from(dt.files))
    }
    addFiles(files)
  }

  const progress = stats.totalBytes > 0 ? Math.round((stats.uploadedBytes / stats.totalBytes) * 1000) / 10 : 0
  const failed = items.filter((i) => i.status === 'error').length
  const waiting = items.filter((i) => i.status === 'waiting').length
  const finished = started && !stats.active && items.length > 0
  // 未选文件时不显示任何上传按钮；选了文件但还没开始 -> 显示「开始上传」
  const showStart = items.length > 0 && !started

  return (
    <div className={styles.panel}>
      <div
        className={cx(styles.drop, dragOver && styles.dropActive, disabled && styles.dropDisabled)}
        onClick={() => !disabled && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          if (!disabled) setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        <div className={styles.dropIcon}>
          <UploadCloud size={22} strokeWidth={1.6} />
        </div>
        <div className={styles.dropTitle}>拖拽文件或文件夹到此处，或点此选择</div>
        <div className={styles.dropHint}>
          支持批量多选与多级文件夹 · 分块 4MB · 分片 AES-GCM 加密 · 断点续传
          {allowedExtensions.length > 0 ? ` · 仅允许 ${allowedExtensions.map((e) => '.' + e).join('、')}` : ''}
        </div>
        <div className={styles.dropActions} onClick={(e) => e.stopPropagation()}>
          <Button size="sm" variant="secondary" icon={<FolderUp size={14} />} onClick={() => dirInputRef.current?.click()} disabled={disabled}>
            选择文件夹
          </Button>
          <Button size="sm" variant="secondary" icon={<UploadCloud size={14} />} onClick={() => inputRef.current?.click()} disabled={disabled}>
            选择文件
          </Button>
        </div>
        <input
          ref={inputRef}
          type="file"
          multiple
          className={styles.hidden}
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
        <input
          ref={dirInputRef}
          type="file"
          multiple
          className={styles.hidden}
          // @ts-expect-error 目录选择为非标准属性
          webkitdirectory="true"
          directory=""
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
      </div>

      {/* 已选文件、但还没开始上传：只展示队列 + 「开始上传」 */}
      {showStart && (
        <>
          <div className={styles.queueBar}>
            <div className={styles.queueInfo}>
              <span className={styles.queueTitle}>
                已选择 {stats.totalFiles} 个文件 · {formatBytes(stats.totalBytes)}
              </span>
              <span className={styles.queueHint}>确认无误后点击「开始上传」；上传前可随时移除</span>
            </div>
            <div className={styles.queueActions}>
              <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={clearQueue}>
                清空
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon={<Play size={14} />}
                disabled={disabled || waiting === 0}
                onClick={startUpload}
              >
                开始上传
              </Button>
            </div>
          </div>

          <div className={styles.list}>
            {items.map((item) => (
              <div className={styles.item} key={item.id}>
                <div>
                  <div className={styles.fileName}>{item.name}</div>
                  <div className={styles.fileMeta}>
                    <span>{formatBytes(item.size)}</span>
                    <span>待上传</span>
                  </div>
                </div>
                <div className={styles.track}>
                  <div className={styles.bar} style={{ width: '0%' }} />
                </div>
                <div className={styles.status}>等待中</div>
                <div>
                  <button className={styles.remove} onClick={() => engineRef.current?.remove(item.id)} aria-label="移除">
                    <X size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* 已开始上传：进度、逐项状态与最终结果 */}
      {started && (
        <>
          <div className={styles.summary}>
            <div className={styles.summaryMain}>
              <span className={styles.percent}>{progress}%</span>
              <div className={styles.summaryMeta}>
                <span>
                  {stats.doneFiles} / {stats.totalFiles} 个文件
                </span>
                <span>
                  {formatBytes(stats.uploadedBytes)} / {formatBytes(stats.totalBytes)}
                </span>
                <span>{formatSpeed(stats.speed)}</span>
                <span>剩余 {formatEta(stats.etaSeconds)}</span>
                {failed > 0 && <span style={{ color: 'var(--color-status-danger)' }}>{failed} 个失败</span>}
              </div>
            </div>
            <div className={styles.summaryActions}>
              {stats.active ? (
                <Button size="sm" variant="ghost" icon={<Pause size={14} />} onClick={() => engineRef.current?.pause()}>
                  暂停
                </Button>
              ) : (
                <>
                  {failed > 0 && (
                    <Button size="sm" variant="ghost" icon={<RotateCcw size={14} />} onClick={retryFailed}>
                      重试失败项
                    </Button>
                  )}
                  {!finished && waiting > 0 && (
                    <Button size="sm" variant="ghost" icon={<Play size={14} />} onClick={() => engineRef.current?.resume()}>
                      继续
                    </Button>
                  )}
                </>
              )}
              <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={clearFinished}>
                清空已完成
              </Button>
            </div>
          </div>

          <div className={styles.list}>
            {items.map((item) => (
              <div className={styles.item} key={item.id}>
                <div>
                  <div className={styles.fileName}>{item.name}</div>
                  <div className={styles.fileMeta}>
                    <span>{formatBytes(item.size)}</span>
                    {item.status === 'uploading' && item.speed > 0 && <span>{formatSpeed(item.speed)}</span>}
                    {item.status === 'instant' && <span>服务端已存在相同文件，秒传完成</span>}
                    {item.error && <span style={{ color: 'var(--color-status-danger)' }}>{item.error}</span>}
                  </div>
                </div>
                <div className={styles.track}>
                  <div
                    className={cx(styles.bar, item.status === 'error' && styles.barError)}
                    style={{ width: `${Math.round(item.progress * 100)}%` }}
                  />
                </div>
                <div
                  className={cx(
                    styles.status,
                    (item.status === 'done' || item.status === 'instant') && styles.statusDone,
                    item.status === 'error' && styles.statusError,
                  )}
                >
                  {statusLabel(item)}
                </div>
                <div>
                  {item.status === 'error' ? (
                    <button className={styles.remove} onClick={() => void engineRef.current?.retry(item.id)} aria-label="重试">
                      <RotateCcw size={14} />
                    </button>
                  ) : item.status === 'done' || item.status === 'instant' ? (
                    <span style={{ color: 'var(--color-text-secondary)', display: 'grid', placeItems: 'center' }}>
                      <CheckCircle2 size={15} />
                    </span>
                  ) : (
                    <button className={styles.remove} onClick={() => engineRef.current?.remove(item.id)} aria-label="移除">
                      <X size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {finished && (
            <div className={cx(styles.result, failed > 0 ? styles.resultWarn : styles.resultOk)}>
              {failed > 0 ? <CircleAlert size={15} /> : <CheckCircle2 size={15} />}
              <span>
                {failed > 0
                  ? `上传结束：${stats.doneFiles} 个成功，${failed} 个失败。可点「重试失败项」重传，或移除后重新选择文件。`
                  : `上传完成：${stats.doneFiles} 个文件已通过校验并入库。`}
              </span>
            </div>
          )}

          <div className={styles.footnote}>
            上传过程支持断点续传：若网络中断，重新选择同一文件将从已落盘分片继续，不会重复传输。所有文件在服务端完成魔数校验、SHA-256 校验与病毒扫描后才正式入库。
          </div>
        </>
      )}
    </div>
  )
}

function statusLabel(item: UploadItem): string {
  switch (item.status) {
    case 'waiting':
      return '等待中'
    case 'hashing':
      return '校验中'
    case 'uploading':
      return `${Math.round(item.progress * 100)}%`
    case 'paused':
      return '已暂停'
    case 'done':
      return '已完成'
    case 'instant':
      return '已秒传'
    case 'error':
      return '失败'
    default:
      return ''
  }
}
