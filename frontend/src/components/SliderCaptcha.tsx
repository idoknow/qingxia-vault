import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Lock, RefreshCw } from 'lucide-react'
import { api } from '@/lib/api'
import { cx } from '@/lib/cx'
import { toast } from '@/stores/ui'
import styles from './SliderCaptcha.module.css'

interface Challenge {
  challenge_id: string
  bg: string
  piece: string
  width: number
  height: number
  piece_size: number
  piece_y: number
  tolerance: number
}

interface Point {
  x: number
  y: number
  t: number
}

const IMAGE_WIDTH = 340
const PIECE_RATIO = 56 / 340

export function SliderCaptcha({
  onTicket,
  resetKey = 0,
}: {
  onTicket: (ticket: string) => void
  resetKey?: number
}) {
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [offset, setOffset] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [status, setStatus] = useState<'idle' | 'checking' | 'ok' | 'error'>('idle')
  const [message, setMessage] = useState('')
  const stageRef = useRef<HTMLDivElement | null>(null)
  const startRef = useRef<{ clientX: number; offset: number; t: number } | null>(null)
  const trackRef = useRef<Point[]>([])
  const ticketRef = useRef('')

  const load = useCallback(async () => {
    setStatus('idle')
    setMessage('')
    setOffset(0)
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

  const maxOffset = IMAGE_WIDTH * (1 - PIECE_RATIO)

  const onPointerDown = (e: React.PointerEvent) => {
    if (status === 'checking' || status === 'ok' || !challenge) return
    e.currentTarget.setPointerCapture(e.pointerId)
    startRef.current = { clientX: e.clientX, offset, t: performance.now() }
    trackRef.current = [{ x: offset, y: 0, t: 0 }]
    setDragging(true)
    setStatus('idle')
    setMessage('')
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging || !startRef.current || !stageRef.current) return
    const rect = stageRef.current.getBoundingClientRect()
    const delta = ((e.clientX - startRef.current.clientX) / rect.width) * IMAGE_WIDTH
    const next = Math.max(0, Math.min(maxOffset, startRef.current.offset + delta))
    setOffset(next)
    trackRef.current.push({
      x: next,
      y: Math.max(0, Math.min(6, (e.clientY - rect.top) / rect.height * 6)),
      t: performance.now() - startRef.current.t,
    })
  }

  const finish = async () => {
    if (!dragging) return
    setDragging(false)
    if (!challenge) return
    if (offset < 8) {
      setMessage('请拖动滑块完成拼图')
      setStatus('error')
      return
    }
    // 人类拖拽会在松开时产生收尾微调，补充一个尾点以体现自然减速。
    const last = trackRef.current[trackRef.current.length - 1]
    trackRef.current.push({ x: offset, y: last?.y ?? 0, t: (last?.t ?? 0) + 18 })
    setStatus('checking')
    try {
      const res = await api<{ ticket: string }>('/api/auth/captcha/verify', {
        method: 'POST',
        body: { challenge_id: challenge.challenge_id, offset, track: trackRef.current },
      })
      ticketRef.current = res.ticket
      setStatus('ok')
      setMessage('验证通过')
      onTicket(res.ticket)
    } catch (err) {
      setStatus('error')
      setMessage(err instanceof Error ? err.message : '验证失败')
      toast.error(err instanceof Error ? err.message : '验证失败，请重试')
      void load()
    }
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.stage} ref={stageRef}>
        {challenge ? (
          <>
            <img src={challenge.bg} alt="滑块验证背景" draggable={false} />
            <img
              className={styles.piece}
              src={challenge.piece}
              alt="拼图块"
              draggable={false}
              style={{ left: `${(offset / IMAGE_WIDTH) * 100}%`, top: `${(challenge.piece_y / 180) * 100}%` }}
            />
            <button className={styles.refresh} onClick={() => void load()} aria-label="刷新验证码" type="button">
              <RefreshCw size={13} />
            </button>
          </>
        ) : (
          <div className={styles.barText}>安全验证加载中…</div>
        )}
      </div>
      <div
        className={cx(styles.bar, status === 'ok' && styles.ok, status === 'error' && styles.error)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => void finish()}
        onPointerCancel={() => void finish()}
      >
        <div className={styles.progress} style={{ width: `${(offset / maxOffset) * 100}%` }} />
        <button
          type="button"
          className={styles.handle}
          style={{ transform: `translateX(${(offset / maxOffset) * (IMAGE_WIDTH - 52)}px)` }}
          aria-label="拖动滑块"
        >
          {status === 'ok' ? <Check size={18} /> : status === 'checking' ? <RefreshCw size={16} /> : <Lock size={16} />}
        </button>
        <div className={cx(styles.barText, status === 'error' && styles.errorText)}>
          {status === 'ok' ? '验证通过' : message || '向右拖动滑块完成拼图'}
        </div>
      </div>
      {status !== 'ok' && <div className={styles.hint}>系统将校验拖拽轨迹，请勿使用脚本或自动化工具</div>}
    </div>
  )
}
