import { memo } from 'react'
import { cn, getInitials } from '../lib/format'

interface AvatarProps {
  name: string
  color?: string
  size?: number
  presence?: 'online' | 'offline' | null
  className?: string
}

export const Avatar = memo(function Avatar({
  name,
  color = '#2f8f7a',
  size = 36,
  presence,
  className,
}: AvatarProps) {
  return (
    <span
      className={cn('avatar', className)}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.36)),
        background: `linear-gradient(145deg, ${color}, color-mix(in srgb, ${color} 72%, #0a1c19))`,
      }}
      aria-hidden="true"
    >
      <span>{getInitials(name)}</span>
      {presence && (
        <i className={cn('presence-dot', presence === 'online' ? 'is-online' : 'is-offline')} />
      )}
    </span>
  )
})
