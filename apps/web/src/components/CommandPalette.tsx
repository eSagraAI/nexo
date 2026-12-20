import type { BootstrapResponse, DensityPreference, ResolvedTheme, User } from '@nexo/shared'
import {
  Bell,
  BellRing,
  Bookmark,
  Bot,
  Compass,
  Hash,
  Keyboard,
  List,
  Lock,
  LogOut,
  MessagesSquare,
  Moon,
  Palette,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Sun,
  UserPlus,
  UserRound,
  Users,
  Zap,
} from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { isDarkTheme } from '../lib/appearance'
import { trapTabKey } from '../lib/focus'
import { cn, normalizeText } from '../lib/format'
import { Avatar } from './Avatar'

export interface PaletteActions {
  onOpenChannel: (channelId: string) => void
  onOpenDm: (userId: string) => void
  onCreateChannel: () => void
  onInvite: () => void
  onOpenAdmin: () => void
  onExplore: () => void
  onProfile: () => void
  onOpenAppearance: () => void
  onCheckUpdates: () => void
  onToggleTheme: () => void
  onToggleDensity: () => void
  onSearchMessages: (query: string) => void
  onOpenSearch: () => void
  onCreateWorkspace: () => void
  onOpenMembers: () => void
  onOpenActivity: () => void
  onOpenInbox: () => void
  onOpenNotificationSettings: () => void
  onOpenSaved: () => void
  onOpenAgents: () => void
  onOpenAutomations: () => void
  onCreateAgent: () => void
  onOpenPinned: () => void
  onOpenShortcuts: () => void
  onToggleNotifications: () => void
  onLogout: () => void
}

interface PaletteItem {
  id: string
  section: string
  label: string
  hint: string
  icon: ReactNode
  keywords: string
  run: () => void
  danger?: boolean
}

interface CommandPaletteProps {
  boot: BootstrapResponse
  me: User
  theme: ResolvedTheme
  density: DensityPreference
  notificationsEnabled: boolean
  canManageAgents: boolean
  canManageWorkspace: boolean
  canCreateChannel: boolean
  actions: PaletteActions
  onClose: () => void
}

export function CommandPalette({
  boot,
  me,
  theme,
  density,
  notificationsEnabled,
  canManageAgents,
  canManageWorkspace,
  canCreateChannel,
  actions,
  onClose,
}: CommandPaletteProps) {
  const dark = isDarkTheme(theme)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    inputRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => trapTabKey(cardRef.current, event)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previousFocus?.focus?.()
    }
  }, [])

  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = []
    for (const channel of boot.channels) {
      items.push({
        id: `channel-${channel.id}`,
        section: 'Canales',
        label: channel.name,
        hint: channel.unreadCount > 0 ? `${channel.unreadCount} sin leer` : 'Canal',
        icon:
          channel.channelType === 'forum' ? (
            <MessagesSquare size={17} />
          ) : channel.kind === 'private' ? (
            <Lock size={16} />
          ) : (
            <Hash size={17} />
          ),
        keywords: `canal channel foro forum ${channel.kind} ${channel.description}`,
        run: () => actions.onOpenChannel(channel.id),
      })
    }
    for (const dm of boot.dms) {
      items.push({
        id: `dm-${dm.id}`,
        section: 'Mensajes directos',
        label: dm.name,
        hint: dm.dmGroup
          ? dm.lastMessagePreview
            ? `Grupo · ${dm.lastMessagePreview}`
            : `Grupo · ${dm.memberCount} personas`
          : dm.lastMessagePreview
            ? `DM · ${dm.lastMessagePreview}`
            : 'Mensaje directo',
        icon: (
          <Avatar
            name={dm.name}
            color={dm.dmGroup ? (dm.dmColor ?? undefined) : dm.dmUser?.avatarColor}
            size={22}
          />
        ),
        keywords: `dm mensaje directo grupo ${dm.name}`,
        run: () => actions.onOpenChannel(dm.id),
      })
    }
    for (const member of boot.members) {
      if (member.id === me.id) continue
      items.push({
        id: `person-${member.id}`,
        section: 'Personas',
        label: member.name,
        hint: member.title || 'Enviar mensaje directo',
        icon: <Avatar name={member.name} color={member.avatarColor} size={22} />,
        keywords: `persona mensaje directo ${member.email} ${member.title}`,
        run: () => actions.onOpenDm(member.id),
      })
    }
    items.push({
      id: 'action-global-search',
      section: 'Búsqueda',
      label: 'Buscar en todo Nexo',
      hint: 'Ctrl+Shift+F',
      icon: <Search size={17} />,
      keywords: 'buscar global mensajes temas notas listas personas',
      run: actions.onOpenSearch,
    })
    items.push(
      ...(canCreateChannel
        ? [
            {
              id: 'action-create-channel',
              section: 'Acciones',
              label: 'Crear un canal',
              hint: 'Nuevo tema o proyecto',
              icon: <Plus size={17} />,
              keywords: 'nuevo canal crear',
              run: actions.onCreateChannel,
            },
          ]
        : []),
      ...(canManageWorkspace
        ? [
            {
              id: 'action-admin',
              section: 'Acciones',
              label: 'Administrar espacio',
              hint: 'Ajustes, miembros, invitaciones, canales y emojis',
              icon: <Shield size={17} />,
              keywords: 'administrar admin ajustes espacio miembros invitaciones emojis auditoria',
              run: actions.onOpenAdmin,
            },
          ]
        : []),
      {
        id: 'action-agents',
        section: 'Acciones',
        label: 'Abrir el panel de agentes',
        hint: 'Estado, aprobaciones y auditoría',
        icon: <Bot size={17} />,
        keywords: 'agentes ia bots aprobaciones auditoria acp',
        run: actions.onOpenAgents,
      },
      {
        id: 'action-automations',
        section: 'Acciones',
        label: 'Abrir automatizaciones',
        hint: 'Reglas, disparadores y acciones',
        icon: <Zap size={17} />,
        keywords: 'automatizaciones reglas flujos workflows disparadores acciones',
        run: actions.onOpenAutomations,
      },
      ...(canManageAgents
        ? [
            {
              id: 'action-create-agent',
              section: 'Acciones',
              label: 'Crear un agente',
              hint: 'Conectar un agente por ACP',
              icon: <Plus size={17} />,
              keywords: 'crear agente ia bot conectar acp token',
              run: actions.onCreateAgent,
            },
          ]
        : []),
      {
        id: 'action-activity',
        section: 'Acciones',
        label: 'Abrir la bandeja de actividad',
        hint: 'Menciones, hilos y pendientes',
        icon: <Bell size={17} />,
        keywords: 'actividad menciones hilos pendientes bandeja notificaciones',
        run: actions.onOpenActivity,
      },
      {
        id: 'action-saved',
        section: 'Acciones',
        label: 'Abrir mis mensajes guardados',
        hint: 'Tu lista personal',
        icon: <Bookmark size={17} />,
        keywords: 'guardados guardar lista favoritos',
        run: actions.onOpenSaved,
      },
      {
        id: 'action-pinned',
        section: 'Acciones',
        label: 'Ver mensajes fijados del canal',
        hint: 'Decisiones y enlaces',
        icon: <Pin size={17} />,
        keywords: 'fijados pin anclados canal',
        run: actions.onOpenPinned,
      },
      {
        id: 'action-members',
        section: 'Acciones',
        label: 'Ver personas del canal',
        hint: 'Miembros',
        icon: <Users size={17} />,
        keywords: 'miembros personas canal',
        run: actions.onOpenMembers,
      },
      {
        id: 'action-shortcuts',
        section: 'Acciones',
        label: 'Ver atajos de teclado',
        hint: 'Muévete más rápido',
        icon: <Keyboard size={17} />,
        keywords: 'atajos teclado ayuda shortcuts',
        run: actions.onOpenShortcuts,
      },
      {
        id: 'action-invite',
        section: 'Acciones',
        label: 'Invitar personas',
        hint: 'Compartir enlace',
        icon: <UserPlus size={17} />,
        keywords: 'invitar enlace compartir',
        run: actions.onInvite,
      },
      {
        id: 'action-explore',
        section: 'Acciones',
        label: 'Explorar canales',
        hint: `${boot.discover.length} por descubrir`,
        icon: <Compass size={17} />,
        keywords: 'explorar descubrir unirse',
        run: actions.onExplore,
      },
      {
        id: 'action-create-workspace',
        section: 'Acciones',
        label: 'Crear otro espacio',
        hint: 'Nuevo espacio de trabajo',
        icon: <Plus size={17} />,
        keywords: 'espacio workspace crear',
        run: actions.onCreateWorkspace,
      },
      {
        id: 'action-profile',
        section: 'Acciones',
        label: 'Editar perfil y estado',
        hint: me.name,
        icon: <UserRound size={17} />,
        keywords: 'perfil estado nombre cargo',
        run: actions.onProfile,
      },
      {
        id: 'action-appearance',
        section: 'Acciones',
        label: 'Abrir ajustes',
        hint: 'Apariencia, tema, acento, densidad y letra del chat',
        icon: <Palette size={17} />,
        keywords: 'apariencia ajustes tema acento color densidad letra tamano contraste nexo',
        run: actions.onOpenAppearance,
      },
      {
        id: 'action-check-updates',
        section: 'Acciones',
        label: 'Buscar actualizaciones',
        hint: 'Versión instalada y actualizaciones en la app de escritorio',
        icon: <RefreshCw size={17} />,
        keywords: 'actualizar actualizacion actualizaciones version update escritorio',
        run: actions.onCheckUpdates,
      },
      {
        id: 'action-theme',
        section: 'Acciones',
        label: dark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro',
        hint: 'Apariencia',
        icon: dark ? <Sun size={17} /> : <Moon size={17} />,
        keywords: 'tema claro oscuro apariencia',
        run: actions.onToggleTheme,
      },
      {
        id: 'action-density',
        section: 'Acciones',
        label: density === 'compact' ? 'Usar modo cómodo' : 'Usar modo compacto',
        hint: 'Densidad de mensajes',
        icon: <List size={17} />,
        keywords: 'densidad compacto comodo',
        run: actions.onToggleDensity,
      },
      {
        id: 'action-inbox',
        section: 'Acciones',
        label: 'Abrir centro de notificaciones',
        hint: 'Bandeja de avisos, menciones e hilos',
        icon: <BellRing size={17} />,
        keywords: 'notificaciones avisos bandeja centro inbox',
        run: actions.onOpenInbox,
      },
      {
        id: 'action-notification-settings',
        section: 'Acciones',
        label: 'Preferencias de notificaciones',
        hint: 'Canales, horario de silencio, No molestar y palabras clave',
        icon: <Bell size={17} />,
        keywords: 'notificaciones preferencias silencio no molestar palabras clave horario',
        run: actions.onOpenNotificationSettings,
      },
      {
        id: 'action-notifications',
        section: 'Acciones',
        label: notificationsEnabled
          ? 'Desactivar notificaciones del escritorio'
          : 'Activar notificaciones del escritorio',
        hint: 'Avisos de mensajes nuevos',
        icon: <Bell size={17} />,
        keywords: 'notificaciones avisos escritorio sistema',
        run: actions.onToggleNotifications,
      },
      {
        id: 'action-logout',
        section: 'Acciones',
        label: 'Cerrar sesión',
        hint: 'Salir de tu cuenta',
        icon: <LogOut size={17} />,
        keywords: 'salir logout cerrar',
        run: actions.onLogout,
        danger: true,
      },
    )
    return items
  }, [
    boot,
    me,
    dark,
    density,
    notificationsEnabled,
    canManageAgents,
    canManageWorkspace,
    canCreateChannel,
    actions,
  ])

  const trimmed = query.trim()
  const items = useMemo<PaletteItem[]>(() => {
    const needle = normalizeText(query)
    const filtered = needle
      ? allItems.filter(
          (item) =>
            item.id !== 'action-global-search' &&
            normalizeText(`${item.label} ${item.hint} ${item.keywords}`).includes(needle),
        )
      : allItems
    const limited = filtered.slice(0, 14)
    if (trimmed.length > 0) {
      const searchItem: PaletteItem = {
        id: 'search-global',
        section: 'Búsqueda',
        label: `Buscar «${trimmed}» en todo Nexo`,
        hint: 'Mensajes, notas, listas y personas',
        icon: <Search size={17} />,
        keywords: '',
        run: () => actions.onSearchMessages(trimmed),
      }
      return [...limited, searchItem]
    }
    return limited
  }, [allItems, query, trimmed, actions])

  useEffect(() => {
    const element = document.getElementById(`palette-item-${selected}`)
    element?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const execute = (item: PaletteItem | undefined) => {
    if (!item) return
    onClose()
    item.run()
  }

  return (
    <div className="palette-layer">
      <button
        type="button"
        className="palette-scrim"
        aria-label="Cerrar buscador"
        onClick={onClose}
      />
      <div
        className="palette-card"
        role="dialog"
        aria-modal="true"
        aria-label="Buscador y acciones"
        ref={cardRef}
      >
        <div className="palette-input-row">
          <Search size={20} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setSelected(0)
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setSelected((current) => (items.length === 0 ? 0 : (current + 1) % items.length))
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                setSelected((current) =>
                  items.length === 0 ? 0 : (current - 1 + items.length) % items.length,
                )
              } else if (event.key === 'Enter') {
                event.preventDefault()
                execute(items[selected])
              } else if (event.key === 'Escape') {
                event.preventDefault()
                onClose()
              }
            }}
            placeholder="Busca canales, personas, mensajes o acciones…"
            aria-label="Buscar o ejecutar una acción"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd>Esc</kbd>
        </div>

        <div className="palette-results" role="listbox" aria-label="Resultados">
          {items.length === 0 ? (
            <div className="palette-empty">
              <p>No hay resultados para «{trimmed}».</p>
              <span>Prueba con el nombre de un canal, una persona o una acción.</span>
            </div>
          ) : (
            items.map((item, index) => {
              const previous = index > 0 ? items[index - 1] : undefined
              const newSection = !previous || previous.section !== item.section
              return (
                <div key={item.id}>
                  {newSection && <p className="palette-section">{item.section}</p>}
                  <button
                    id={`palette-item-${index}`}
                    type="button"
                    role="option"
                    aria-selected={index === selected}
                    className={cn(
                      'palette-item',
                      index === selected && 'is-selected',
                      item.danger && 'is-danger',
                    )}
                    onMouseEnter={() => setSelected(index)}
                    onClick={() => execute(item)}
                  >
                    <span className="palette-icon">{item.icon}</span>
                    <span className="palette-label">{item.label}</span>
                    <span className="palette-hint">{item.hint}</span>
                  </button>
                </div>
              )
            })
          )}
        </div>

        <footer className="palette-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> moverte
          </span>
          <span>
            <kbd>↵</kbd> abrir
          </span>
          <span>
            <kbd>Esc</kbd> cerrar
          </span>
        </footer>
      </div>
    </div>
  )
}
