import { Bot } from 'lucide-react'
import { memo, useState } from 'react'
import { cn, getInitials } from '../lib/format'

interface AvatarProps {
  name: string
  color?: string
  /** URL de la foto de perfil; si falla se muestran las iniciales. */
  src?: string | null
  size?: number
  presence?: 'online' | 'offline' | null
  className?: string
  /** Los agentes muestran el icono de bot en lugar de iniciales. */
  agent?: boolean
}

export const Avatar = memo(function Avatar({
  name,
  color = '#2f8f7a',
  src = null,
  size = 36,
  presence,
  className,
  agent = false,
}: AvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const showImage = Boolean(src) && failedSrc !== src

  return (
    <span
      className={cn('avatar', agent && 'is-agent', showImage && 'has-image', className)}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.36)),
        background: `linear-gradient(145deg, ${color}, color-mix(in srgb, ${color} 72%, #0a1c19))`,
      }}
      aria-hidden="true"
    >
      {showImage ? (
        <img
          className="avatar-img"
          src={src ?? undefined}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setFailedSrc(src ?? null)}
        />
      ) : agent ? (
        <Bot size={Math.max(12, Math.round(size * 0.52))} strokeWidth={2.1} aria-hidden="true" />
      ) : (
        <span>{getInitials(name)}</span>
      )}
      {presence && (
        <i className={cn('presence-dot', presence === 'online' ? 'is-online' : 'is-offline')} />
      )}
    </span>
  )
})
