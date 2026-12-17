import { memo } from 'react'
import { cn } from '../lib/format'
import { activeStatus, formatStatusExpiry, type StatusLike, useStatusNow } from '../lib/status'

interface StatusChipProps {
  user: StatusLike
  variant?: 'chip' | 'inline' | 'text'
  className?: string
}

/** Estado visible junto al nombre; se oculta solo cuando caduca. */
export const StatusChip = memo(function StatusChip({
  user,
  variant = 'chip',
  className,
}: StatusChipProps) {
  const now = useStatusNow()
  const status = activeStatus(user, now)
  if (!status.active) return null
  const title = status.expiresAt
    ? `${status.label} · hasta ${formatStatusExpiry(status.expiresAt)}`
    : status.label
  if (variant === 'text') {
    return (
      <span className={cn('status-chip is-text', className)} title={title}>
        {status.label}
      </span>
    )
  }
  return (
    <span
      className={cn('status-chip', variant === 'inline' && 'is-inline', className)}
      title={title}
    >
      {status.emoji && <span aria-hidden="true">{status.emoji}</span>}
      {status.text && <span className="status-chip-text">{status.text}</span>}
    </span>
  )
})
