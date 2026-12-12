import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, FileUp, Sparkles } from 'lucide-react'
import { api, apiBlob, saveBlob } from '@/lib/api'
import { formatBytes } from '@/lib/format'
import { toast } from '@/stores/ui'
import { Drawer } from '@/components/Modal'
import { Button } from '@/components/Button'
import { SelectField } from '@/components/Field'
import { RegexBuilder } from './RegexBuilder'
import { Segmented, Tabs } from '@/components/Segmented'
import { EmptyState, Spinner } from '@/components/Common'
import type { MatchResult, MatchRosterRow } from '@/lib/types'
import ui from '@/components/ui.module.css'
import styles from './MatchDrawer.module.css'

type RuleType = 'roster' | 'student_no' | 'name' | 'both' | 'regex'
type ResultTab = 'matched' | 'missing' | 'duplicates' | 'orphans'

interface Rule {
  id: string
  name: string
  rule_type: string
  pattern: string
  roster_size: number
}

export function MatchDrawer({ open, onClose, taskId }: { open: boolean; onClose: () => void; taskId: string }) {
  const [ruleType, setRuleType] = useState<RuleType>('roster')
  const [ruleId, setRuleId] = useState('')
  const [pattern, setPattern] = useState('^(?<student_no>\\d{8,12})[_-]?(?<name>[\\u4e00-\\u9fa5]{2,4})')
  const [result, setResult] = useState<MatchResult | null>(null)
  const [tab, setTab] = useState<ResultTab>('matched')
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const rulesQuery = useQuery({
    queryKey: ['match-rules', taskId],
    queryFn: () => api<{ items: Rule[] }>(`/api/match/rules?task_id=${taskId}`),
    enabled: open && Boolean(taskId),
  })

  const uploadRoster = async (file: File) => {
    if (!taskId) {
      toast.error('请先在文件管理器中选定任务')
      return
    }
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('task_id', taskId)
      fd.append('file', file)
      const res = await api<{ rule: Rule; rows: MatchRosterRow[]; missing_count: number }>('/api/match/roster', {
        method: 'POST',
        formData: fd,
      })
      toast.success(`花名册已导入 ${res.rule.roster_size} 人${res.missing_count ? `，${res.missing_count} 行信息不完整` : ''}`)
      setRuleId(res.rule.id)
      setRuleType('roster')
      await rulesQuery.refetch()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导入失败')
    } finally {
      setUploading(false)
    }
  }

  const run = async () => {
    if (!taskId) return
    setBusy(true)
    try {
      let activeRuleId = ruleId
      if (!activeRuleId) {
        const created = await api<{ rule: { id: string } }>('/api/match/rules', {
          method: 'POST',
          body: { task_id: taskId, rule_type: ruleType, pattern, roster_data: [] },
        })
        activeRuleId = created.rule.id
      }
      const res = await api<MatchResult>('/api/match/run', {
        method: 'POST',
        body: { task_id: taskId, rule_id: activeRuleId, rule_type: ruleType, pattern },
      })
      setResult(res)
      setTab(res.summary.submitted > 0 ? 'matched' : 'missing')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '匹配失败')
    } finally {
      setBusy(false)
    }
  }

  const exportMissing = async () => {
    if (!taskId || !result) return
    try {
      const blob = await apiBlob(`/api/match/export-missing?task_id=${taskId}&rule_id=${result.rule.id}`)
      saveBlob(blob, '未交名单统计表.xlsx')
      toast.success('未交名单已导出')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出失败')
    }
  }

  const rules = rulesQuery.data?.items ?? []

  return (
    <Drawer
      open={open}
      onClose={onClose}
      wide
      title="名单导入与智能核对"
      description="上传标准花名册，系统按文件名中的学号/姓名自动比对，输出已交、未交与异常清单。"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>关闭</Button>
          <Button variant="primary" loading={busy} icon={<Sparkles size={15} />} onClick={() => void run()}>
            开始比对
          </Button>
        </>
      }
    >
      <div className={styles.steps}>
        <div className={`${styles.step} ${styles.stepActive}`}>
          <div className={styles.stepIndex}>1</div>
          <div className={styles.stepTitle}>导入基准花名册</div>
          <div className={styles.stepHint}>支持 .xlsx / .csv，含学号、姓名、班级、年级</div>
          <Button
            size="sm"
            variant="secondary"
            style={{ marginTop: 10 }}
            loading={uploading}
            icon={<FileUp size={14} />}
            onClick={() => fileRef.current?.click()}
          >
            选择表格
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className={styles.fileInput}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void uploadRoster(f)
              e.target.value = ''
            }}
          />
        </div>
        <div className={`${styles.step} ${rules.length > 0 ? styles.stepActive : ''}`}>
          <div className={styles.stepIndex}>2</div>
          <div className={styles.stepTitle}>选择花名册 / 规则类型</div>
          <div className={styles.stepHint}>已导入 {rules.length} 份名单</div>
          <SelectField
            value={ruleId}
            onChange={setRuleId}
            size="sm"
            style={{ marginTop: 8 }}
            ariaLabel="选择花名册"
            options={[
              { value: '', label: '未选择名单' },
              ...rules.map((r) => ({ value: r.id, label: `${r.name}（${r.roster_size} 人）` })),
            ]}
          />
        </div>
        <div className={styles.step}>
          <div className={styles.stepIndex}>3</div>
          <div className={styles.stepTitle}>匹配方式</div>
          <div className={styles.stepHint}>默认按学号匹配，可切换姓名或自定义正则</div>
          <div style={{ marginTop: 8 }}>
            <Segmented<RuleType>
              value={ruleType}
              onChange={setRuleType}
              options={[
                { value: 'roster', label: '学号' },
                { value: 'both', label: '学号+姓名' },
                { value: 'regex', label: '正则' },
              ]}
            />
          </div>
        </div>
      </div>

      {ruleType === 'regex' && (
        <>
          <div className={ui.label} style={{ marginBottom: 8 }}>按文件名生成匹配规则</div>
          <RegexBuilder value={pattern} onChange={setPattern} />
        </>
      )}

      {!taskId && <div className={styles.hintBox}>请先在文件管理器顶部选择具体任务，再使用名单核对工具。</div>}

      {result && (
        <>
          <div className={styles.summaryGrid}>
            <div className={styles.summaryCell}>
              <div className={styles.summaryValue}>{result.summary.roster_total}</div>
              <div className={styles.summaryLabel}>名单人数</div>
            </div>
            <div className={styles.summaryCell}>
              <div className={styles.summaryValue}>{result.summary.submitted}</div>
              <div className={styles.summaryLabel}>已交</div>
            </div>
            <div className={styles.summaryCell}>
              <div className={styles.summaryValue}>{result.summary.missing}</div>
              <div className={styles.summaryLabel}>未交</div>
            </div>
            <div className={styles.summaryCell}>
              <div className={styles.summaryValue}>{result.summary.duplicates}</div>
              <div className={styles.summaryLabel}>重复提交</div>
            </div>
            <div className={styles.summaryCell}>
              <div className={styles.summaryValue}>{result.summary.rate}%</div>
              <div className={styles.summaryLabel}>提交率</div>
            </div>
          </div>

          <Tabs<ResultTab>
            value={tab}
            onChange={setTab}
            options={[
              { value: 'matched', label: `已交 ${result.summary.submitted}` },
              { value: 'missing', label: `未交 ${result.summary.missing}` },
              { value: 'duplicates', label: `重复 ${result.summary.duplicates}` },
              { value: 'orphans', label: `无法解析 ${result.summary.orphans}` },
            ]}
          />

          {tab === 'matched' && (
            <div className={styles.list}>
              {result.matched.length === 0 && <EmptyState title="暂无已交记录" hint="请确认名单是否导入或匹配规则是否正确。" />}
              {result.matched.map((m) => (
                <div className={styles.listRow} key={m.student.student_no + m.student.name}>
                  <div>
                    <div>
                      {m.student.grade}
                      {m.student.class_name} · {m.student.name}
                    </div>
                    <div className={styles.listSub}>{m.student.student_no} · {m.files.length} 个文件</div>
                  </div>
                  <div className={styles.files}>
                    {m.files.map((f) => (
                      <span key={f.id}>{f.name}</span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'missing' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
                <Button size="sm" variant="secondary" icon={<Download size={14} />} onClick={() => void exportMissing()}>
                  导出未交名单
                </Button>
              </div>
              <div className={styles.list}>
                {result.missing.length === 0 && <EmptyState title="全部已交" hint="名单中所有学生均已匹配到文件。" />}
                {result.missing.map((m) => (
                  <div className={styles.listRow} key={m.student_no + m.name}>
                    <div>
                      {m.grade}
                      {m.class_name} · {m.name}
                    </div>
                    <span className={styles.listSub}>{m.student_no}</span>
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === 'duplicates' && (
            <div className={styles.list}>
              {result.duplicates.length === 0 && <EmptyState title="无重复提交" />}
              {result.duplicates.map((m) => (
                <div className={styles.listRow} key={m.student.student_no + m.student.name}>
                  <div>
                    {m.student.grade}
                    {m.student.class_name} · {m.student.name}
                    <div className={styles.listSub}>{m.student.student_no}</div>
                  </div>
                  <div className={styles.files}>
                    {m.files.map((f) => (
                      <span key={f.id}>
                        {f.name}（{formatBytes(f.size_bytes)}）
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'orphans' && (
            <div className={styles.list}>
              {result.orphans.length === 0 && <EmptyState title="无孤立文件" />}
              {result.orphans.map((f) => (
                <div className={styles.listRow} key={f.id}>
                  <div>
                    {f.name}
                    <div className={styles.listSub}>{f.logical_path}</div>
                  </div>
                  <span className={styles.listSub}>{formatBytes(f.size_bytes)}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {busy && !result && (
        <div style={{ padding: 40, display: 'grid', placeItems: 'center' }}>
          <Spinner />
        </div>
      )}

      <div className={styles.hintBox} style={{ marginTop: 16 }}>
        匹配规则：文件名默认忽略扩展名与常见分隔符（空格、下划线、短横线）；同一学生匹配到多份文件会被标记为“重复提交”，无法解析出学号/姓名的文件归入“无法解析”，需人工核对。
      </div>
    </Drawer>
  )
}
