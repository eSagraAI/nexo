import type {
  BootstrapResponse,
  NotificationItem,
  NotificationsOverviewResponse,
  User,
} from '@nexo/shared'
import {
  AtSign,
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  Hash,
  LoaderCircle,
  Mail,
  MessageCircle,
  RefreshCw,
  Settings2,
  Tag,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, api } from '../api'
import { cn } from '../lib/format'
import {
  channelLabel,
  filterNotifications,
  groupNotifications,
  NOTIFICATION_FILTERS,
  NOTIFICATION_KIND_LABEL,
  type NotificationFilter,
} from '../lib/notifications'
import { formatRelativeShort } from '../lib/time'
import { Avatar } from './Avatar'
import '../styles/notifications.css'

interface NotificationInboxProps {
  boot: BootstrapResponse
  me: User
  refreshKey?: number
  onClose: () => void
  onOpenItem: (item: NotificationItem) => void
  onOpenSettings: () => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
  onChanged?: (unread: number) => void
}

function KindIcon({ item }: { item: NotificationItem }) {
  if (item.kind === 'mention') return <AtSign size={15} />
  if (item.kind === 'thread') return <MessageCircle size={15} />
  if (item.kind === 'keyword') return <Tag size={15} />
  if (item.channel?.kind === 'dm') return <Mail size={15} />
  return <Hash size={15} />
}

export default function NotificationInbox({
  boot,
  me,
  refreshKey = 0,
  onClose,
  onOpenItem,
  onOpenSettings,
  onToast,
  onChanged,
}: NotificationInboxProps) {
  const [data, setData] = useState<NotificationsOverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<NotificationFilter>('all')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const closeRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const next = await api.notificationsOverview(boot.workspace.id)
      setData(next)
      onChanged?.(next.counts.unread)
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'No se pudieron cargar los avisos.')
    } finally {
      setLoading(false)
    }
  }, [boot.workspace.id, onChanged])

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey recarga la bandeja.
  useEffect(() => {
    void load()
  }, [load, refreshKey])

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('[aria-modal="true"]')) return
      onCloseRef.current()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previousFocus?.focus?.()
    }
  }, [])

  const items = data?.notifications ?? []
  const visible = useMemo(() => filterNotifications(items, filter), [items, filter])
  const groups = useMemo(() => groupNotifications(visible), [visible])
  const unread = data?.counts.unread ?? 0

  const replaceItem = (updated: NotificationItem) => {
    setData((previous) => {
      if (!previous) return previous
      const delta =
        previous.notifications.find((entry) => entry.id === updated.id)?.read === updated.read
          ? 0
          : updated.read
            ? -1
            : 1
      return {
        ...previous,
        notifications: previous.notifications.map((entry) =>
          entry.id === updated.id ? { ...entry, read: updated.read } : entry,
        ),
        counts: { ...previous.counts, unread: Math.max(0, previous.counts.unread + delta) },
      }
    })
  }

  const toggleRead = async (item: NotificationItem, read: boolean) => {
    const previous = item
    replaceItem({ ...item, read })
    onChanged?.((data?.counts.unread ?? 0) + (read ? -1 : 1))
    try {
      await api.markNotificationRead(boot.workspace.id, item.id, read)
    } catch (caught) {
      replaceItem(previous)
      onChanged?.(data?.counts.unread ?? 0)
      onToast(
        caught instanceof ApiError ? caught.message : 'No se pudo actualizar el aviso.',
        'error',
      )
    }
  }

  const openItem = (item: NotificationItem) => {
    if (!item.read) {
      replaceItem({ ...item, read: true })
      void api.markNotificationRead(boot.workspace.id, item.id, true).catch(() => undefined)
    }
    onOpenItem(item)
  }

  const markAll = async () => {
    try {
      const result = await api.markAllNotificationsRead(boot.workspace.id)
      setData((current) =>
        current
          ? {
              ...current,
              notifications: current.notifications.map((entry) => ({ ...entry, read: true })),
              counts: { ...current.counts, unread: 0 },
            }
          : current,
      )
      onChanged?.(0)
      onToast(
        result.updated > 0
          ? 'Todas las notificaciones marcadas como leídas.'
          : 'No había nada pendiente.',
        'success',
      )
    } catch (caught) {
      onToast(
        caught instanceof ApiError ? caught.message : 'No se pudieron marcar como leídas.',
        'error',
      )
    }
  }

  const toggleGroup = (key: string) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const countFor = (id: NotificationFilter): number => {
    if (!data) return 0
    if (id === 'all') return data.counts.all
    if (id === 'mention') return data.counts.mentions
    if (id === 'thread') return data.counts.threads
    return data.counts.other
  }

  const renderRow = (item: NotificationItem) => (
    <div className={cn('notif-row', !item.read && 'is-unread')} key={item.id}>
      <button
        type="button"
        className="notif-main"
        onClick={() => openItem(item)}
        aria-label={`Abrir ${NOTIFICATION_KIND_LABEL[item.kind]} de ${item.authorName} en ${channelLabel(item)}${item.read ? '' : ', sin leer'}`}
      >
        <span className="notif-avatar-wrap">
          <Avatar name={item.authorName} color={undefined} size={30} agent={false} />
          <span className={cn('notif-kind', `is-${item.kind}`)} aria-hidden="true">
            <KindIcon item={item} />
          </span>
        </span>
        <span className="notif-copy">
          <span className="notif-top">
            {!item.read && <span className="notif-unread-dot" aria-hidden="true" />}
            <strong>{item.authorName}</strong>
            <span className="notif-kind-label">{NOTIFICATION_KIND_LABEL[item.kind]}</span>
            <span className="notif-channel">{channelLabel(item)}</span>
            <time dateTime={item.createdAt}>{formatRelativeShort(item.createdAt)}</time>
          </span>
          <span className="notif-snippet">{item.snippet || 'Nuevo aviso'}</span>
          {item.kind === 'keyword' && item.keyword && (
            <span className="notif-keyword">
              <Tag size={11} aria-hidden="true" />
              {item.keyword}
            </span>
          )}
          {item.kind === 'mention' && item.broadcast && (
            <span className="notif-keyword">
              <AtSign size={11} aria-hidden="true" />
              {item.broadcast === 'channel' ? '@canal' : '@aquí'}
            </span>
          )}
        </span>
      </button>
      <button
        type="button"
        className="icon-btn notif-read-btn"
        onClick={() => void toggleRead(item, !item.read)}
        aria-label={item.read ? 'Marcar como no leída' : 'Marcar como leída'}
        aria-pressed={item.read}
        title={item.read ? 'Marcar como no leída' : 'Marcar como leída'}
      >
        {item.read ? <Mail size={15} /> : <Check size={15} />}
      </button>
    </div>
  )

  return (
    <aside className="panel notifications-panel" aria-label="Centro de notificaciones">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>Notificaciones</h2>
          <p>
            {unread === 0 ? 'Todo al día' : `${unread} ${unread === 1 ? 'sin leer' : 'sin leer'}`}
          </p>
        </div>
        <div className="panel-head-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={onOpenSettings}
            aria-label="Preferencias de notificaciones"
            title="Preferencias"
          >
            <Settings2 size={16} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void load()}
            aria-label="Actualizar notificaciones"
            title="Actualizar"
          >
            <RefreshCw size={16} className={cn(loading && 'spin')} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Cerrar notificaciones"
            ref={closeRef}
          >
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="notif-toolbar">
        <div className="notif-tabs" role="tablist" aria-label="Filtrar notificaciones">
          {NOTIFICATION_FILTERS.map((entry) => {
            const count = countFor(entry.id)
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={filter === entry.id}
                className={cn('notif-tab', filter === entry.id && 'is-active')}
                onClick={() => setFilter(entry.id)}
              >
                {entry.label}
                {count > 0 && <span>{count > 99 ? '99+' : count}</span>}
              </button>
            )
          })}
        </div>
        <button
          type="button"
          className="btn-ghost btn-sm notif-mark-all"
          onClick={() => void markAll()}
          disabled={unread === 0}
        >
          <CheckCheck size={14} aria-hidden="true" />
          Marcar todo como leído
        </button>
      </div>

      <div className="panel-scroll notif-scroll">
        {loading && !data ? (
          <div className="panel-loading">
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
            Reuniendo tus avisos…
          </div>
        ) : error ? (
          <div className="panel-empty">
            <span className="panel-empty-icon">
              <Bell size={22} aria-hidden="true" />
            </span>
            <h3>No se pudo cargar</h3>
            <p>{error}</p>
            <button type="button" className="btn-ghost btn-sm" onClick={() => void load()}>
              Reintentar
            </button>
          </div>
        ) : visible.length === 0 ? (
          <div className="panel-empty">
            <span className="panel-empty-icon">
              <Bell size={22} aria-hidden="true" />
            </span>
            <h3>{filter === 'all' ? 'Sin notificaciones todavía' : 'Sin avisos en este filtro'}</h3>
            <p>
              {filter === 'all'
                ? 'Cuando te mencionen, respondan a tus hilos o pase algo en tus canales, lo verás aquí.'
                : 'Prueba con otra pestaña.'}
            </p>
          </div>
        ) : (
          <div className="notif-list">
            {groups.map((group) =>
              group.count === 1 ? (
                renderRow(group.latest)
              ) : (
                <section
                  className="notif-group-card"
                  key={group.key}
                  aria-label={`${group.count} notificaciones de ${group.latest.channel ? channelLabel(group.latest) : 'Nexo'}`}
                >
                  <div className="notif-group-head">
                    <button
                      type="button"
                      className="notif-group-main"
                      onClick={() =>
                        openItem(group.items.find((entry) => !entry.read) ?? group.latest)
                      }
                    >
                      <span className="notif-group-count">{group.count}</span>
                      <span className="notif-copy">
                        <span className="notif-group-title">
                          {group.count} avisos seguidos en {channelLabel(group.latest)}
                          {group.unread > 0 && (
                            <span className="notif-group-unread">{group.unread} sin leer</span>
                          )}
                        </span>
                        <span className="notif-snippet">
                          {group.latest.authorName}: {group.latest.snippet}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="notif-group-toggle"
                      aria-expanded={expanded.has(group.key)}
                      onClick={() => toggleGroup(group.key)}
                    >
                      <ChevronDown
                        size={14}
                        className={cn(expanded.has(group.key) && 'is-open')}
                        aria-hidden="true"
                      />
                      {expanded.has(group.key) ? 'Ocultar' : `Ver ${group.count}`}
                    </button>
                  </div>
                  {expanded.has(group.key) && (
                    <div className="notif-group-items">
                      {group.items.map((entry) => renderRow(entry))}
                    </div>
                  )}
                </section>
              ),
            )}
          </div>
        )}
      </div>
    </aside>
  )
}
