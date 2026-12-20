import type {
  BootstrapResponse,
  ChannelSummary,
  DensityPreference,
  NotificationMode,
  ResolvedTheme,
  User,
  WorkspaceRole,
} from '@nexo/shared'
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Bell,
  BellRing,
  Bookmark,
  Bot,
  CalendarClock,
  Check,
  ChevronDown,
  Compass,
  Hash,
  Keyboard,
  LayoutTemplate,
  Link2,
  Lock,
  LogOut,
  MessagesSquare,
  Moon,
  MoreHorizontal,
  Palette,
  PhoneCall,
  Plus,
  Search,
  Settings,
  Shield,
  Star,
  Sun,
  UserPlus,
  UserRound,
  Users,
  WifiOff,
  X,
  Zap,
} from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { DesktopInfo } from '../lib/desktop'
import { filterDmCandidates, groupColorFor, toggleGroupMember } from '../lib/dm'
import { conversationDraft, draftChannelIds } from '../lib/drafts'
import { moveFavorite, orderFavoriteChannels } from '../lib/favorites'
import { cn } from '../lib/format'
import { isDndActive, NOTIFICATION_LEVEL_LABEL } from '../lib/notifications'
import { Avatar } from './Avatar'
import { StatusChip } from './StatusChip'
import { WorkspaceMark } from './WorkspaceMark'

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: 'Propietario',
  admin: 'Administrador',
  member: 'Miembro',
}

type SectionKey = 'favorites' | 'channels' | 'archived' | 'dms' | 'people'

const DEFAULT_SECTIONS: Record<SectionKey, boolean> = {
  favorites: true,
  channels: true,
  archived: true,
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
        archived: raw.archived !== false,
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
  desktop?: DesktopInfo | null
  mobileOpen: boolean
  onCloseMobile: () => void
  onOpenChannel: (channelId: string) => void
  onCreateChannel: () => void
  onExplore: () => void
  onInvite: () => void
  onOpenProfile: () => void
  onOpenAppearance: () => void
  onLogout: () => void
  onOpenDm: (userId: string) => void
  onCreateGroupDm: (userIds: string[]) => void
  onOpenPalette: () => void
  onOpenActivity: () => void
  onOpenSaved: () => void
  onOpenScheduled: () => void
  onOpenAgents: () => void
  onOpenAutomations: () => void
  onOpenInbox: () => void
  onOpenNotificationSettings: () => void
  notificationUnread: number
  notificationMode: NotificationMode
  workspaceUnread: number
  workspaceHasUnreadMentions: boolean
  onSetNotificationMode: (mode: NotificationMode) => void
  onCreateAgent: () => void
  canManageAgents: boolean
  canManageWorkspace: boolean
  canCreateChannel: boolean
  onOpenTemplates: () => void
  onOpenAdmin: () => void
  onOpenShortcuts: () => void
  activityCounts: { mentions: number; threads: number; unread: number }
  density: DensityPreference
  onToggleDensity: () => void
  theme: ResolvedTheme
  onToggleTheme: () => void
  favoriteIds: Set<string>
  favoriteOrder: string[]
  onToggleFavorite: (channelId: string) => void
  onReorderFavorites: (channelIds: string[]) => void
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
  desktop = null,
  mobileOpen,
  onCloseMobile,
  onOpenChannel,
  onCreateChannel,
  onExplore,
  onInvite,
  onOpenProfile,
  onOpenAppearance,
  onLogout,
  onOpenDm,
  onCreateGroupDm,
  onOpenPalette,
  onOpenActivity,
  onOpenSaved,
  onOpenScheduled,
  onOpenAgents,
  onOpenAutomations,
  onOpenInbox,
  onOpenNotificationSettings,
  notificationUnread,
  notificationMode,
  workspaceUnread,
  workspaceHasUnreadMentions,
  onSetNotificationMode,
  onCreateAgent,
  canManageAgents,
  canManageWorkspace,
  canCreateChannel,
  onOpenTemplates,
  onOpenAdmin,
  onOpenShortcuts,
  activityCounts,
  density,
  onToggleDensity,
  theme,
  onToggleTheme,
  favoriteIds,
  favoriteOrder,
  onToggleFavorite,
  onReorderFavorites,
  notificationsEnabled,
  onToggleNotifications,
  inCallIds,
}: SidebarProps) {
  const [sections, setSections] = useState<Record<SectionKey, boolean>>(readSections)
  const [menuOpen, setMenuOpen] = useState(false)
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false)
  const [dmPickerOpen, setDmPickerOpen] = useState(false)
  const [dmMode, setDmMode] = useState<'direct' | 'group'>('direct')
  const [dmQuery, setDmQuery] = useState('')
  const [groupSelected, setGroupSelected] = useState<string[]>([])
  const dmPickerRef = useRef<HTMLDivElement>(null)
  const dmSearchRef = useRef<HTMLInputElement>(null)
  const draftIds = useMemo(() => draftChannelIds(boot.drafts), [boot.drafts])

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
  const activeChannels = useMemo(
    () => sortedChannels.filter((channel) => !channel.archived),
    [sortedChannels],
  )
  const archivedChannels = useMemo(
    () => sortedChannels.filter((channel) => channel.archived),
    [sortedChannels],
  )
  const favoriteChannels = useMemo(
    () =>
      orderFavoriteChannels(
        favoriteOrder,
        activeChannels.filter((channel) => favoriteIds.has(channel.id)),
      ),
    [activeChannels, favoriteIds, favoriteOrder],
  )
  const favoriteCount = favoriteChannels.length
  const dmCandidates = useMemo(
    () =>
      filterDmCandidates(
        sortedMembers.filter((member) => member.id !== me.id),
        dmQuery,
      ),
    [sortedMembers, me.id, dmQuery],
  )

  const closeDmPicker = () => {
    setDmPickerOpen(false)
    setDmQuery('')
    setDmMode('direct')
    setGroupSelected([])
  }

  const activityTotal = activityCounts.mentions + activityCounts.threads + activityCounts.unread

  useEffect(() => {
    if (!dmPickerOpen) return
    dmSearchRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDmPickerOpen(false)
        setDmQuery('')
        setDmMode('direct')
        setGroupSelected([])
      }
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

  const renderChannelRow = (channel: ChannelSummary, favorite: boolean, favoriteIndex?: number) => {
    const active = channel.id === activeChannelId
    const unread = channel.unreadCount > 0
    const archived = Boolean(channel.archived)
    const visibleOrder = favoriteChannels.map((item) => item.id)
    const canReorder = favoriteIndex !== undefined && favoriteChannels.length > 1
    return (
      <div
        key={channel.id}
        className={cn(
          'side-row-wrap',
          active && 'is-active',
          unread && 'has-unread',
          archived && 'is-archived',
        )}
      >
        <button
          type="button"
          className={cn('side-row', active && 'is-active', unread && 'has-unread')}
          onClick={() => openChannel(channel.id)}
          aria-current={active ? 'page' : undefined}
        >
          {archived ? (
            <Archive size={14} aria-hidden="true" />
          ) : channel.channelType === 'forum' ? (
            <MessagesSquare size={15} aria-hidden="true" />
          ) : channel.kind === 'private' ? (
            <Lock size={14} aria-hidden="true" />
          ) : (
            <Hash size={15} aria-hidden="true" />
          )}
          {!archived && channel.color && (
            <span
              className="side-channel-dot"
              style={{ background: channel.color }}
              aria-hidden="true"
            />
          )}
          <span className="side-row-label">{channel.name}</span>
          {draftIds.has(channel.id) && (
            <span className="side-draft-tag" title="Tiene un borrador sin enviar">
              Borrador
            </span>
          )}
          {channel.hasUnreadMentions && (
            <span
              className="mention-dot side-mention-dot"
              role="img"
              aria-label="Menciones sin leer"
              title="Menciones sin leer"
            />
          )}
          {channel.unreadCount > 0 && (
            <span className="side-badge">
              {channel.unreadCount > 99 ? '99+' : channel.unreadCount}
            </span>
          )}
        </button>
        {!archived && canReorder && favoriteIndex !== undefined && (
          <span className="side-order-group">
            <button
              type="button"
              className="side-order"
              onClick={(event) => {
                event.stopPropagation()
                onReorderFavorites(moveFavorite(visibleOrder, channel.id, -1))
              }}
              disabled={favoriteIndex === 0}
              aria-label={`Subir #${channel.name} en favoritos`}
              title="Subir"
            >
              <ArrowUp size={12} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="side-order"
              onClick={(event) => {
                event.stopPropagation()
                onReorderFavorites(moveFavorite(visibleOrder, channel.id, 1))
              }}
              disabled={favoriteIndex === favoriteChannels.length - 1}
              aria-label={`Bajar #${channel.name} en favoritos`}
              title="Bajar"
            >
              <ArrowDown size={12} aria-hidden="true" />
            </button>
          </span>
        )}
        {!archived && (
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
        )}
      </div>
    )
  }

  const renderDmRow = (dm: ChannelSummary) => {
    const active = dm.id === activeChannelId
    const unread = dm.unreadCount > 0
    const isGroup = Boolean(dm.dmGroup)
    const online = !isGroup && dm.dmUserId ? onlineIds.has(dm.dmUserId) : false
    const draft = conversationDraft(boot.drafts, dm.id)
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
            color={isGroup ? (dm.dmColor ?? groupColorFor(dm.name)) : dm.dmUser?.avatarColor}
            src={isGroup ? null : dm.dmUser?.avatarUrl}
            size={26}
            presence={isGroup ? null : dm.dmUserId ? (online ? 'online' : 'offline') : null}
            agent={isGroup ? false : dm.dmUser?.isAgent}
          />
          <span className="side-dm-body">
            <span className="side-dm-name">
              {dm.name}
              {isGroup && (
                <span className="side-group-count" title={`${dm.memberCount} personas en el grupo`}>
                  <Users size={11} aria-hidden="true" />
                  {dm.memberCount}
                </span>
              )}
              {dm.dmUser && !dm.dmUser.isAgent && (
                <StatusChip user={dm.dmUser} variant="inline" className="side-dm-status" />
              )}
              {!isGroup && dm.dmUserId && inCallIds.has(dm.dmUserId) && (
                <span className="side-call-chip" title="En llamada">
                  <PhoneCall size={11} aria-hidden="true" />
                  <span className="visually-hidden">En llamada</span>
                </span>
              )}
            </span>
            {draft ? (
              <span className="side-dm-preview is-draft">
                <span className="side-draft-tag">Borrador</span>
                {draft.threadId ? 'Hilo: ' : ''}
                {draft.preview}
              </span>
            ) : (
              dm.lastMessagePreview && (
                <span className="side-dm-preview">
                  {dm.lastMessageAuthorId === me.id ? 'Tú: ' : ''}
                  {dm.lastMessagePreview}
                </span>
              )
            )}
          </span>
          {dm.hasUnreadMentions && (
            <span
              className="mention-dot side-mention-dot"
              role="img"
              aria-label="Menciones sin leer"
              title="Menciones sin leer"
            />
          )}
          {dm.unreadCount > 0 && (
            <span className="side-badge">{dm.unreadCount > 99 ? '99+' : dm.unreadCount}</span>
          )}
        </button>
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
            <WorkspaceMark workspace={boot.workspace} size={34} className="sidebar-ws-mark" />
            <div className="sidebar-ws-text">
              <h1 title={boot.workspace.name}>{boot.workspace.name}</h1>
              <span className="sidebar-role">
                {ROLE_LABELS[myRole]}
                <i aria-hidden="true">·</i>
                {boot.members.length} {boot.members.length === 1 ? 'persona' : 'personas'}
                {workspaceUnread > 0 && (
                  <>
                    <i aria-hidden="true">·</i>
                    <span className="sidebar-ws-unread">
                      {workspaceUnread > 99 ? '99+' : workspaceUnread} sin leer
                    </span>
                    {workspaceHasUnreadMentions && (
                      <span
                        className="mention-dot"
                        role="img"
                        aria-label="Menciones sin leer en el espacio"
                        title="Menciones sin leer"
                      />
                    )}
                  </>
                )}
              </span>
            </div>
          </div>
          <div className="ws-head-actions">
            <button
              type="button"
              className="icon-btn ws-menu-btn"
              onClick={() => setWorkspaceMenuOpen((current) => !current)}
              aria-label="Notificaciones del espacio"
              aria-haspopup="menu"
              aria-expanded={workspaceMenuOpen}
              title="Notificaciones del espacio"
            >
              <MoreHorizontal size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn sidebar-close"
              onClick={onCloseMobile}
              aria-label="Cerrar menú"
            >
              <X size={18} />
            </button>
          </div>
          {workspaceMenuOpen && (
            <>
              <button
                type="button"
                className="popover-backdrop"
                aria-label="Cerrar menú del espacio"
                onClick={() => setWorkspaceMenuOpen(false)}
              />
              <div
                className="user-menu workspace-menu"
                role="menu"
                aria-label={`Notificaciones de ${boot.workspace.name}`}
              >
                <div className="user-menu-head">
                  <strong>Notificaciones del espacio</strong>
                  <span>Elige qué te avisa en {boot.workspace.name}</span>
                </div>
                {(['all', 'mentions', 'none'] as const).map((mode) => {
                  const selected = notificationMode === mode
                  return (
                    <button
                      key={mode}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      className={selected ? 'is-checked' : undefined}
                      onClick={() => {
                        setWorkspaceMenuOpen(false)
                        onSetNotificationMode(mode)
                      }}
                    >
                      <span className="menu-check" aria-hidden="true">
                        {selected ? '✓' : ''}
                      </span>
                      {NOTIFICATION_LEVEL_LABEL[mode]}
                    </button>
                  )
                })}
                <div className="user-menu-sep" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setWorkspaceMenuOpen(false)
                    onOpenNotificationSettings()
                  }}
                >
                  <BellRing size={16} aria-hidden="true" />
                  Más ajustes de notificaciones
                </button>
              </div>
            </>
          )}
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
          <button
            type="button"
            className="sidebar-quick-btn"
            onClick={() => {
              onOpenTemplates()
              onCloseMobile()
            }}
          >
            <LayoutTemplate size={15} aria-hidden="true" />
            <span>Plantillas</span>
          </button>
          {canManageWorkspace && (
            <button
              type="button"
              className="sidebar-quick-btn sidebar-admin-btn"
              onClick={() => {
                onOpenAdmin()
                onCloseMobile()
              }}
            >
              <Shield size={15} aria-hidden="true" />
              <span>Administrar espacio</span>
            </button>
          )}
        </nav>

        {connection !== 'online' && !desktop && (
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
                  {favoriteChannels.map((channel, index) => renderChannelRow(channel, true, index))}
                </div>
              )}
            </section>
          )}

          <section className="side-section" aria-label="Canales">
            <SectionHeader
              label="Canales"
              open={sections.channels}
              count={activeChannels.length}
              onToggle={() => toggleSection('channels')}
              action={
                canCreateChannel ? (
                  <button
                    type="button"
                    className="side-add"
                    onClick={onCreateChannel}
                    aria-label="Crear canal"
                    title="Crear canal"
                  >
                    <Plus size={15} />
                  </button>
                ) : undefined
              }
            />
            {sections.channels && (
              <div className="side-list">
                {activeChannels.map((channel) =>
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

          {archivedChannels.length > 0 && (
            <section className="side-section" aria-label="Canales archivados">
              <SectionHeader
                label="Archivados"
                open={sections.archived}
                count={archivedChannels.length}
                onToggle={() => toggleSection('archived')}
              />
              {sections.archived && (
                <div className="side-list">
                  {archivedChannels.map((channel) =>
                    renderChannelRow(channel, favoriteIds.has(channel.id)),
                  )}
                </div>
              )}
            </section>
          )}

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
                    if (dmPickerOpen) closeDmPicker()
                    else setDmPickerOpen(true)
                  }}
                  aria-label="Nuevo mensaje"
                  aria-expanded={dmPickerOpen}
                  title="Nuevo mensaje"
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
                  aria-label="Cerrar selector de nuevo mensaje"
                  onClick={closeDmPicker}
                />
                <div
                  className="dm-picker"
                  ref={dmPickerRef}
                  role="dialog"
                  aria-label="Nuevo mensaje"
                >
                  <div className="dm-picker-head">
                    <strong>Nuevo mensaje</strong>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={closeDmPicker}
                      aria-label="Cerrar"
                    >
                      <X size={15} />
                    </button>
                  </div>
                  <div className="dm-picker-tabs" role="tablist" aria-label="Tipo de conversación">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={dmMode === 'direct'}
                      className={cn('dm-picker-tab', dmMode === 'direct' && 'is-active')}
                      onClick={() => setDmMode('direct')}
                    >
                      Directo
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={dmMode === 'group'}
                      className={cn('dm-picker-tab', dmMode === 'group' && 'is-active')}
                      onClick={() => setDmMode('group')}
                    >
                      Grupo
                    </button>
                  </div>
                  <div className="dm-picker-search">
                    <Search size={14} aria-hidden="true" />
                    <input
                      type="text"
                      value={dmQuery}
                      onChange={(event) => setDmQuery(event.target.value)}
                      placeholder={dmMode === 'group' ? 'Buscar personas' : 'Buscar a una persona'}
                      aria-label="Buscar personas"
                      ref={dmSearchRef}
                    />
                  </div>
                  {dmMode === 'group' && groupSelected.length > 0 && (
                    <div className="dm-picker-selected">
                      {groupSelected.map((id) => {
                        const member = sortedMembers.find((item) => item.id === id)
                        if (!member) return null
                        return (
                          <button
                            key={id}
                            type="button"
                            className="dm-picker-chip"
                            onClick={() => setGroupSelected(toggleGroupMember(groupSelected, id))}
                            aria-label={`Quitar a ${member.name} de la selección`}
                            title={`Quitar a ${member.name}`}
                          >
                            <Avatar
                              name={member.name}
                              color={member.avatarColor}
                              src={member.avatarUrl}
                              size={18}
                              agent={member.isAgent}
                            />
                            {member.name}
                            <X size={11} aria-hidden="true" />
                          </button>
                        )
                      })}
                    </div>
                  )}
                  <div className="dm-picker-list">
                    {dmCandidates.length === 0 && (
                      <p className="dm-picker-empty">No hay nadie con ese nombre.</p>
                    )}
                    {dmCandidates.map((member) => {
                      const selected = groupSelected.includes(member.id)
                      return (
                        <button
                          key={member.id}
                          type="button"
                          className={cn(
                            'dm-picker-row',
                            dmMode === 'group' && selected && 'is-selected',
                          )}
                          aria-pressed={dmMode === 'group' ? selected : undefined}
                          onClick={() => {
                            if (dmMode === 'group') {
                              setGroupSelected(toggleGroupMember(groupSelected, member.id))
                              return
                            }
                            closeDmPicker()
                            onOpenDm(member.id)
                            onCloseMobile()
                          }}
                        >
                          {dmMode === 'group' && (
                            <span
                              className={cn('dm-picker-check', selected && 'is-checked')}
                              aria-hidden="true"
                            >
                              {selected && <Check size={12} />}
                            </span>
                          )}
                          <Avatar
                            name={member.name}
                            color={member.avatarColor}
                            src={member.avatarUrl}
                            size={26}
                            presence={onlineIds.has(member.id) ? 'online' : 'offline'}
                            agent={member.isAgent}
                          />
                          <span>
                            <span className="dm-picker-name">
                              <strong>{member.name}</strong>
                              {!member.isAgent && <StatusChip user={member} variant="inline" />}
                            </span>
                            <em>
                              {member.isAgent
                                ? member.agent?.description || 'Agente · mensaje directo'
                                : member.title || 'Enviar mensaje directo'}
                            </em>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                  {dmMode === 'group' && (
                    <div className="dm-picker-foot">
                      <span className="dm-picker-count">
                        {groupSelected.length < 2
                          ? 'Elige al menos 2 personas'
                          : `${groupSelected.length} ${groupSelected.length === 1 ? 'persona' : 'personas'}`}
                      </span>
                      <button
                        type="button"
                        className="btn-primary btn-sm dm-picker-create"
                        disabled={groupSelected.length < 2}
                        onClick={() => {
                          const ids = [...groupSelected]
                          closeDmPicker()
                          onCloseMobile()
                          onCreateGroupDm(ids)
                        }}
                      >
                        <Users size={13} aria-hidden="true" />
                        Crear grupo
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
            {sections.dms && (
              <div className="side-list">
                {sortedDms.length === 0 && (
                  <p className="side-empty">
                    Abre una conversación o crea un grupo con el botón +.
                  </p>
                )}
                {sortedDms.map((dm) => renderDmRow(dm))}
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
                    : member.title
                  const rowContent = (
                    <>
                      <Avatar
                        name={member.name}
                        color={member.avatarColor}
                        src={member.avatarUrl}
                        size={24}
                        presence={online ? 'online' : 'offline'}
                        agent={member.isAgent}
                      />
                      <span className="people-body">
                        <span className="people-name">
                          {member.name}
                          {!member.isAgent && (
                            <StatusChip user={member} variant="inline" className="people-status" />
                          )}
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
          {desktop && (
            <div
              className={`desktop-status is-${connection}`}
              role="status"
              title={`${desktop.serverUrl} · ${desktop.dataDir}`}
            >
              <span className="desktop-status-dot" aria-hidden="true" />
              <strong>
                {connection === 'online'
                  ? 'Escritorio conectado'
                  : connection === 'connecting'
                    ? 'Escritorio · reconectando…'
                    : 'Escritorio sin conexión'}
              </strong>
              <small>v{desktop.version}</small>
            </div>
          )}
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
              src={me.avatarUrl}
              size={34}
              presence={onlineIds.has(me.id) ? 'online' : 'offline'}
            />
            <span className="me-body">
              <span className="me-name">
                {me.name}
                <StatusChip user={me} variant="inline" className="me-status-chip" />
                {inCallIds.has(me.id) && <span className="me-call-flag">En llamada</span>}
                {isDndActive(me.dndUntil) && (
                  <span className="dnd-chip" title="No molestar">
                    <Moon size={9} aria-hidden="true" />
                    No molestar
                  </span>
                )}
              </span>
              <span className="me-status">{me.title || 'En línea'}</span>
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
                {canManageWorkspace && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false)
                      onOpenAdmin()
                    }}
                  >
                    <Shield size={16} aria-hidden="true" />
                    Administrar espacio
                  </button>
                )}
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
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false)
                    onOpenAppearance()
                  }}
                >
                  <Palette size={16} aria-hidden="true" />
                  Ajustes
                </button>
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
