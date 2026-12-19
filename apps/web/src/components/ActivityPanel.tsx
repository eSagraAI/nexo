import type { ActivityItem, ActivityKind, BootstrapResponse } from '@nexo/shared'
import { AtSign, Bell, Hash, LoaderCircle, MessageCircle, RefreshCw, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ApiError, api } from '../api'
import { cn } from '../lib/format'
import { formatRelativeShort } from '../lib/time'
import { Avatar } from './Avatar'

type ActivityFilter = 'all' | ActivityKind

const FILTERS: Array<{ id: ActivityFilter; label: string }> = [
  { id: 'all', label: 'Todo' },
  { id: 'mention', label: 'Menciones' },
  { id: 'thread', label: 'Hilos' },
  { id: 'unread', label: 'Sin leer' },
]

const KIND_LABEL: Record<ActivityKind, string> = {
  mention: 'Te mencionó',
  thread: 'Respondió en tu hilo',
  unread: 'Mensaje sin leer',
}

interface ActivityPanelProps {
  boot: BootstrapResponse
  refreshKey?: number
  onClose: () => void
  onOpenItem: (item: ActivityItem) => void
}

export function ActivityPanel({ boot, refreshKey = 0, onClose, onOpenItem }: ActivityPanelProps) {
  const [items, setItems] = useState<ActivityItem[]>([])
  const [counts, setCounts] = useState({ mentions: 0, threads: 0, unread: 0 })
  const [filter, setFilter] = useState<ActivityFilter>('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.activity(boot.workspace.id)
      setItems(data.items)
      setCounts(data.counts)
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'No se pudo cargar la actividad.')
    } finally {
      setLoading(false)
    }
  }, [boot.workspace.id])

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey fuerza recargar la bandeja.
  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const visible = useMemo(() => {
    if (filter !== 'all') return items.filter((item) => item.kind === filter)
    const highlighted = new Set(
      items
        .filter((item) => item.kind !== 'unread')
        .map((item) => `${item.channel.id}:${item.message.id}`),
    )
    return items.filter(
      (item) => item.kind !== 'unread' || !highlighted.has(`${item.channel.id}:${item.message.id}`),
    )
  }, [items, filter])

  const total = counts.mentions + counts.threads + counts.unread

  return (
    <aside className="panel" aria-label="Bandeja de actividad">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>Actividad</h2>
          <p>
            {total === 0
              ? 'Todo al día'
              : `${total} ${total === 1 ? 'asunto pendiente' : 'asuntos pendientes'}`}
          </p>
        </div>
        <div className="panel-head-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={() => void load()}
            aria-label="Actualizar actividad"
            title="Actualizar"
          >
            <RefreshCw size={16} className={cn(loading && 'spin')} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Cerrar actividad"
          >
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="activity-tabs" role="tablist" aria-label="Filtrar actividad">
        {FILTERS.map((entry) => {
          const count =
            entry.id === 'all'
              ? total
              : entry.id === 'mention'
                ? counts.mentions
                : entry.id === 'thread'
                  ? counts.threads
                  : counts.unread
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={filter === entry.id}
              className={cn('activity-tab', filter === entry.id && 'is-active')}
              onClick={() => setFilter(entry.id)}
            >
              {entry.label}
              {count > 0 && <span>{count > 99 ? '99+' : count}</span>}
            </button>
          )
        })}
      </div>

      <div className="panel-scroll">
        {loading && items.length === 0 ? (
          <div className="panel-loading">
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
            Reuniendo menciones, hilos y pendientes…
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
            <h3>{filter === 'all' ? 'Nada pendiente' : 'Sin novedades aquí'}</h3>
            <p>
              {filter === 'all'
                ? 'Cuando te mencionen, respondan a tus hilos o llegue algo sin leer, aparecerá en esta bandeja.'
                : 'Prueba con otra pestaña o vuelve más tarde.'}
            </p>
          </div>
        ) : (
          <div className="activity-list">
            {visible.map((item) => (
              <button
                key={item.id}
                type="button"
                className={cn('activity-row', !item.read && 'is-unread')}
                onClick={() => onOpenItem(item)}
              >
                <span className={cn('activity-kind', `is-${item.kind}`)} aria-hidden="true">
                  {item.kind === 'mention' ? (
                    <AtSign size={15} />
                  ) : item.kind === 'thread' ? (
                    <MessageCircle size={15} />
                  ) : (
                    <Bell size={15} />
                  )}
                </span>
                <span className="activity-body">
                  <span className="activity-top">
                    <Avatar
                      name={item.message.author.name}
                      color={item.message.author.avatarColor}
                      size={20}
                    />
                    <strong title={item.message.author.name}>{item.message.author.name}</strong>
                    <span className="activity-channel" title={item.channel.name}>
                      {item.channel.kind === 'dm' ? null : <Hash size={11} aria-hidden="true" />}
                      {item.channel.name}
                    </span>
                    <time dateTime={item.message.createdAt}>
                      {formatRelativeShort(item.message.createdAt)}
                    </time>
                  </span>
                  <span className="activity-kind-label">{KIND_LABEL[item.kind]}</span>
                  <span
                    className="activity-snippet"
                    title={item.message.content.replace(/\s+/g, ' ').trim() || 'Archivo adjunto'}
                  >
                    {item.message.content.replace(/\s+/g, ' ').trim() || 'Archivo adjunto'}
                  </span>
                  {item.parent && (
                    <span className="activity-parent">
                      En el hilo: {item.parent.content.replace(/\s+/g, ' ').trim().slice(0, 90)}
                    </span>
                  )}
                </span>
                {!item.read && (
                  <>
                    <span className="activity-dot" aria-hidden="true" />
                    <span className="visually-hidden">Sin leer</span>
                  </>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  )
}

export default ActivityPanel
