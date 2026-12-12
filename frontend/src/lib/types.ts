export type Role = 'super_admin' | 'committee' | 'secretary'

export interface IdentityType {
  id: string
  name: string
  code: string
  sort_order?: number
  is_system?: boolean
  member_count?: number
}

/** 任务发布/编辑可用的候选数据：身份、年级与班级（均来自在册团支书账号）。 */
export interface ParticipantOptions {
  identity_types: IdentityType[]
  grades: string[]
  classes: { grade: string; class_name: string; total: number }[]
}

/** 参与范围展开后的成员（按年级 / 班级 / 身份 / 成员合并去重后的实际账号）。 */
export interface ParticipantMember {
  id: string
  student_no: string
  name: string
  grade: string
  class_name: string
}

/** 任务参与范围（写入 tasks.target_scope，保持与历史结构兼容）。 */
export interface TaskTargetScope {
  grades?: string[]
  classes?: string[]
  identity_type_ids?: string[]
  identity_type_labels?: string[]
  user_ids?: string[]
  /** 历史字段：身份组功能已下线，仅旧任务可能携带。 */
  identity_group_ids?: string[]
  identity_group_labels?: string[]
}

export interface User {
  id: string
  student_no: string
  name: string
  grade: string
  class_name: string
  role: Role
  identity_type_id?: string
  identity_name?: string
  identity_code?: string
  must_change_password: boolean
  status: 'active' | 'disabled' | 'banned'
  ban_reason: string
  created_at: string
}

export interface Site {
  school_name: string
  logo_path: string
  favicon_path: string
}

export interface TaskStats {
  participants: number
  completed: number
  in_progress: number
  not_started: number
  file_count: number
  total_size: number
}

export interface Task {
  id: string
  title: string
  start_time: string
  end_time: string
  allowed_extensions: string[]
  target_scope: TaskTargetScope
  root_dir: string
  status: 'active' | 'closed' | 'archived'
  created_at: string
  created_by_name: string
  stats: TaskStats
  closed_for_upload: boolean
}

export interface Submission {
  user_id: string
  student_no: string
  name: string
  grade: string
  class_name: string
  is_completed: boolean
  completed_at: string | null
  file_count: number
  last_upload_at: string | null
  folder_id: string
}

export interface FileItem {
  id: string
  task_id: string
  task_title?: string
  parent_id: string | null
  name: string
  is_dir: boolean
  kind: string
  mime_type: string
  ext: string
  size_bytes: number
  sha256?: string
  logical_path: string
  grade: string
  class_name: string
  owner_name?: string
  owner_student_no?: string
  owner_user_id: string | null
  child_count: number
  file_count: number
  size_total: number
  created_at: string
  deleted_at?: string
  remain_days?: number
  aggregate?: boolean
}

export interface AuditLog {
  id: string
  category: string
  summary: string
  actor_id: string
  actor_label: string
  detail: Record<string, unknown>
  ip: string
  device: string
  browser: string
  fingerprint: string
  created_at: string
}

export interface PageMeta {
  page: number
  page_size: number
  total: number
}

export interface ClassRow {
  grade: string
  class_name: string
  total: number
}

export interface MatchRosterRow {
  student_no: string
  name: string
  grade: string
  class_name: string
  missing?: string[]
  duplicate?: boolean
  error?: string
}

export interface MatchFile {
  id: string
  name: string
  logical_path: string
  size_bytes: number
  grade: string
  class_name: string
}

export interface MatchResult {
  rule: { id: string; name: string; rule_type: string }
  summary: {
    roster_total: number
    submitted: number
    missing: number
    duplicates: number
    orphans: number
    rate: number
    files_total: number
  }
  matched: { student: MatchRosterRow; files: MatchFile[] }[]
  missing: MatchRosterRow[]
  duplicates: { student: MatchRosterRow; files: MatchFile[] }[]
  orphans: MatchFile[]
}

export interface UploadInitResult {
  upload_id: string
  chunk_size: number
  total_chunks: number
  uploaded_chunks: number[]
  resumed: boolean
  instant: boolean
  payload_key: string
  file?: FileItem
}

export interface MetricsSnapshot {
  at: string
  cpu: number
  memory: number
  load1: number
  load5: number
  load15: number
  latency_p95: number
}

export interface DashboardMetrics {
  system: MetricsSnapshot
  history: MetricsSnapshot[]
  disk: { total_bytes: number; used_bytes: number; free_bytes: number; used_pct: number }
  types: { ext: string; count: number; size: number }[]
  traffic: {
    days: { day: string; upload_bytes: number; download_bytes: number }[]
    since_boot_upload: number
    since_boot_download: number
    requests: number
  }
  storage: { db_bytes: number; logs_bytes: number }
}
