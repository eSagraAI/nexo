import type { WorkspaceSummary } from '@nexo/shared'
import { Moon, Plus, Sun } from 'lucide-react'
import { cn, getInitials } from '../lib/format'
import { LogoMark } from './Logo'

const TILE_GRADIENTS = [
  ['#2f8f7a', '#164c41'],
  ['#d07a4a', '#7f3f24'],
  ['#5b7fc7', '#2f4780'],
  ['#b05d8f', '#6a3154'],
  ['#b58a2f', '#6c5017'],
  ['#3f8ea6', '#1e4d5c'],
  ['#7a6bc9', '#3f357c'],
  ['#c05a5a', '#6f2b2b'],
]

function gradientFor(name: string): string {
  let hash = 0
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0
  }
  const pair = TILE_GRADIENTS[hash % TILE_GRADIENTS.length] ?? TILE_GRADIENTS[0]
  return `linear-gradient(145deg, ${pair?.[0]}, ${pair?.[1]})`
}

interface WorkspaceRailProps {
  workspaces: WorkspaceSummary[]
  activeWorkspaceId: string | null
  unreadByWorkspace: Record<string, number>
  onSelect: (workspaceId: string) => void
  onCreate: () => void
  theme: 'light' | 'dark'
  onToggleTheme: () => void
}

export function WorkspaceRail({
  workspaces,
  activeWorkspaceId,
  unreadByWorkspace,
  onSelect,
  onCreate,
  theme,
  onToggleTheme,
}: WorkspaceRailProps) {
  return (
    <nav className="rail" aria-label="Tus espacios">
      <div className="rail-logo" title="Nexo">
        <LogoMark size={38} />
      </div>
      <div className="rail-divider" aria-hidden="true" />
      <div className="rail-list">
        {workspaces.map((workspace) => {
          const active = workspace.id === activeWorkspaceId
          const unread = unreadByWorkspace[workspace.id] ?? 0
          return (
            <button
              key={workspace.id}
              type="button"
              className={cn('rail-ws', active && 'is-active')}
              onClick={() => onSelect(workspace.id)}
              aria-label={`${workspace.name}${unread > 0 ? `, ${unread} sin leer` : ''}`}
              aria-current={active ? 'page' : undefined}
              title={workspace.name}
            >
              <span className="rail-ws-tile" style={{ background: gradientFor(workspace.name) }}>
                {getInitials(workspace.name)}
              </span>
              {unread > 0 && (
                <span className="rail-badge" aria-hidden="true">
                  {unread > 99 ? '99+' : unread}
                </span>
              )}
            </button>
          )
        })}
        <button
          type="button"
          className="rail-add"
          onClick={onCreate}
          aria-label="Crear otro espacio"
          title="Crear otro espacio"
        >
          <Plus size={19} />
        </button>
      </div>
      <div className="rail-bottom">
        <button
          type="button"
          className="rail-utility"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
          title={theme === 'dark' ? 'Tema claro' : 'Tema oscuro'}
        >
          {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </button>
      </div>
    </nav>
  )
}
