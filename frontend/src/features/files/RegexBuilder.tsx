import { useEffect, useMemo, useState } from 'react'
import { Check, X } from 'lucide-react'
import { Segmented } from '@/components/Segmented'
import { Checkbox, TextField } from '@/components/Field'
import ui from '@/components/ui.module.css'
import styles from './MatchDrawer.module.css'

type NoLen = '8' | '10' | '12' | 'any'
type Anchor = 'start' | 'any'
type Sep = 'auto' | 'dash' | 'space'
type NameStyle = 'cn' | 'any'

const NAME_CLASS = String.raw`[\x{4e00}-\x{9fa5}]{2,4}`

export function buildPattern(opts: {
  noLen: NoLen
  anchor: Anchor
  withName: boolean
  sep: Sep
  nameStyle: NameStyle
}): string {
  const noCore = opts.noLen === 'any' ? String.raw`\d{6,}` : String.raw`\d{${opts.noLen}}`
  const prefix = opts.anchor === 'start' ? '^' : ''
  if (!opts.withName) return `${prefix}(?P<student_no>${noCore})`
  const sep =
    opts.sep === 'dash' ? '[-_]' : opts.sep === 'space' ? String.raw`\s` : String.raw`[-_\s]?`
  const nameCore = opts.nameStyle === 'cn' ? NAME_CLASS : '.+'
  return `${prefix}(?P<student_no>${noCore})${sep}(?P<name>${nameCore})`
}

// 把 Go 的 RE2 写法转成浏览器 RegExp 能跑的形式，用于即时预览
function toJS(p: string): string {
  return p
    .replace(/\(\?P</g, '(?<')
    .replace(/\\x\{([0-9a-fA-F]{1,6})\}/g, (_, h: string) => '\\u' + h.padStart(4, '0'))
}

export function RegexBuilder({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [noLen, setNoLen] = useState<NoLen>('any')
  const [anchor, setAnchor] = useState<Anchor>('start')
  const [withName, setWithName] = useState(true)
  const [sep, setSep] = useState<Sep>('auto')
  const [nameStyle, setNameStyle] = useState<NameStyle>('cn')
  const [advanced, setAdvanced] = useState(false)
  const [sample, setSample] = useState('20260001-李明.pdf')

  const generated = useMemo(
    () => buildPattern({ noLen, anchor, withName, sep, nameStyle }),
    [noLen, anchor, withName, sep, nameStyle],
  )

  useEffect(() => {
    if (!advanced) onChange(generated)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generated, advanced])

  const preview = useMemo(() => {
    const name = sample.replace(/\.[^.]+$/, '')
    if (!name) return { ok: false, no: '', person: '', error: '' }
    try {
      const re = new RegExp(toJS(value))
      const m = re.exec(name)
      if (!m || !m.groups) return { ok: false, no: '', person: '', error: '' }
      return { ok: true, no: m.groups.student_no ?? '', person: m.groups.name ?? '', error: '' }
    } catch (err) {
      return { ok: false, no: '', person: '', error: err instanceof Error ? err.message : '表达式无效' }
    }
  }, [value, sample])

  return (
    <div className={styles.builder}>
      <div className={styles.builderRow}>
        <span className={styles.builderLabel}>学号位数</span>
        <Segmented<NoLen>
          value={noLen}
          onChange={setNoLen}
          options={[
            { value: '8', label: '8 位' },
            { value: '10', label: '10 位' },
            { value: '12', label: '12 位' },
            { value: 'any', label: '不限' },
          ]}
        />
      </div>
      <div className={styles.builderRow}>
        <span className={styles.builderLabel}>学号位置</span>
        <Segmented<Anchor>
          value={anchor}
          onChange={setAnchor}
          options={[
            { value: 'start', label: '文件名开头' },
            { value: 'any', label: '任意位置' },
          ]}
        />
      </div>
      <div className={styles.builderRow}>
        <span className={styles.builderLabel}>匹配内容</span>
        <Segmented<'no' | 'both'>
          value={withName ? 'both' : 'no'}
          onChange={(v) => setWithName(v === 'both')}
          options={[
            { value: 'no', label: '仅学号' },
            { value: 'both', label: '学号 + 姓名' },
          ]}
        />
      </div>
      {withName && (
        <>
          <div className={styles.builderRow}>
            <span className={styles.builderLabel}>学号与姓名之间</span>
            <Segmented<Sep>
              value={sep}
              onChange={setSep}
              options={[
                { value: 'auto', label: '自动' },
                { value: 'dash', label: '横线/下划线' },
                { value: 'space', label: '空格' },
              ]}
            />
          </div>
          <div className={styles.builderRow}>
            <span className={styles.builderLabel}>姓名形式</span>
            <Segmented<NameStyle>
              value={nameStyle}
              onChange={setNameStyle}
              options={[
                { value: 'cn', label: '中文 2-4 字' },
                { value: 'any', label: '任意字符' },
              ]}
            />
          </div>
        </>
      )}

      <div className={styles.patternBox}>
        <div className={styles.patternHead}>
          <span>生成的表达式</span>
          <Checkbox label="手写正则" checked={advanced} onChange={setAdvanced} />
        </div>
        {advanced ? (
          <TextField value={value} onChange={(e) => onChange(e.target.value)} className={ui.mono} placeholder="^(?P<student_no>\d{8})[-_](?P<name>.+)" />
        ) : (
          <code className={styles.patternCode}>{value}</code>
        )}
      </div>

      <div className={styles.previewBox}>
        <TextField
          label="用一个真实文件名试试"
          value={sample}
          onChange={(e) => setSample(e.target.value)}
          placeholder="20260001-李明.pdf"
        />
        <div className={styles.previewResult}>
          {preview.error ? (
            <span className={styles.previewBad}>
              <X size={13} /> {preview.error}
            </span>
          ) : preview.ok ? (
            <>
              <span className={styles.previewOk}>
                <Check size={13} /> 匹配成功
              </span>
              <span className={styles.previewChip}>学号 {preview.no || '—'}</span>
              <span className={styles.previewChip}>姓名 {preview.person || '—'}</span>
            </>
          ) : (
            <span className={styles.previewBad}>
              <X size={13} /> 这个文件名匹配不上，检查一下位数或分隔符
            </span>
          )}
        </div>
        <div className={ui.hint}>
          表达式会在服务器按文件名（去掉扩展名）逐条匹配，学号/姓名需与花名册中的记录完全一致才算对上。
        </div>
      </div>
    </div>
  )
}
