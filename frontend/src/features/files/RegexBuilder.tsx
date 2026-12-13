import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Plus, X } from 'lucide-react'
import { Segmented } from '@/components/Segmented'
import { Checkbox, TextField } from '@/components/Field'
import ui from '@/components/ui.module.css'
import styles from './MatchDrawer.module.css'

/** 文件名组成部分：学号固定 8 位，班号固定 6 位。 */
type Token = 'student_no' | 'class_no' | 'name'
type Anchor = 'start' | 'any'
type Sep = 'dash' | 'underscore' | 'space' | 'none' | 'auto'
type NameStyle = 'cn' | 'any'

const STUDENT_NO_LEN = 8
const CLASS_NO_LEN = 6

const TOKEN_META: Record<Token, { label: string; hint: string; example: string }> = {
  student_no: { label: '学号', hint: `${STUDENT_NO_LEN} 位数字`, example: '20260101' },
  class_no: { label: '班号', hint: `${CLASS_NO_LEN} 位数字`, example: '202603' },
  name: { label: '姓名', hint: '中文 2-4 字', example: '李明' },
}

const SEP_TEXT: Record<Sep, string> = { dash: '-', underscore: '_', space: ' ', none: '', auto: '-' }
const SEP_RE: Record<Sep, string> = { dash: '-', underscore: '_', space: String.raw`\s`, none: '', auto: String.raw`[-_\s]?` }

const NAME_CN = String.raw`[\x{4e00}-\x{9fa5}]{2,4}`

export function buildPattern(opts: { tokens: Token[]; anchor: Anchor; sep: Sep; nameStyle: NameStyle }): string {
  const prefix = opts.anchor === 'start' ? '^' : ''
  const parts = opts.tokens.map((t, i) => {
    if (t === 'student_no') return String.raw`(?P<student_no>\d{${STUDENT_NO_LEN}})`
    if (t === 'class_no') return String.raw`(?P<class_no>\d{${CLASS_NO_LEN}})`
    const last = i === opts.tokens.length - 1
    return `(?P<name>${opts.nameStyle === 'cn' ? NAME_CN : last ? '.+' : '.+?'})`
  })
  return prefix + parts.join(SEP_RE[opts.sep])
}

/** 根据当前组成生成示例文件名，如 20260101-李明.pdf */
export function buildExample(tokens: Token[], sep: Sep): string {
  if (tokens.length === 0) return ''
  return `${tokens.map((t) => TOKEN_META[t].example).join(SEP_TEXT[sep])}.pdf`
}

// 把 Go 的 RE2 写法转成浏览器 RegExp 能跑的形式，用于即时预览
function toJS(p: string): string {
  return p
    .replace(/\(\?P</g, '(?<')
    .replace(/\\x\{([0-9a-fA-F]{1,6})\}/g, (_, h: string) => '\\u' + h.padStart(4, '0'))
}

export function RegexBuilder({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [tokens, setTokens] = useState<Token[]>(['student_no', 'name'])
  const [anchor, setAnchor] = useState<Anchor>('start')
  const [sep, setSep] = useState<Sep>('dash')
  const [nameStyle, setNameStyle] = useState<NameStyle>('cn')
  const [advanced, setAdvanced] = useState(false)
  const example = useMemo(() => buildExample(tokens, sep), [tokens, sep])
  const [sample, setSample] = useState(example)
  const [sampleTouched, setSampleTouched] = useState(false)

  const generated = useMemo(() => buildPattern({ tokens, anchor, sep, nameStyle }), [tokens, anchor, sep, nameStyle])

  useEffect(() => {
    if (!advanced) onChange(generated)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generated, advanced])

  // 未手动修改测试文件名时，跟随示例格式自动更新
  useEffect(() => {
    if (!sampleTouched) setSample(example)
  }, [example, sampleTouched])

  const missingKey = !tokens.includes('student_no') && !tokens.includes('name')
  const available = (Object.keys(TOKEN_META) as Token[]).filter((t) => !tokens.includes(t))

  const move = (index: number, dir: -1 | 1) => {
    const next = [...tokens]
    const target = index + dir
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    setTokens(next)
  }

  const preview = useMemo(() => {
    const name = sample.replace(/\.[^.]+$/, '')
    if (!name) return { ok: false, no: '', person: '', cls: '', error: '' }
    try {
      const re = new RegExp(toJS(value))
      const m = re.exec(name)
      if (!m || !m.groups) return { ok: false, no: '', person: '', cls: '', error: '' }
      return { ok: true, no: m.groups.student_no ?? '', person: m.groups.name ?? '', cls: m.groups.class_no ?? '', error: '' }
    } catch (err) {
      return { ok: false, no: '', person: '', cls: '', error: err instanceof Error ? err.message : '表达式无效' }
    }
  }, [value, sample])

  return (
    <div className={styles.builder}>
      {!advanced && (
        <>
          <div className={styles.builderRow}>
            <span className={styles.builderLabel}>文件名组成</span>
            <div className={styles.tokenRow}>
              {tokens.map((t, i) => (
                <span key={t} className={styles.tokenWrap}>
                  {i > 0 && SEP_TEXT[sep] && <span className={styles.tokenSep}>{sep === 'space' ? '␣' : SEP_TEXT[sep]}</span>}
                  <span className={styles.token}>
                    <button type="button" className={styles.tokenBtn} aria-label={`${TOKEN_META[t].label}左移`} disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowLeft size={12} />
                    </button>
                    <span className={styles.tokenText}>
                      {TOKEN_META[t].label}
                      <small>{t === 'name' && nameStyle === 'any' ? '任意字符' : TOKEN_META[t].hint}</small>
                    </span>
                    <button type="button" className={styles.tokenBtn} aria-label={`${TOKEN_META[t].label}右移`} disabled={i === tokens.length - 1} onClick={() => move(i, 1)}>
                      <ArrowRight size={12} />
                    </button>
                    <button type="button" className={styles.tokenBtn} aria-label={`移除${TOKEN_META[t].label}`} onClick={() => setTokens(tokens.filter((x) => x !== t))}>
                      <X size={12} />
                    </button>
                  </span>
                </span>
              ))}
              {available.map((t) => (
                <button key={t} type="button" className={styles.tokenAdd} onClick={() => setTokens([...tokens, t])}>
                  <Plus size={12} /> {TOKEN_META[t].label}
                </button>
              ))}
            </div>
          </div>
          <div className={styles.builderRow}>
            <span className={styles.builderLabel}>分隔符</span>
            <Segmented<Sep>
              value={sep}
              onChange={setSep}
              options={[
                { value: 'dash', label: '横线 -' },
                { value: 'underscore', label: '下划线 _' },
                { value: 'space', label: '空格' },
                { value: 'none', label: '无' },
                { value: 'auto', label: '都可以' },
              ]}
            />
          </div>
          <div className={styles.builderRow}>
            <span className={styles.builderLabel}>出现位置</span>
            <Segmented<Anchor>
              value={anchor}
              onChange={setAnchor}
              options={[
                { value: 'start', label: '文件名开头' },
                { value: 'any', label: '任意位置' },
              ]}
            />
          </div>
          {tokens.includes('name') && (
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
          )}

          <div className={styles.exampleBox}>
            <span className={styles.exampleLabel}>示例格式</span>
            {example ? <code className={styles.exampleCode}>{example}</code> : <span className={styles.previewBad}>请至少添加一项</span>}
            {missingKey && tokens.length > 0 && <span className={styles.previewBad}>需要包含学号或姓名才能与名单核对</span>}
          </div>
        </>
      )}

      <div className={styles.patternBox}>
        <div className={styles.patternHead}>
          <span>匹配表达式</span>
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
          label="用一个文件名试试"
          value={sample}
          onChange={(e) => {
            setSample(e.target.value)
            setSampleTouched(true)
          }}
          placeholder={example || '20260101-李明.pdf'}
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
              {preview.no && <span className={styles.previewChip}>学号 {preview.no}</span>}
              {preview.cls && <span className={styles.previewChip}>班号 {preview.cls}</span>}
              {preview.person && <span className={styles.previewChip}>姓名 {preview.person}</span>}
            </>
          ) : (
            <span className={styles.previewBad}>
              <X size={13} /> 匹配不上，检查位数或分隔符
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
