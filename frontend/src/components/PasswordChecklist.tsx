import { Check } from 'lucide-react'
import { cx } from '@/lib/cx'
import styles from './PasswordChecklist.module.css'

const SEQUENCES = ['123456', '234567', 'abcdef', 'qwerty', 'asdfgh', 'zxcvbn', '987654']

export function passwordChecks(password: string, studentNo?: string) {
  const classes = [/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length
  const lower = password.toLowerCase()
  const hasSequence = SEQUENCES.some((s) => lower.includes(s))
  const hasRepeat = /(.)\1{3,}/.test(password)
  return [
    { key: 'len', label: '长度不少于 10 位', pass: password.length >= 10 },
    { key: 'class', label: '包含大写 / 小写 / 数字 / 符号中的至少三类', pass: classes >= 3 },
    { key: 'no', label: '不包含本人学号', pass: !studentNo || !password.includes(studentNo) },
    { key: 'seq', label: '不含连续数字或键盘序列', pass: !hasSequence },
    { key: 'repeat', label: '不含 4 位以上重复字符', pass: !hasRepeat },
  ]
}

export function PasswordChecklist({ password, studentNo }: { password: string; studentNo?: string }) {
  const checks = passwordChecks(password, studentNo)
  return (
    <div className={styles.list}>
      {checks.map((c) => (
        <div key={c.key} className={cx(styles.item, c.pass && styles.pass)}>
          <span className={styles.dot}>{c.pass && <Check size={9} strokeWidth={3} />}</span>
          {c.label}
        </div>
      ))}
    </div>
  )
}
