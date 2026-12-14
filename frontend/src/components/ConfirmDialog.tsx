import { useEffect, useState } from 'react'
import { Modal } from '@/components/Modal'
import { Button } from '@/components/Button'
import { TextField } from '@/components/Field'

export function ConfirmDialog({
  open,
  title,
  description,
  confirmText = '确认',
  cancelText = '取消',
  danger = true,
  requireText,
  loading,
  onCancel,
  onConfirm,
}: {
  open: boolean
  title: string
  description?: React.ReactNode
  confirmText?: string
  cancelText?: string
  danger?: boolean
  requireText?: string
  loading?: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const [typed, setTyped] = useState('')
  useEffect(() => {
    if (open) setTyped('')
  }, [open])
  const blocked = Boolean(requireText) && typed.trim() !== requireText
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            {cancelText}
          </Button>
          <Button variant={danger ? 'solidDanger' : 'primary'} disabled={blocked} loading={loading} onClick={onConfirm}>
            {confirmText}
          </Button>
        </>
      }
    >
      <div style={{ fontSize: 13, lineHeight: 1.8, color: 'var(--color-text-secondary)' }}>{description}</div>
      {requireText && (
        <div style={{ marginTop: 16 }}>
          <TextField
            label={`请输入「${requireText}」以继续`}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={requireText}
            autoFocus
          />
        </div>
      )}
    </Modal>
  )
}
