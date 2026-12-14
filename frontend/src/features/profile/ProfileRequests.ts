export interface ProfileRequest {
  id: string
  user_id: string
  student_no: string
  role: string
  old_name: string
  old_grade: string
  old_class_name: string
  new_name: string
  new_grade: string
  new_class_name: string
  reason: string
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  review_note: string
  reviewer_name?: string
  created_at: string
  reviewed_at: string | null
}

export const REQUEST_STATUS: Record<ProfileRequest['status'], string> = {
  pending: '待审核',
  approved: '已通过',
  rejected: '已驳回',
  cancelled: '已撤回',
}

/** 列出申请里实际有变化的字段，如「姓名：张三 → 张小三」 */
export function requestChanges(r: ProfileRequest): string[] {
  const out: string[] = []
  if (r.new_name !== r.old_name) out.push(`姓名：${r.old_name || '—'} → ${r.new_name}`)
  if (r.new_grade !== r.old_grade) out.push(`年级：${r.old_grade || '—'} → ${r.new_grade}`)
  if (r.new_class_name !== r.old_class_name) out.push(`班级：${r.old_class_name || '—'} → ${r.new_class_name}`)
  return out
}
