import { DEFAULT_WORKSPACE_COLOR } from '@nexo/shared'
import { useState } from 'react'
import { cn, getInitials } from '../lib/format'

interface WorkspaceMarkProps {
  workspace: {
    name: string
    color?: string
    iconUrl?: string | null
  }
  size?: number
  className?: string
}

/** Icono del espacio: imagen subida por administración o iniciales con su color. */
export function WorkspaceMark({ workspace, size = 36, className }: WorkspaceMarkProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const color = workspace.color || DEFAULT_WORKSPACE_COLOR
  const showImage = Boolean(workspace.iconUrl) && failedUrl !== workspace.iconUrl
  return (
    <span
      className={cn('workspace-mark', showImage && 'has-image', className)}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.36)),
        background: `linear-gradient(145deg, ${color}, color-mix(in srgb, ${color} 66%, #06120f))`,
      }}
      aria-hidden="true"
    >
      {showImage ? (
        <img
          src={workspace.iconUrl ?? undefined}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setFailedUrl(workspace.iconUrl ?? null)}
        />
      ) : (
        <span>{getInitials(workspace.name)}</span>
      )}
    </span>
  )
}
