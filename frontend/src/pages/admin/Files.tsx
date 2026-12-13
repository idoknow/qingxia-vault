import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Download,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  Home,
  Image,
  LayoutGrid,
  List,
  Lock,
  Move,
  Package,
  Pencil,
  ScanSearch,
  Search,
  Trash2,
  UploadCloud,
} from 'lucide-react'
import { api, downloadFiles, saveBlob } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatBytes, formatDateTime, isTaskEnded } from '@/lib/format'
import { toast } from '@/stores/ui'
import { Button, IconButton } from '@/components/Button'
import { Select } from '@/components/Select'
import { PageHeader, Pagination, EmptyState, Spinner } from '@/components/Common'
import { Segmented, Tabs } from '@/components/Segmented'
import { Modal } from '@/components/Modal'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { FilePreview } from '@/components/FilePreview'
import { SliderCaptcha } from '@/components/SliderCaptcha'
import { TextField, PasswordField } from '@/components/Field'
import { UploadPanel } from '@/features/upload/UploadPanel'
import { MatchDrawer } from '@/features/files/MatchDrawer'
import type { FileItem, PageMeta, Task } from '@/lib/types'
import ui from '@/components/ui.module.css'
import styles from './Files.module.css'

type ViewMode = 'flat' | 'class' | 'grade'
type Layout = 'list' | 'grid'

const LAYOUT_KEY = 'qx.files.layout'
type GradeMode = 'files' | 'classes'

const EXT_OPTIONS = ['', 'pdf', 'docx', 'xls', 'xlsx', 'jpg', 'png', 'zip', 'txt']

export function FilesPage() {
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [taskId, setTaskId] = useState(params.get('task_id') ?? '')
  const [view, setView] = useState<ViewMode>((params.get('view') as ViewMode) || 'flat')
  const [grade, setGrade] = useState('')
  const [gradeMode, setGradeMode] = useState<GradeMode>('files')
  const [folder, setFolder] = useState<FileItem | null>(null)
  // 记录导航过程中经过的文件夹，供面包屑解析多级上级目录
  const [trail, setTrail] = useState<Record<string, FileItem>>({})
  const [page, setPage] = useState(1)
  const [q, setQ] = useState('')
  const [ext, setExt] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [preview, setPreview] = useState<FileItem | null>(null)
  const [clipboard, setClipboard] = useState<{ ids: string[]; count: number } | null>(null)
  const [folderModal, setFolderModal] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [uploadOpen, setUploadOpen] = useState(false)
  const [renameTarget, setRenameTarget] = useState<FileItem | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [moveIds, setMoveIds] = useState<string[]>([])
  // 移动目标选择器当前所在的目录链（空数组 = 文件根目录）
  const [movePath, setMovePath] = useState<FileItem[]>([])
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteFolder, setDeleteFolder] = useState<FileItem | null>(null)
  const [encryptOpen, setEncryptOpen] = useState(false)
  const [zipPassword, setZipPassword] = useState('')
  const [zipTicket, setZipTicket] = useState('')
  const [captchaKey, setCaptchaKey] = useState(0)
  const [busy, setBusy] = useState(false)
  const [matchOpen, setMatchOpen] = useState(false)
  const [layout, setLayout] = useState<Layout>(() => (localStorage.getItem(LAYOUT_KEY) === 'grid' ? 'grid' : 'list'))
  const [seqProgress, setSeqProgress] = useState<{ done: number; total: number } | null>(null)

  useEffect(() => {
    localStorage.setItem(LAYOUT_KEY, layout)
  }, [layout])
  const tasksQuery = useQuery({
    queryKey: ['tasks-lite'],
    queryFn: () => api<{ items: Task[] }>('/api/tasks?page=1&page_size=100'),
  })
  const tasks = tasksQuery.data?.items ?? []
  const currentTask = useMemo(() => tasks.find((t) => t.id === taskId) ?? null, [tasks, taskId])
  const rootFoldersQuery = useQuery({
    queryKey: ['root-folders'],
    queryFn: () => api<{ items: FileItem[] }>('/api/files/root-folders'),
  })
  const rootFolders = rootFoldersQuery.data?.items ?? []
  const topRootFolders = useMemo(() => rootFolders.filter((f) => !f.parent_id), [rootFolders])
  const rootFolderId = taskId ? '' : folder?.id ?? ''

  useEffect(() => {
    const next = new URLSearchParams(params)
    if (taskId) next.set('task_id', taskId)
    else next.delete('task_id')
    next.set('view', view)
    setParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, view])

  const folderId = folder?.id ?? ''
  const foldersQuery = useQuery({
    queryKey: ['folders', taskId],
    queryFn: () => api<{ items: FileItem[] }>(`/api/files/folders?task_id=${taskId}`),
    enabled: Boolean(taskId),
  })
  const taskRootId = useMemo(
    () => (foldersQuery.data?.items ?? []).find((f) => f.kind === 'task_root')?.id ?? '',
    [foldersQuery.data],
  )
  // 目录浏览：任务内「全校扁平」视图且未搜索/筛选时，只展示当前目录的直接子项（子文件夹 + 文件），不把子文件夹里的内容展开
  const browseId = taskId && view === 'flat' && !q.trim() && !ext && !folder?.aggregate ? folderId || taskRootId : ''
  const filesQuery = useQuery({
    queryKey: ['files', taskId, rootFolderId, view, grade, gradeMode, folderId, browseId, q, ext, page],
    queryFn: (): Promise<{ items: FileItem[]; page?: PageMeta; stats?: { total: number; size_total: number } }> => {
      if (!taskId && rootFolderId) {
        return api<{ items: FileItem[] }>(`/api/files/root-folders/${rootFolderId}/children`)
      }
      if (browseId) {
        return api<{ items: FileItem[] }>(`/api/files/nodes/${browseId}/children`)
      }
      const sp = new URLSearchParams()
      sp.set('view', view)
      sp.set('page', String(page))
      sp.set('page_size', '50')
      if (taskId) sp.set('task_id', taskId)
      if (folder?.kind === 'class_aggregate') {
        sp.set('view', 'flat')
        sp.set('grade', folder.grade)
        sp.set('class_name', folder.class_name)
      } else if (folderId) sp.set('folder_id', folderId)
      if (grade) sp.set('grade', grade)
      if (gradeMode) sp.set('mode', gradeMode)
      if (q) sp.set('q', q)
      if (ext) sp.set('ext', ext)
      return api<{ items: FileItem[]; page?: PageMeta; stats?: { total: number; size_total: number } }>(`/api/files?${sp.toString()}`)
    },
    enabled: Boolean(taskId || rootFolderId) && !(taskId && view === 'flat' && !q.trim() && !ext && !folder && !taskRootId),
    placeholderData: (prev) => prev,
  })

  const folderById = useMemo(() => {
    const map = new Map<string, FileItem>()
    for (const f of [...rootFolders, ...(foldersQuery.data?.items ?? []), ...Object.values(trail)]) map.set(f.id, f)
    return map
  }, [rootFolders, foldersQuery.data, trail])

  // 从当前文件夹沿 parent_id 回溯，得到完整可点击路径
  const folderChain = useMemo(() => {
    const chain: FileItem[] = []
    const seen = new Set<string>()
    let current = folder
    while (current && !seen.has(current.id)) {
      seen.add(current.id)
      if (current.kind !== 'task_root') chain.unshift(current)
      const parentId = current.parent_id
      current = parentId ? folderById.get(parentId) ?? null : null
    }
    return chain
  }, [folder, folderById])

  const goToFolder = (target: FileItem | null) => {
    // 记录走过的目录，保证多级根目录 / 任务子目录的面包屑始终能回溯到任意上级
    if (target) setTrail((prev) => (prev[target.id] ? prev : { ...prev, [target.id]: target }))
    setFolder(target)
    setPage(1)
    resetSelection()
  }

  // 返回父目录：文件夹 → 父文件夹；任务视图 → 文件根目录；年级聚合 → 全部年级
  const goParent = () => {
    if (folder) {
      const parent = folder.parent_id ? folderById.get(folder.parent_id) ?? null : null
      goToFolder(parent?.kind === 'task_root' ? null : parent)
      return
    }
    if (grade) {
      setGrade('')
      setPage(1)
      resetSelection()
      return
    }
    if (taskId) {
      setTaskId('')
      setGrade('')
      goToFolder(null)
    }
  }

  // 返回根目录：任何层级都直接回到与任务同级的文件根目录
  const goRoot = () => {
    setTaskId('')
    setGrade('')
    goToFolder(null)
  }

  const atRoot = !taskId && !folder && !grade
  const canGoParent = Boolean(folder || taskId || grade)

  const rawItems = filesQuery.data?.items ?? []
  const items = useMemo(() => {
    if ((taskId && view === 'flat') || (!taskId && !rootFolderId)) return rawItems
    const keyword = q.trim().toLowerCase()
    return rawItems.filter((i) => {
      if (keyword && !`${i.name} ${i.owner_name ?? ''} ${i.logical_path}`.toLowerCase().includes(keyword)) return false
      if (ext && !i.is_dir && i.ext.toLowerCase() !== ext) return false
      return true
    })
  }, [rawItems, taskId, rootFolderId, view, q, ext])
  const total = filesQuery.data?.page?.total ?? 0
  const allSelected = items.some((i) => !i.is_dir) && items.filter((i) => !i.is_dir).every((i) => selected.includes(i.id))

  const resetSelection = () => setSelected([])

  const visibleFiles = items.filter((i) => !i.is_dir)
  const moveCurrent = movePath[movePath.length - 1] ?? null
  const moveTargetsQuery = useQuery({
    queryKey: ['move-targets', moveCurrent?.id ?? '', taskId],
    queryFn: () => {
      const sp = new URLSearchParams()
      if (moveCurrent) sp.set('parent_id', moveCurrent.id)
      if (taskId) sp.set('task_id', taskId)
      return api<{ items: FileItem[] }>(`/api/files/move-targets?${sp.toString()}`)
    },
    enabled: moveIds.length > 0,
  })
  // 不能把文件夹移进它自己
  const moveOptions = (moveTargetsQuery.data?.items ?? []).filter((f) => !moveIds.includes(f.id))
  const moveDest = moveCurrent?.id ?? ''

  const openMove = (ids: string[]) => {
    setMoveIds(ids)
    setMovePath([])
  }

  const toggleSelect = (id: string) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['files'] })
    void qc.invalidateQueries({ queryKey: ['root-folders'] })
    void qc.invalidateQueries({ queryKey: ['folders'] })
    void qc.invalidateQueries({ queryKey: ['task', taskId] })
  }

  const downloadSelected = async (ids: string[]) => {
    if (ids.length === 0) {
      toast.error('请先选择文件')
      return
    }
    try {
      if (ids.length === 1) {
        await downloadFiles(ids, 'single')
      } else {
        await downloadFiles(ids, 'zip')
      }
      toast.success('下载已开始')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '下载失败')
    }
  }

  // 逐个下载：按顺序为每个文件单独取一次性令牌并保存，间隔片刻避免浏览器拦截连续下载。
  const downloadEach = async (ids: string[]) => {
    const fileIds = ids.filter((id) => !items.some((i) => i.id === id && i.is_dir))
    if (fileIds.length === 0) {
      toast.error('请先选择文件')
      return
    }
    if (seqProgress) return
    let ok = 0
    setSeqProgress({ done: 0, total: fileIds.length })
    for (let i = 0; i < fileIds.length; i++) {
      try {
        await downloadFiles([fileIds[i]], 'single')
        ok++
      } catch {
        /* 单个失败不阻断其余 */
      }
      setSeqProgress({ done: i + 1, total: fileIds.length })
      if (i < fileIds.length - 1) await new Promise((r) => window.setTimeout(r, 400))
    }
    setSeqProgress(null)
    if (ok === fileIds.length) toast.success(`已逐个下载 ${ok} 个文件`)
    else toast.error(`已下载 ${ok} 个，${fileIds.length - ok} 个失败`)
  }

  const doDelete = async () => {
    setBusy(true)
    try {
      const res = await api<{ moved_to_trash: number; retention_days?: number }>('/api/files/delete', { method: 'POST', body: { ids: deleteFolder ? [deleteFolder.id] : selected } })
      if (!res.moved_to_trash) throw new Error('未删除任何项目，请刷新后重试')
      toast.success(`${res.moved_to_trash} 项已移入回收站${res.retention_days ? `，可在 ${res.retention_days} 天内恢复` : ''}`)
      setDeleteOpen(false)
      if (deleteFolder) goParent()
      setDeleteFolder(null)
      resetSelection()
      refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    } finally {
      setBusy(false)
    }
  }

  const doRename = async () => {
    if (!renameTarget) return
    setBusy(true)
    try {
      const base = renameValue.trim()
      if (!base) throw new Error('名称不能为空')
      const suffix = renameExt(renameTarget)
      await api(`/api/files/${renameTarget.id}`, { method: 'PATCH', body: { name: suffix ? `${base}.${suffix}` : base } })
      toast.success('已重命名')
      setRenameTarget(null)
      refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '重命名失败')
    } finally {
      setBusy(false)
    }
  }

  const doMove = async () => {
    if (!moveIds.length || !moveDest || busy) return
    setBusy(true)
    const failed: string[] = []
    for (const id of moveIds) {
      try {
        await api(`/api/files/${id}`, { method: 'PATCH', body: { parent_id: moveDest } })
      } catch {
        failed.push(id)
      }
    }
    setBusy(false)
    if (failed.length) toast.error(`已移动 ${moveIds.length - failed.length} 项，${failed.length} 项失败，可重试`)
    else toast.success(`已移动 ${moveIds.length} 项`)
    setSelected(failed)
    setMoveIds(failed)
    if (!failed.length) setMovePath([])
    refresh()
  }

  const doPaste = async () => {
    if (!clipboard) return
    if (folder?.aggregate) {
      toast.error('班级视图是文件汇总，请进入实际文件夹后粘贴')
      return
    }
    const targetParent = folder?.id ?? moveRootId(items, foldersQuery.data?.items)
    if (!targetParent) {
      toast.error('请先进入目标文件夹')
      return
    }
    setBusy(true)
    let ok = 0
    for (const id of clipboard.ids) {
      try {
        await api(`/api/files/${id}/copy`, { method: 'POST', body: { parent_id: targetParent } })
        ok++
      } catch {
        /* 单个失败不阻断其余 */
      }
    }
    setBusy(false)
    if (ok === clipboard.ids.length) {
      toast.success(`已复制 ${ok} 项`)
      setClipboard(null)
    } else {
      toast.error(`已复制 ${ok} 项，${clipboard.ids.length - ok} 项失败`)
      setClipboard(null)
    }
    refresh()
  }

  // 新建文件夹的落点：始终与「任务文件夹同级」。
  // 在根目录文件夹内则建在该文件夹里；在任务视图 / 任务子目录内，则建到任务所在目录
  // （即文件根目录），不会侵入任务本身的数据结构。
  const folderTarget = useMemo(() => {
    const inTaskContext = Boolean(taskId) || Boolean(folder?.task_id)
    if (inTaskContext) {
      return { taskId: '', parentId: '', label: '文件根目录' }
    }
    if (folder) {
      return { taskId: '', parentId: folder.id, label: folder.name }
    }
    return { taskId: '', parentId: '', label: '文件根目录' }
  }, [taskId, folder])

  const doCreateFolder = async () => {
    const name = folderName.trim()
    if (!name) return
    setBusy(true)
    try {
      await api('/api/files/folders', {
        method: 'POST',
        body: { task_id: folderTarget.taskId, parent_id: folderTarget.parentId, name },
      })
      toast.success('文件夹已创建')
      setFolderModal(false)
      setFolderName('')
      refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '创建失败')
    } finally {
      setBusy(false)
    }
  }

  const doExportList = async () => {
    try {
      const blob = await api<Blob>('/api/files/export-list', {
        method: 'POST',
        body: { task_id: taskId, grade, q, ext },
      })
      saveBlob(blob, `文件清单_${currentTask?.title ?? '全部'}.xlsx`)
      toast.success('文件清单已导出')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出失败')
    }
  }

  const doEncryptedZip = async () => {
    if (zipPassword.length < 4) {
      toast.error('解压密码至少 4 位')
      return
    }
    if (!zipTicket) {
      toast.error('请先完成滑块验证')
      return
    }
    setBusy(true)
    try {
      await downloadFiles(selected, 'encrypted_zip', zipPassword, zipTicket)
      toast.success('加密压缩包已开始下载')
      setEncryptOpen(false)
      setZipPassword('')
      setZipTicket('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '加密打包失败')
      setCaptchaKey((k) => k + 1)
    } finally {
      setBusy(false)
    }
  }

  const fileIcon = (item: FileItem, size = 16) => {
    const props = { size, strokeWidth: 1.6 }
    if (item.is_dir) return <Folder {...props} />
    const e = (item.ext || '').toLowerCase()
    if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(e)) return <FileImage {...props} />
    if (['xls', 'xlsx', 'csv'].includes(e)) return <FileSpreadsheet {...props} />
    if (['txt', 'md'].includes(e)) return <FileText {...props} />
    if (e === 'pdf') return <FileText {...props} />
    if (['zip', 'rar', '7z'].includes(e)) return <Package {...props} />
    return <File {...props} />
  }

  // 简要信息：班级 · 上传者 · 大小（不展示完整存放路径）
  const fileMeta = (f: FileItem) =>
    [(f.grade || '') + (f.class_name || ''), f.owner_name || '团委', formatBytes(f.size_bytes)].filter(Boolean).join(' · ')

  const toggleAllVisible = (checked: boolean) => {
    if (checked) setSelected(Array.from(new Set([...selected, ...visibleFiles.map((f) => f.id)])))
    else setSelected(selected.filter((id) => !visibleFiles.some((f) => f.id === id)))
  }

  const fileActions = (f: FileItem) => (
    <div className={styles.actions}>
      <IconButton size="sm" label="下载" icon={<Download size={14} />} onClick={() => void downloadSelected([f.id])} />
      <IconButton
        size="sm"
        label="重命名"
        icon={<Pencil size={14} />}
        onClick={() => {
          setRenameTarget(f)
          setRenameValue(renameBase(f))
        }}
      />
      <IconButton
        size="sm"
        label="移动"
        icon={<Move size={14} />}
        onClick={() => openMove([f.id])}
      />
      <IconButton size="sm" label="删除" icon={<Trash2 size={14} />} onClick={() => { setSelected([f.id]); setDeleteOpen(true) }} />
    </div>
  )

  return (
    <>
      <PageHeader
        title="文件管理器"
        actions={
          <>
            <Button size="sm" variant="secondary" icon={<ScanSearch size={14} />} disabled={!taskId} onClick={() => setMatchOpen(true)}>
              名单核对
            </Button>
            <Button size="sm" variant="secondary" icon={<FolderInput size={14} />} disabled={!taskId} onClick={() => void doExportList()}>
              导出清单
            </Button>
            <Button size="sm" variant="secondary" icon={<FolderPlus size={14} />} onClick={() => setFolderModal(true)}>
              新建文件夹
            </Button>
            {folder && !folder.aggregate && folder.kind !== 'task_root' && (
              <Button size="sm" variant="danger" icon={<Trash2 size={14} />} onClick={() => setDeleteFolder(folder)}>
                删除文件夹
              </Button>
            )}
            <Button
              size="sm"
              variant="primary"
              icon={<UploadCloud size={14} />}
              onClick={() => setUploadOpen(true)}
              disabled={Boolean(folder?.aggregate) || (!taskId && !folder)}
              title={!taskId && !folder ? '请先进入根目录文件夹' : undefined}
            >
              上传文件
            </Button>
          </>
        }
      />

      <div className={styles.toolbar} hidden={!taskId}>
        <Segmented<ViewMode>
          value={view}
          onChange={(v) => {
            setView(v)
            setFolder(null)
            setGrade('')
            setPage(1)
            resetSelection()
          }}
          options={[
            { value: 'flat', label: '全校扁平' },
            { value: 'class', label: '班级视图' },
            { value: 'grade', label: '年级-班级' },
          ]}
        />
        <div className={styles.search}>
          <Search size={14} className={styles.searchIcon} />
          <input
            className={ui.input}
            placeholder="按文件名 / 上传者 / 学号搜索"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setPage(1)
            }}
          />
        </div>
        <Select
          style={{ width: 130 }}
          size="sm"
          value={ext}
          onChange={(v) => {
            setExt(v)
            setPage(1)
          }}
          ariaLabel="文件格式"
          options={EXT_OPTIONS.map((o) => ({ value: o, label: o ? `.${o}` : '全部格式' }))}
        />
        <div className={styles.toolbarRight}>
          {clipboard && (
            <Button size="sm" variant="secondary" icon={<Clipboard size={14} />} loading={busy} onClick={() => void doPaste()}>
              粘贴 {clipboard.count}
            </Button>
          )}

        </div>
      </div>

      {!taskId && clipboard && (
        <Button size="sm" variant="secondary" disabled={!folder} loading={busy} onClick={() => void doPaste()}>粘贴 {clipboard.count}</Button>
      )}

      {taskId && view === 'grade' && (
        <div className={styles.modeRow}>
          {grade ? (
            <>
              <button className={styles.crumbBtn} onClick={() => { setGrade(''); goToFolder(null) }}>
                <ChevronLeft size={12} style={{ display: 'inline', verticalAlign: -1 }} /> 全部年级
              </button>
              <Tabs<GradeMode>
                value={gradeMode}
                onChange={(m) => { setGradeMode(m); goToFolder(null) }}
                options={[
                  { value: 'files', label: '该年级全部文件' },
                  { value: 'classes', label: '按班级查看' },
                ]}
              />
            </>
          ) : null}
        </div>
      )}

      <nav className={styles.pathBar} aria-label="当前位置">
        <button
          type="button"
          className={styles.backBtn}
          onClick={goParent}
          disabled={!canGoParent}
          aria-label="返回上一级"
          title={canGoParent ? '返回上一级' : '已在根目录'}
        >
          <ArrowLeft size={15} />
        </button>
        <ol className={styles.crumbs}>
          <li className={styles.crumbItem}>
            {atRoot ? (
              <span className={cx(styles.crumbCurrent, styles.crumbRoot)}><Home size={13} /> 全部文件</span>
            ) : (
              <button type="button" className={cx(styles.crumbBtn, styles.crumbRoot)} onClick={goRoot}>
                <Home size={13} /> 全部文件
              </button>
            )}
          </li>
          {(() => {
            const parts: { key: string; label: string; onClick?: () => void }[] = []
            if (taskId) parts.push({ key: 'task', label: currentTask?.title ?? '任务', onClick: () => { setGrade(''); goToFolder(null) } })
            if (grade) parts.push({ key: 'grade', label: grade, onClick: () => goToFolder(null) })
            folderChain.forEach((f) => parts.push({ key: f.id, label: f.name, onClick: () => goToFolder(f) }))
            return parts.map((p, index) => {
              const isCurrent = index === parts.length - 1
              return (
                <li key={p.key} className={styles.crumbItem}>
                  <ChevronRight size={13} className={styles.sep} aria-hidden />
                  {isCurrent ? (
                    <span className={styles.crumbCurrent} title={p.label} aria-current="page">{p.label}</span>
                  ) : (
                    <button type="button" className={styles.crumbBtn} title={p.label} onClick={p.onClick}>{p.label}</button>
                  )}
                </li>
              )
            })
          })()}
        </ol>
        {visibleFiles.length > 0 && (
          <div className={styles.layoutToggle} role="group" aria-label="显示方式">
            <button type="button" aria-pressed={layout === 'list'} title="列表" onClick={() => setLayout('list')}>
              <List size={14} />
            </button>
            <button type="button" aria-pressed={layout === 'grid'} title="网格" onClick={() => setLayout('grid')}>
              <LayoutGrid size={14} />
            </button>
          </div>
        )}
      </nav>

      {!taskId && !folder && (
        <>
          {topRootFolders.length > 0 && (
            <div className={styles.folderGrid} style={{ marginBottom: 18 }}>
              {topRootFolders.map((f) => (
                <button key={f.id} className={styles.folderCard} onClick={() => goToFolder(f)}>
                  <span className={styles.fileIcon}><Folder size={16} strokeWidth={1.6} /></span>
                  <span className={styles.folderMeta}>
                    <span className={styles.folderName}>{f.name}</span>
                    <span className={styles.folderSub}>{f.file_count ?? 0} 份文件</span>
                  </span>
                  <ChevronLeft size={14} style={{ transform: 'rotate(180deg)', color: 'var(--color-text-muted)' }} />
                </button>
              ))}
            </div>
          )}
          {tasksQuery.isLoading ? (
            <div style={{ padding: 60, display: 'grid', placeItems: 'center' }}><Spinner /></div>
          ) : tasks.length === 0 && topRootFolders.length === 0 ? (
            <EmptyState icon={<Folder size={26} strokeWidth={1.4} />} title="根目录还没有文件夹" hint="点击上方「新建文件夹」创建与任务同级的目录，或先在收集任务中发布任务。" />
          ) : tasks.length > 0 ? (
            <div className={styles.folderGrid}>
              {tasks.map((t) => (
                <button
                  key={t.id}
                  className={styles.folderCard}
                  onClick={() => { setTaskId(t.id); setFolder(null); setGrade(''); setPage(1); resetSelection() }}
                >
                  <span className={styles.fileIcon}><Folder size={16} strokeWidth={1.6} /></span>
                  <span className={styles.folderMeta}>
                    <span className={styles.folderName}>{t.title}</span>
                    <span className={styles.folderSub}>
                      {t.status === 'archived' ? '已归档' : isTaskEnded(t) ? '已结束' : '进行中'}
                      {' · '}{t.stats?.file_count ?? 0} 份文件
                      {' · '}{formatDateTime(t.end_time)} 截止
                    </span>
                  </span>
                  <ChevronLeft size={14} className={styles.folderArrow} />
                </button>
              ))}
            </div>
          ) : null}
        </>
      )}

      {(taskId || rootFolderId) && selected.length > 0 && (
        <>
          <div className={styles.batchBar} role="group" aria-label="批量文件操作">
            <Button size="sm" variant="secondary" icon={<Download size={14} />} loading={!!seqProgress} disabled={busy} onClick={() => void downloadEach(selected)}>
              {seqProgress ? `批量下载 ${seqProgress.done}/${seqProgress.total}` : '批量下载'}
            </Button>
            <Button size="sm" variant="secondary" icon={<Package size={14} />} disabled={busy} onClick={() => void downloadFiles(selected, 'zip').catch((err: Error) => toast.error(err.message))}>
              打包下载
            </Button>
            <Button size="sm" variant="secondary" icon={<Lock size={14} />} disabled={busy} onClick={() => setEncryptOpen(true)}>加密打包</Button>
            <Button size="sm" variant="secondary" icon={<Clipboard size={14} />} disabled={busy} onClick={() => { setClipboard({ ids: [...selected], count: selected.length }); toast.info('已复制，请进入目标目录后粘贴') }}>复制</Button>
            <Button size="sm" variant="secondary" icon={<Move size={14} />} disabled={busy} onClick={() => openMove([...selected])}>移动</Button>
            <Button size="sm" variant="danger" icon={<Trash2 size={14} />} disabled={busy} onClick={() => setDeleteOpen(true)}>删除</Button>
          </div>
          <div className={styles.selectionBar}>
            <span>已选择 {selected.length} 项</span>
            <div className={styles.selectionActions}>
              <button type="button" disabled={busy || !!seqProgress} onClick={() => toggleAllVisible(true)}>全选</button>
              <button type="button" disabled={busy || !!seqProgress} onClick={resetSelection}>取消多选</button>
            </div>
          </div>
        </>
      )}

      {filesQuery.isLoading && (
        <div style={{ padding: 60, display: 'grid', placeItems: 'center' }}><Spinner /></div>
      )}

      {(taskId || rootFolderId) && !filesQuery.isLoading && items.length === 0 && (
        <EmptyState
          icon={<Image size={26} strokeWidth={1.4} />}
          title="这里还没有文件"
          hint="点击右上角「上传文件」添加材料"

        />
      )}

      {items.some((i) => i.aggregate) && (
        <div className={styles.grades}>
          {items.filter((i) => i.aggregate).map((i) => (
            <button key={i.id} className={styles.gradeCard} onClick={() => { if (i.kind === 'class_aggregate') { goToFolder(i); return }; setGrade(i.grade); setGradeMode('files'); setFolder(null); setPage(1); resetSelection() }}>
              <div className={styles.gradeName}>{i.name}</div>
              <div className={styles.gradeMeta}>
                {i.kind !== 'class_aggregate' && `${i.child_count ?? 0} 个班级 · `}{i.file_count} 份文件 · {formatBytes(i.size_total)}
              </div>
            </button>
          ))}
        </div>
      )}

      {items.some((i) => i.is_dir && !i.aggregate) && (
        <div className={styles.folderGrid} style={{ marginBottom: 14 }}>
          {items.filter((i) => i.is_dir && !i.aggregate).map((i) => (
            <button key={i.id} className={styles.folderCard} onClick={() => goToFolder(i)}>
              <span className={styles.fileIcon}><Folder size={16} strokeWidth={1.6} /></span>
              <span className={styles.folderMeta}>
                <span className={styles.folderName}>{i.name}</span>
                <span className={styles.folderSub}>
                  {(i.grade || '') + (i.class_name || '')} {i.file_count > 0 ? ` · ${i.file_count} 份` : ''}{i.size_total ? ` · ${formatBytes(i.size_total)}` : ''}
                </span>
              </span>
              <ChevronLeft size={14} style={{ transform: 'rotate(180deg)', color: 'var(--color-text-muted)' }} />
            </button>
          ))}
        </div>
      )}

      {visibleFiles.length > 0 && (
        <>
          {layout === 'list' ? (
            <div className={ui.tableWrap}>
              <table className={cx(ui.table, styles.fileTable)}>
                <thead>
                  <tr>
                    <th style={{ width: 38 }}>
                      <input
                        type="checkbox"
                        aria-label="全选"
                        checked={allSelected}
                        onChange={(e) => toggleAllVisible(e.target.checked)}
                      />
                    </th>
                    <th>文件</th>
                    <th className={styles.colClass}>班级</th>
                    <th className={styles.colOwner}>上传者</th>
                    <th className={styles.colSize}>大小</th>
                    <th className={styles.colTime}>上传时间</th>
                    <th style={{ textAlign: 'right', width: 130 }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleFiles.map((f) => (
                    <tr key={f.id} className={cx(selected.includes(f.id) && styles.rowSelected)}>
                      <td>
                        <input type="checkbox" aria-label={`选择 ${f.name}`} checked={selected.includes(f.id)} onChange={() => toggleSelect(f.id)} />
                      </td>
                      <td>
                        <div className={styles.nameCell}>
                          <span className={styles.fileIcon}>{fileIcon(f)}</span>
                          <span className={styles.nameText}>
                            <button className={styles.link} onClick={() => setPreview(f)} title={f.name}>
                              {f.name}
                            </button>
                            <span className={styles.subTextMobile}>{fileMeta(f)}</span>
                          </span>
                        </div>
                      </td>
                      <td className={cx(ui.nowrap, styles.colClass)} style={{ fontSize: 12 }}>
                        {(f.grade || '') + (f.class_name || '') || '—'}
                      </td>
                      <td className={cx(ui.nowrap, styles.colOwner)} style={{ fontSize: 12 }}>
                        {f.owner_name || '团委'}
                      </td>
                      <td className={cx(ui.nowrap, styles.colSize)} style={{ fontSize: 12 }}>{formatBytes(f.size_bytes)}</td>
                      <td className={cx(ui.nowrap, styles.colTime)} style={{ fontSize: 12 }}>{formatDateTime(f.created_at)}</td>
                      <td>{fileActions(f)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <>
              <label className={styles.gridSelectAll}>
                <input type="checkbox" checked={allSelected} onChange={(e) => toggleAllVisible(e.target.checked)} />
                全选本页文件
              </label>
              <div className={styles.fileGrid}>
                {visibleFiles.map((f) => {
                  const checked = selected.includes(f.id)
                  return (
                    <div key={f.id} className={cx(styles.fileCard, checked && styles.fileCardSelected)}>
                      <input
                        type="checkbox"
                        className={styles.fileCardCheck}
                        aria-label={`选择 ${f.name}`}
                        checked={checked}
                        onChange={() => toggleSelect(f.id)}
                      />
                      <button className={styles.fileCardBody} onClick={() => setPreview(f)} title={f.name}>
                        <span className={styles.fileCardIcon}>{fileIcon(f, 26)}</span>
                        <span className={styles.fileCardName}>{f.name}</span>
                        <span className={styles.fileCardMeta}>{fileMeta(f)}</span>
                      </button>
                      <div className={styles.fileCardActions}>{fileActions(f)}</div>
                    </div>
                  )
                })}
              </div>
            </>
          )}
          {total > 50 && (
            <Pagination page={page} pageSize={50} total={total} onChange={setPage} />
          )}
        </>
      )}

      <FilePreview file={preview} onClose={() => setPreview(null)} files={visibleFiles} onNavigate={setPreview} />

      <MatchDrawer open={matchOpen} onClose={() => setMatchOpen(false)} taskId={taskId} />

      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        wide
        title="上传文件"
        description={folder ? `上传到：${folder.name}` : currentTask ? `上传到：${currentTask.title}` : undefined}
      >
        {(taskId || folder) && (
          <UploadPanel
            taskId={taskId}
            folderId={folder?.aggregate ? '' : folder?.id ?? ''}
            maxBytes={currentTask ? 4096 * 1024 * 1024 : undefined}
            onUploaded={() => refresh()}
          />
        )}
      </Modal>

      <Modal
        open={folderModal}
        onClose={() => setFolderModal(false)}
        title="新建文件夹"
        description={`位置：${folderTarget.label}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setFolderModal(false)}>取消</Button>
            <Button variant="primary" loading={busy} onClick={() => void doCreateFolder()}>创建</Button>
          </>
        }
      >
        <TextField label="文件夹名称" value={folderName} onChange={(e) => setFolderName(e.target.value)} autoFocus placeholder="如：补充材料" />
      </Modal>

      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title="重命名"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRenameTarget(null)}>取消</Button>
            <Button variant="primary" loading={busy} onClick={() => void doRename()}>保存</Button>
          </>
        }
      >
        <div className={styles.renameRow}>
          <TextField
            label="新名称"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void doRename() }}
            autoFocus
          />
          {renameTarget && renameExt(renameTarget) && <span className={styles.renameExt}>.{renameExt(renameTarget)}</span>}
        </div>
      </Modal>

      <Modal
        open={moveIds.length > 0}
        onClose={() => { if (!busy) setMoveIds([]) }}
        title={`移动 ${moveIds.length} 项到`}
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setMoveIds([])}>取消</Button>
            <Button variant="primary" disabled={!moveDest} loading={busy} onClick={() => void doMove()}>
              {moveCurrent ? `移动到「${moveCurrent.name}」` : '请选择文件夹'}
            </Button>
          </>
        }
      >
        <div className={styles.movePicker}>
          <ol className={cx(styles.crumbs, styles.moveCrumbs)}>
            <li className={styles.crumbItem}>
              {movePath.length === 0 ? (
                <span className={cx(styles.crumbCurrent, styles.crumbRoot)}><Home size={13} /> 文件根目录</span>
              ) : (
                <button type="button" className={cx(styles.crumbBtn, styles.crumbRoot)} disabled={busy} onClick={() => setMovePath([])}>
                  <Home size={13} /> 文件根目录
                </button>
              )}
            </li>
            {movePath.map((f, index) => (
              <li key={f.id} className={styles.crumbItem}>
                <ChevronRight size={13} className={styles.sep} aria-hidden />
                {index === movePath.length - 1 ? (
                  <span className={styles.crumbCurrent}>{f.name}</span>
                ) : (
                  <button type="button" className={styles.crumbBtn} disabled={busy} onClick={() => setMovePath(movePath.slice(0, index + 1))}>{f.name}</button>
                )}
              </li>
            ))}
          </ol>
          <div className={styles.moveList} role="listbox" aria-label="目标文件夹">
            {moveTargetsQuery.isLoading && <div className={styles.moveEmpty}><Spinner /></div>}
            {!moveTargetsQuery.isLoading && moveOptions.length === 0 && (
              <div className={styles.moveEmpty}>{movePath.length === 0 ? '根目录下还没有文件夹' : '这里没有子文件夹，可直接移动到当前文件夹'}</div>
            )}
            {moveOptions.map((f) => (
              <button
                key={f.id}
                type="button"
                className={styles.moveItem}
                disabled={busy}
                onClick={() => setMovePath([...movePath, f])}
              >
                <Folder size={16} strokeWidth={1.6} />
                <span className={styles.moveItemName}>{f.name}</span>
                {f.kind === 'task_root' && <span className={styles.moveTag}>任务</span>}
                <ChevronRight size={14} className={styles.moveArrow} />
              </button>
            ))}
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={deleteOpen || Boolean(deleteFolder)}
        title="移入回收站？"
        description={deleteFolder ? `文件夹「${deleteFolder.name}」及其全部子文件夹和文件将移入回收站，保留期内可恢复。` : `所选 ${selected.length} 项将移入回收站，保留期内可在回收站恢复。`}
        confirmText="移入回收站"
        danger
        loading={busy}
        onCancel={() => { setDeleteOpen(false); setDeleteFolder(null) }}
        onConfirm={() => void doDelete()}
      />

      <Modal
        open={encryptOpen}
        onClose={() => setEncryptOpen(false)}
        title="加密打包下载"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEncryptOpen(false)}>取消</Button>
            <Button variant="primary" loading={busy} icon={<Lock size={14} />} onClick={() => void doEncryptedZip()}>生成加密压缩包</Button>
          </>
        }
      >
        <div className={styles.encryptRow}>
          <PasswordField
            label="设置解压密码"
            value={zipPassword}
            onChange={(e) => setZipPassword(e.target.value)}
            hint="密码仅用于本次压缩包，不会保存到数据库；请通过安全渠道告知接收人。"
            autoComplete="new-password"
          />
          <div>
            <div className={ui.label} style={{ marginBottom: 6 }}>滑块安全验证</div>
            <SliderCaptcha key={captchaKey} resetKey={captchaKey} onTicket={setZipTicket} />
          </div>
          <div className={ui.hint}>本次将打包 {selected.length} 个文件。</div>
        </div>
      </Modal>
    </>
  )
}

/** 重命名只编辑主文件名，扩展名保持不变（文件夹则编辑完整名称）。 */
function renameExt(f: FileItem): string {
  if (f.is_dir) return ''
  const ext = (f.ext || '').toLowerCase()
  return ext && f.name.toLowerCase().endsWith(`.${ext}`) ? f.name.slice(f.name.length - ext.length) : ''
}

function renameBase(f: FileItem): string {
  const ext = renameExt(f)
  return ext ? f.name.slice(0, f.name.length - ext.length - 1) : f.name
}

function moveRootId(items: FileItem[], folders?: FileItem[]): string {
  const root = (folders ?? []).find((f) => f.kind === 'task_root')
  if (root) return root.id
  const classFolder = items.find((i) => i.kind === 'class_folder')
  return classFolder?.id ?? ''
}
