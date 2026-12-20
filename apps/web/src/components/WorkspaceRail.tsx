import type { ResolvedTheme, WorkspaceSummary } from '@nexo/shared'
import { Moon, Plus, Sun } from 'lucide-react'
import { isDarkTheme } from '../lib/appearance'
import { cn } from '../lib/format'
import { LogoMark } from './Logo'
import { WorkspaceMark } from './WorkspaceMark'

interface WorkspaceRailProps {
  workspaces: WorkspaceSummary[]
  activeWorkspaceId: string | null
  unreadByWorkspace: Record<string, number>
  mentionByWorkspace: Record<string, boolean>
  onSelect: (workspaceId: string) => void
  onCreate: () => void
  theme: ResolvedTheme
  onToggleTheme: () => void
}

export function WorkspaceRail({
  workspaces,
  activeWorkspaceId,
  unreadByWorkspace,
  mentionByWorkspace,
  onSelect,
  onCreate,
  theme,
  onToggleTheme,
}: WorkspaceRailProps) {
  const dark = isDarkTheme(theme)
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
          const mentions = mentionByWorkspace[workspace.id] ?? false
          return (
            <button
              key={workspace.id}
              type="button"
              className={cn('rail-ws', active && 'is-active')}
              onClick={() => onSelect(workspace.id)}
              aria-label={`${workspace.name}${unread > 0 ? `, ${unread} sin leer` : ''}${mentions ? ', con menciones sin leer' : ''}`}
              aria-current={active ? 'page' : undefined}
              title={workspace.name}
            >
              <WorkspaceMark workspace={workspace} size={38} className="rail-ws-tile" />
              {mentions && <span className="rail-mention-dot" aria-hidden="true" />}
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
          aria-label={dark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
          title={dark ? 'Tema claro' : 'Tema oscuro'}
        >
          {dark ? <Sun size={18} /> : <Moon size={18} />}
        </button>
      </div>
    </nav>
  )
}
