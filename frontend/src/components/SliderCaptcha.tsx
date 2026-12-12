import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ChevronRight, RefreshCw } from 'lucide-react'
import { api } from '@/lib/api'
import { cx } from '@/lib/cx'
import { toast } from '@/stores/ui'
import styles from './SliderCaptcha.module.css'

interface Challenge {
  challenge_id: string
  mode?: 'slide' | 'puzzle'
  bg?: string
  piece?: string
  width: number
  height: number
  piece_size: number
  piece_y?: number
  tolerance: number
  required_x?: number
}

interface Point {
  x: number
  y: number
  t: number
}

const IMAGE_WIDTH = 340
const HANDLE_WIDTH = 52
const TRAVEL = IMAGE_WIDTH - HANDLE_WIDTH

export function SliderCaptcha({
  onTicket,
  resetKey = 0,
}: {
  onTicket: (ticket: string) => void
  resetKey?: number
}) {
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [progress, setProgress] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [status, setStatus] = useState<'idle' | 'checking' | 'ok' | 'error'>('idle')
  const [message, setMessage] = useState('')
  const barRef = useRef<HTMLDivElement | null>(null)
  const startRef = useRef<{ clientX: number; t: number } | null>(null)
  const trackRef = useRef<Point[]>([])
  const ticketRef = useRef('')

  const isPuzzle = challenge?.mode === 'puzzle'

  const load = useCallback(async () => {
    setStatus('idle')
    setMessage('')
    setProgress(0)
    trackRef.current = []
    ticketRef.current = ''
    try {
      const data = await api<Challenge>('/api/auth/captcha')
      setChallenge(data)
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '验证码加载失败')
      setStatus('error')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load, resetKey])

  const requiredProgress = (challenge?.required_x ? challenge.required_x / TRAVEL : 0.92)

  const ratioFromEvent = (clientX: number) => {
    const el = barRef.current
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    const usable = rect.width - HANDLE_WIDTH
    if (usable <= 0) return 0
    return Math.max(0, Math.min(1, (clientX - rect.left - HANDLE_WIDTH / 2) / usable))
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if (status === 'checking' || status === 'ok' || !challenge) return
    e.currentTarget.setPointerCapture(e.pointerId)
    startRef.current = { clientX: e.clientX, t: performance.now() }
    const p = ratioFromEvent(e.clientX)
    setProgress(p)
    trackRef.current = [{ x: p * TRAVEL, y: 1, t: 0 }]
    setDragging(true)
    setStatus('idle')
    setMessage('')
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging || !startRef.current || !barRef.current) return
    const p = ratioFromEvent(e.clientX)
    const rect = barRef.current.getBoundingClientRect()
    setProgress(p)
    trackRef.current.push({
      x: p * TRAVEL,
      y: Math.max(0, Math.min(6, ((e.clientY - rect.top) / rect.height) * 6)),
      t: performance.now() - startRef.current.t,
    })
  }

  const finish = async () => {
    if (!dragging) return
    setDragging(false)
    if (!challenge) return
    if (isPuzzle) {
      setMessage('拼图模式已停用，请刷新页面')
      return
    }
    if (progress < requiredProgress - 0.02) {
      setMessage('请把滑块拖到最右侧')
      setStatus('error')
      setProgress(0)
      trackRef.current = []
      return
    }
    const offset = Math.max(progress, requiredProgress) * TRAVEL
    const last = trackRef.current[trackRef.current.length - 1]
    trackRef.current.push({ x: offset, y: last?.y ?? 1, t: (last?.t ?? 0) + 18 })
    setStatus('checking')
    try {
      const res = await api<{ ticket: string }>('/api/auth/captcha/verify', {
        method: 'POST',
        body: { challenge_id: challenge.challenge_id, offset, track: trackRef.current },
      })
      ticketRef.current = res.ticket
      setStatus('ok')
      setProgress(1)
      setMessage('验证通过')
      onTicket(res.ticket)
    } catch (err) {
      setStatus('error')
      setProgress(0)
      trackRef.current = []
      setMessage(err instanceof Error ? err.message : '验证失败')
      toast.error(err instanceof Error ? err.message : '验证失败，请重试')
      void load()
    }
  }

  return (
    <div className={styles.wrap}>
      {isPuzzle && challenge?.bg && (
        <div className={styles.stage}>
          <img src={challenge.bg} alt="滑块验证背景" draggable={false} />
        </div>
      )}
      <div
        ref={barRef}
        className={cx(styles.bar, status === 'ok' && styles.ok, status === 'error' && styles.error)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => void finish()}
        onPointerCancel={() => void finish()}
      >
        <div className={styles.progress} style={{ width: `${progress * 100}%` }} />
        <div
          className={styles.handle}
          style={{ left: `calc(${progress * 100}% - ${progress * HANDLE_WIDTH}px)` }}
          aria-hidden="true"
        >
          {status === 'ok' ? (
            <Check size={18} />
          ) : status === 'checking' ? (
            <RefreshCw size={16} className={styles.spin} />
          ) : (
            <ChevronRight size={18} />
          )}
        </div>
        <div className={cx(styles.barText, status === 'error' && styles.errorText)}>
          {status === 'ok' ? '验证通过' : status === 'checking' ? '校验中…' : message || '按住滑块，拖到最右侧'}
        </div>
      </div>
      {status !== 'ok' && <div className={styles.hint}>拖动滑块到最右侧即可完成安全验证</div>}
    </div>
  )
}
