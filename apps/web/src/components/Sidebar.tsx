import type { BootstrapResponse, ChannelSummary, User, WorkspaceRole } from '@nexo/shared'
import {
  Bell,
  BellRing,
  Bookmark,
  Bot,
  CalendarClock,
  ChevronDown,
  Compass,
  Hash,
  Keyboard,
  Link2,
  Lock,
  LogOut,
  MessagesSquare,
  Moon,
  PhoneCall,
  Plus,
  Search,
  Settings,
  Star,
  Sun,
  UserPlus,
  UserRound,
  WifiOff,
  X,
  Zap,
} from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '../lib/format'
import { isDndActive } from '../lib/notifications'
import { Avatar } from './Avatar'

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: 'Propietario',
  admin: 'Administrador',
  member: 'Miembro',
}

type SectionKey = 'favorites' | 'channels' | 'dms' | 'people'

const DEFAULT_SECTIONS: Record<SectionKey, boolean> = {
  favorites: true,
  channels: true,
  dms: true,
  people: false,
}

function readSections(): Record<SectionKey, boolean> {
  try {
    const raw = JSON.parse(localStorage.getItem('nexo.sidebar.sections') ?? '{}')
    if (raw && typeof raw === 'object') {
      return {
        favorites: raw.favorites !== false,
        channels: raw.channels !== false,
        dms: raw.dms !== false,
        people: raw.people === true,
      }
    }
  } catch {
    // Sin acceso al almacenamiento local.
  }
  return DEFAULT_SECTIONS
}

function SectionHeader({
  label,
  open,
  count,
  onToggle,
  action,
}: {
  label: string
  open: boolean
  count?: number
  onToggle: () => void
  action?: ReactNode
}) {
  return (
    <div className="side-section-head">
      <button type="button" className="side-section-toggle" onClick={onToggle} aria-expanded={open}>
        <ChevronDown size={13} className={cn('chev', open && 'is-open')} aria-hidden="true" />
        <span>{label}</span>
        {count !== undefined && <span className="side-section-meta">{count}</span>}
      </button>
      {action}
    </div>
  )
}

interface SidebarProps {
  boot: BootstrapResponse
  me: User
  onlineIds: Set<string>
  activeChannelId: string | null
  connection: 'online' | 'connecting' | 'offline'
  mobileOpen: boolean
  onCloseMobile: () => void
  onOpenChannel: (channelId: string) => void
  onCreateChannel: () => void
  onExplore: () => void
  onInvite: () => void
  onOpenProfile: () => void
  onLogout: () => void
  onOpenDm: (userId: string) => void
  onOpenPalette: () => void
  onOpenActivity: () => void
  onOpenSaved: () => void
  onOpenScheduled: () => void
  onOpenAgents: () => void
  onOpenAutomations: () => void
  onOpenInbox: () => void
  onOpenNotificationSettings: () => void
  notificationUnread: number
  onCreateAgent: () => void
  canManageAgents: boolean
  onOpenShortcuts: () => void
  activityCounts: { mentions: number; threads: number; unread: number }
  density: 'comfortable' | 'compact'
  onToggleDensity: () => void
  theme: 'light' | 'dark'
  onToggleTheme: () => void
  favoriteIds: Set<string>
  onToggleFavorite: (channelId: string) => void
  notificationsEnabled: boolean
  onToggleNotifications: () => void
  inCallIds: Set<string>
}

export function Sidebar({
  boot,
  me,
  onlineIds,
  activeChannelId,
  connection,
  mobileOpen,
  onCloseMobile,
  onOpenChannel,
  onCreateChannel,
  onExplore,
  onInvite,
  onOpenProfile,
  onLogout,
  onOpenDm,
  onOpenPalette,
  onOpenActivity,
  onOpenSaved,
  onOpenScheduled,
  onOpenAgents,
  onOpenAutomations,
  onOpenInbox,
  onOpenNotificationSettings,
  notificationUnread,
  onCreateAgent,
  canManageAgents,
  onOpenShortcuts,
  activityCounts,
  density,
  onToggleDensity,
  theme,
  onToggleTheme,
  favoriteIds,
  onToggleFavorite,
  notificationsEnabled,
  onToggleNotifications,
  inCallIds,
}: SidebarProps) {
  const [sections, setSections] = useState<Record<SectionKey, boolean>>(readSections)
  const [menuOpen, setMenuOpen] = useState(false)
  const [dmPickerOpen, setDmPickerOpen] = useState(false)
  const [dmQuery, setDmQuery] = useState('')
  const dmPickerRef = useRef<HTMLDivElement>(null)
  const dmSearchRef = useRef<HTMLInputElement>(null)

  const myRole = boot.members.find((member) => member.id === me.id)?.role ?? 'member'
  const sortedChannels = useMemo(
    () =>
      [...boot.channels].sort((left, right) =>
        left.name.localeCompare(right.name, 'es', { sensitivity: 'base' }),
      ),
    [boot.channels],
  )
  const sortedDms = useMemo(
    () =>
      [...boot.dms].sort((left, right) =>
        (right.lastMessageAt ?? right.createdAt).localeCompare(
          left.lastMessageAt ?? left.createdAt,
        ),
      ),
    [boot.dms],
  )
  const sortedMembers = useMemo(
    () =>
      [...boot.members].sort((left, right) => {
        const leftOnline = onlineIds.has(left.id) ? 0 : 1
        const rightOnline = onlineIds.has(right.id) ? 0 : 1
        return leftOnline - rightOnline || left.name.localeCompare(right.name, 'es')
      }),
    [boot.members, onlineIds],
  )
  const favoriteChannels = useMemo(
    () => sortedChannels.filter((channel) => favoriteIds.has(channel.id)),
    [sortedChannels, favoriteIds],
  )
  const favoriteDms = useMemo(
    () => sortedDms.filter((dm) => favoriteIds.has(dm.id)),
    [sortedDms, favoriteIds],
  )
  const favoriteCount = favoriteChannels.length + favoriteDms.length
  const dmCandidates = useMemo(() => {
    const needle = dmQuery.trim().toLocaleLowerCase('es')
    return sortedMembers.filter(
      (member) =>
        member.id !== me.id && (!needle || member.name.toLocaleLowerCase('es').includes(needle)),
    )
  }, [sortedMembers, me.id, dmQuery])

  const activityTotal = activityCounts.mentions + activityCounts.threads + activityCounts.unread
  const statusLine = [me.statusEmoji, me.statusText].filter(Boolean).join(' ')

  useEffect(() => {
    if (!dmPickerOpen) return
    dmSearchRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDmPickerOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [dmPickerOpen])

  const toggleSection = (key: SectionKey) => {
    setSections((current) => {
      const next = { ...current, [key]: !current[key] }
      try {
        localStorage.setItem('nexo.sidebar.sections', JSON.stringify(next))
      } catch {
        // Sin acceso al almacenamiento local.
      }
      return next
    })
  }

  const openChannel = (channelId: string) => {
    onOpenChannel(channelId)
    onCloseMobile()
  }

  const renderChannelRow = (channel: ChannelSummary, favorite: boolean) => {
    const active = channel.id === activeChannelId
    const unread = channel.unreadCount > 0
    return (
      <div
        key={channel.id}
        className={cn('side-row-wrap', active && 'is-active', unread && 'has-unread')}
      >
        <button
          type="button"
          className={cn('side-row', active && 'is-active', unread && 'has-unread')}
          onClick={() => openChannel(channel.id)}
          aria-current={active ? 'page' : undefined}
        >
          {channel.channelType === 'forum' ? (
            <MessagesSquare size={15} aria-hidden="true" />
          ) : channel.kind === 'private' ? (
            <Lock size={14} aria-hidden="true" />
          ) : (
            <Hash size={15} aria-hidden="true" />
          )}
          <span className="side-row-label">{channel.name}</span>
          {channel.unreadCount > 0 && (
            <span className="side-badge">
              {channel.unreadCount > 99 ? '99+' : channel.unreadCount}
            </span>
          )}
        </button>
        <button
          type="button"
          className={cn('side-star', favorite && 'is-favorite')}
          onClick={(event) => {
            event.stopPropagation()
            onToggleFavorite(channel.id)
          }}
          aria-pressed={favorite}
          aria-label={
            favorite
              ? `Quitar #${channel.name} de favoritos`
              : `Añadir #${channel.name} a favoritos`
          }
          title={favorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
        >
          <Star size={13} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" />
        </button>
      </div>
    )
  }

  const renderDmRow = (dm: ChannelSummary, showStar: boolean) => {
    const active = dm.id === activeChannelId
    const unread = dm.unreadCount > 0
    const online = dm.dmUserId ? onlineIds.has(dm.dmUserId) : false
    const favorite = favoriteIds.has(dm.id)
    return (
      <div
        key={dm.id}
        className={cn('side-dm-wrap', active && 'is-active', unread && 'has-unread')}
      >
        <button
          type="button"
          className={cn('side-dm', active && 'is-active', unread && 'has-unread')}
          onClick={() => openChannel(dm.id)}
          aria-current={active ? 'page' : undefined}
        >
          <Avatar
            name={dm.dmUser?.name ?? dm.name}
            color={dm.dmUser?.avatarColor}
            size={26}
            presence={dm.dmUserId ? (online ? 'online' : 'offline') : null}
            agent={dm.dmUser?.isAgent}
          />
          <span className="side-dm-body">
            <span className="side-dm-name">
              {dm.name}
              {dm.dmUserId && inCallIds.has(dm.dmUserId) && (
                <span className="side-call-chip" title="En llamada">
                  <PhoneCall size={11} aria-hidden="true" />
                  <span className="visually-hidden">En llamada</span>
                </span>
              )}
            </span>
            {dm.lastMessagePreview && (
              <span className="side-dm-preview">
                {dm.lastMessageAuthorId === me.id ? 'Tú: ' : ''}
                {dm.lastMessagePreview}
              </span>
            )}
          </span>
          {dm.unreadCount > 0 && (
            <span className="side-badge">{dm.unreadCount > 99 ? '99+' : dm.unreadCount}</span>
          )}
        </button>
        {showStar && (
          <button
            type="button"
            className={cn('side-star side-dm-star', favorite && 'is-favorite')}
            onClick={() => onToggleFavorite(dm.id)}
            aria-pressed={favorite}
            aria-label={`Quitar ${dm.name} de favoritos`}
            title="Quitar de favoritos"
          >
            <Star size={13} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" />
          </button>
        )}
      </div>
    )
  }

  return (
    <>
      <div
        className={cn('sidebar-scrim', mobileOpen && 'is-visible')}
        onClick={onCloseMobile}
        aria-hidden="true"
      />
      <aside className={cn('sidebar', mobileOpen && 'is-open')} aria-label="Navegación del espacio">
        <header className="sidebar-head">
          <div className="sidebar-workspace">
            <h1 title={boot.workspace.name}>{boot.workspace.name}</h1>
            <span className="sidebar-role">
              {ROLE_LABELS[myRole]}
              <i aria-hidden="true">·</i>
              {boot.members.length} {boot.members.length === 1 ? 'persona' : 'personas'}
            </span>
          </div>
          <button
            type="button"
            className="icon-btn sidebar-close"
            onClick={onCloseMobile}
            aria-label="Cerrar menú"
          >
            <X size={18} />
          </button>
        </header>

        <button type="button" className="sidebar-search" onClick={onOpenPalette}>
          <Search size={15} aria-hidden="true" />
          <span>Buscar o saltar a…</span>
          <kbd>Ctrl K</kbd>
        </button>

        <nav className="sidebar-quick" aria-label="Accesos rápidos">
          <button
            type="button"
            className={cn('sidebar-quick-btn', activityCounts.mentions > 0 && 'has-mentions')}
            onClick={() => {
              onOpenActivity()
              onCloseMobile()
            }}
          >
            <Bell size={15} aria-hidden="true" />
            <span>Actividad</span>
            {activityTotal > 0 && (
              <span className="side-badge">{activityTotal > 99 ? '99+' : activityTotal}</span>
            )}
          </button>
          <button
            type="button"
            className={cn('sidebar-quick-btn', notificationUnread > 0 && 'has-mentions')}
            onClick={() => {
              onOpenInbox()
              onCloseMobile()
            }}
          >
            <BellRing size={15} aria-hidden="true" />
            <span>Notificaciones</span>
            {notificationUnread > 0 && (
              <span className="side-badge">
                {notificationUnread > 99 ? '99+' : notificationUnread}
              </span>
            )}
          </button>
          <button
            type="button"
            className="sidebar-quick-btn"
            onClick={() => {
              onOpenSaved()
              onCloseMobile()
            }}
          >
            <Bookmark size={15} aria-hidden="true" />
            <span>Guardados</span>
          </button>
          <button
            type="button"
            className="sidebar-quick-btn"
            onClick={() => {
              onOpenScheduled()
              onCloseMobile()
            }}
          >
            <CalendarClock size={15} aria-hidden="true" />
            <span>Programados</span>
          </button>
          <button
            type="button"
            className="sidebar-quick-btn"
            onClick={() => {
              onOpenAgents()
              onCloseMobile()
            }}
          >
            <Bot size={15} aria-hidden="true" />
            <span>Agentes</span>
          </button>
          <button
            type="button"
            className="sidebar-quick-btn"
            onClick={() => {
              onOpenAutomations()
              onCloseMobile()
            }}
          >
            <Zap size={15} aria-hidden="true" />
            <span>Automatizaciones</span>
          </button>
        </nav>

        {connection !== 'online' && (
          <div className="connection-pill" role="status">
            <WifiOff size={13} aria-hidden="true" />
            {connection === 'connecting' ? 'Reconectando…' : 'Sin conexión en directo'}
          </div>
        )}

        <div className="sidebar-scroll">
          {favoriteCount > 0 && (
            <section className="side-section" aria-label="Favoritos">
              <SectionHeader
                label="Favoritos"
                open={sections.favorites}
                count={favoriteCount}
                onToggle={() => toggleSection('favorites')}
              />
              {sections.favorites && (
                <div className="side-list">
                  {favoriteChannels.map((channel) => renderChannelRow(channel, true))}
                  {favoriteDms.map((dm) => renderDmRow(dm, true))}
                </div>
              )}
            </section>
          )}

          <section className="side-section" aria-label="Canales">
            <SectionHeader
              label="Canales"
              open={sections.channels}
              count={sortedChannels.length}
              onToggle={() => toggleSection('channels')}
              action={
                <button
                  type="button"
                  className="side-add"
                  onClick={onCreateChannel}
                  aria-label="Crear canal"
                  title="Crear canal"
                >
                  <Plus size={15} />
                </button>
              }
            />
            {sections.channels && (
              <div className="side-list">
                {sortedChannels.map((channel) =>
                  renderChannelRow(channel, favoriteIds.has(channel.id)),
                )}
                <button type="button" className="side-row side-row-muted" onClick={onExplore}>
                  <Compass size={15} aria-hidden="true" />
                  <span className="side-row-label">Explorar canales</span>
                  {boot.discover.length > 0 && (
                    <span className="side-count">{boot.discover.length}</span>
                  )}
                </button>
              </div>
            )}
          </section>

          <section className="side-section side-section-dms" aria-label="Mensajes directos">
            <SectionHeader
              label="Mensajes directos"
              open={sections.dms}
              count={sortedDms.length}
              onToggle={() => toggleSection('dms')}
              action={
                <button
                  type="button"
                  className={cn('side-add', dmPickerOpen && 'is-active')}
                  onClick={() => {
                    setDmPickerOpen((current) => !current)
                    setDmQuery('')
                  }}
                  aria-label="Escribir a una persona"
                  aria-expanded={dmPickerOpen}
                  title="Escribir a una persona"
                >
                  <Plus size={15} />
                </button>
              }
            />
            {dmPickerOpen && (
              <>
                <button
                  type="button"
                  className="popover-backdrop"
                  aria-label="Cerrar selector de persona"
                  onClick={() => setDmPickerOpen(false)}
                />
                <div
                  className="dm-picker"
                  ref={dmPickerRef}
                  role="dialog"
                  aria-label="Nuevo mensaje directo"
                >
                  <div className="dm-picker-head">
                    <strong>Escribir a…</strong>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setDmPickerOpen(false)}
                      aria-label="Cerrar"
                    >
                      <X size={15} />
                    </button>
                  </div>
                  <div className="dm-picker-search">
                    <Search size={14} aria-hidden="true" />
                    <input
                      type="text"
                      value={dmQuery}
                      onChange={(event) => setDmQuery(event.target.value)}
                      placeholder="Buscar a una persona"
                      aria-label="Buscar a una persona"
                      ref={dmSearchRef}
                    />
                  </div>
                  <div className="dm-picker-list">
                    {dmCandidates.length === 0 && (
                      <p className="dm-picker-empty">No hay nadie con ese nombre.</p>
                    )}
                    {dmCandidates.map((member) => (
                      <button
                        key={member.id}
                        type="button"
                        className="dm-picker-row"
                        onClick={() => {
                          setDmPickerOpen(false)
                          onOpenDm(member.id)
                          onCloseMobile()
                        }}
                      >
                        <Avatar
                          name={member.name}
                          color={member.avatarColor}
                          size={26}
                          presence={onlineIds.has(member.id) ? 'online' : 'offline'}
                          agent={member.isAgent}
                        />
                        <span>
                          <strong>{member.name}</strong>
                          <em>
                            {member.isAgent
                              ? member.agent?.description || 'Agente · mensaje directo'
                              : [member.statusEmoji, member.statusText].filter(Boolean).join(' ') ||
                                member.title ||
                                'Enviar mensaje directo'}
                          </em>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
            {sections.dms && (
              <div className="side-list">
                {sortedDms.length === 0 && (
                  <p className="side-empty">Abre una conversación con el botón +.</p>
                )}
                {sortedDms.map((dm) => renderDmRow(dm, false))}
              </div>
            )}
          </section>

          <section className="side-section" aria-label="Personas del espacio">
            <SectionHeader
              label="Personas"
              open={sections.people}
              count={boot.members.length}
              onToggle={() => toggleSection('people')}
              action={
                canManageAgents ? (
                  <button
                    type="button"
                    className="side-add"
                    onClick={onCreateAgent}
                    aria-label="Crear un agente"
                    title="Crear un agente"
                  >
                    <Bot size={14} />
                  </button>
                ) : undefined
              }
            />
            {sections.people && (
              <div className="side-list people-list">
                {sortedMembers.map((member) => {
                  const online = onlineIds.has(member.id)
                  const isSelf = member.id === me.id
                  const secondary = member.isAgent
                    ? member.agent?.description || 'Agente de Nexo'
                    : [member.statusEmoji, member.statusText].filter(Boolean).join(' ') ||
                      member.title
                  const rowContent = (
                    <>
                      <Avatar
                        name={member.name}
                        color={member.avatarColor}
                        size={24}
                        presence={online ? 'online' : 'offline'}
                        agent={member.isAgent}
                      />
                      <span className="people-body">
                        <span className="people-name">
                          {member.name}
                          {isSelf && <em>tú</em>}
                          {member.isAgent && <em className="people-bot">Agente</em>}
                          {isDndActive(member.dndUntil) && (
                            <span className="dnd-chip" title="No molestar">
                              <Moon size={9} aria-hidden="true" />
                              No molestar
                            </span>
                          )}
                          {inCallIds.has(member.id) && (
                            <em className="people-call">
                              <PhoneCall size={10} aria-hidden="true" />
                              En llamada
                            </em>
                          )}
                        </span>
                        {secondary && <span className="people-sub">{secondary}</span>}
                      </span>
                    </>
                  )
                  return isSelf ? (
                    <div key={member.id} className="people-row">
                      {rowContent}
                    </div>
                  ) : (
                    <button
                      key={member.id}
                      type="button"
                      className="people-row people-btn"
                      onClick={() => {
                        onOpenDm(member.id)
                        onCloseMobile()
                      }}
                      title={`Enviar un mensaje a ${member.name}`}
                    >
                      {rowContent}
                    </button>
                  )
                })}
              </div>
            )}
          </section>

          <button type="button" className="side-invite" onClick={onInvite}>
            <UserPlus size={16} aria-hidden="true" />
            <span>Invitar a alguien</span>
          </button>
        </div>

        <footer className="sidebar-foot">
          <button
            type="button"
            className="me-card"
            onClick={() => setMenuOpen((current) => !current)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <Avatar
              name={me.name}
              color={me.avatarColor}
              size={34}
              presence={onlineIds.has(me.id) ? 'online' : 'offline'}
            />
            <span className="me-body">
              <span className="me-name">
                {me.name}
                {inCallIds.has(me.id) && <span className="me-call-flag">En llamada</span>}
                {isDndActive(me.dndUntil) && (
                  <span className="dnd-chip" title="No molestar">
                    <Moon size={9} aria-hidden="true" />
                    No molestar
                  </span>
                )}
              </span>
              <span className="me-status">{statusLine || me.title || 'En línea'}</span>
            </span>
            <Settings size={15} aria-hidden="true" />
          </button>

          {menuOpen && (
            <>
              <button
                type="button"
                className="popover-backdrop"
                aria-label="Cerrar menú personal"
                onClick={() => setMenuOpen(false)}
              />
              <div className="user-menu" role="menu" aria-label="Tu cuenta">
                <div className="user-menu-head">
                  <strong>{me.name}</strong>
                  <span>{me.email}</span>
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false)
                    onOpenProfile()
                  }}
                >
                  <UserRound size={16} aria-hidden="true" />
                  Editar perfil y estado
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false)
                    onInvite()
                  }}
                >
                  <Link2 size={16} aria-hidden="true" />
                  Invitar personas
                </button>
                <div className="user-menu-sep" />
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={notificationsEnabled}
                  onClick={onToggleNotifications}
                >
                  <span className="menu-check">{notificationsEnabled ? '✓' : ''}</span>
                  Notificaciones del escritorio
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false)
                    onOpenNotificationSettings()
                  }}
                >
                  <BellRing size={16} aria-hidden="true" />
                  Preferencias de notificaciones
                </button>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={density === 'compact'}
                  onClick={onToggleDensity}
                >
                  <span className="menu-check">{density === 'compact' ? '✓' : ''}</span>
                  Modo compacto
                </button>
                <button type="button" role="menuitem" onClick={onToggleTheme}>
                  {theme === 'dark' ? (
                    <Sun size={16} aria-hidden="true" />
                  ) : (
                    <Moon size={16} aria-hidden="true" />
                  )}
                  {theme === 'dark' ? 'Tema claro' : 'Tema oscuro'}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false)
                    onOpenShortcuts()
                  }}
                >
                  <Keyboard size={16} aria-hidden="true" />
                  Atajos de teclado
                </button>
                <div className="user-menu-sep" />
                <button
                  type="button"
                  role="menuitem"
                  className="is-danger"
                  onClick={() => {
                    setMenuOpen(false)
                    onLogout()
                  }}
                >
                  <LogOut size={16} aria-hidden="true" />
                  Cerrar sesión
                </button>
              </div>
            </>
          )}
        </footer>
      </aside>
    </>
  )
}
