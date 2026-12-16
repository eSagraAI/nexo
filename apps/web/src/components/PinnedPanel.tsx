import type { ChannelSummary, Message, User } from '@nexo/shared'
import { LoaderCircle, Pin, PinOff, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { ApiError, api } from '../api'
import { formatRelativeShort } from '../lib/time'
import { Avatar } from './Avatar'

interface PinnedPanelProps {
  channel: ChannelSummary
  me: User
  onClose: () => void
  onOpenMessage: (message: Message) => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

export function PinnedPanel({ channel, me, onClose, onOpenMessage, onToast }: PinnedPanelProps) {
  const [messages, setMessages] = useState<Message[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.pinnedMessages(channel.id)
      setMessages(data.messages)
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'No se pudieron cargar los fijados.')
    } finally {
      setLoading(false)
    }
  }, [channel.id])

  useEffect(() => {
    void load()
  }, [load])

  const unpin = async (message: Message) => {
    if (busyId) return
    setBusyId(message.id)
    try {
      await api.pinMessage(message.id, false)
      setMessages((current) => current.filter((entry) => entry.id !== message.id))
      onToast('Mensaje quitado de fijados.', 'info')
    } catch (caught) {
      onToast(caught instanceof ApiError ? caught.message : 'No se pudo quitar el fijado.', 'error')
    } finally {
      setBusyId(null)
    }
  }

  const label = channel.kind === 'dm' ? channel.name : `#${channel.name}`

  return (
    <aside className="panel" aria-label="Mensajes fijados">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>Fijados</h2>
          <p>
            {label} · {messages.length} {messages.length === 1 ? 'mensaje' : 'mensajes'}
          </p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar fijados">
          <X size={18} />
        </button>
      </header>

      <div className="panel-scroll">
        {loading ? (
          <div className="panel-loading">
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
            Buscando los fijados…
          </div>
        ) : error ? (
          <div className="panel-empty">
            <h3>No se pudo cargar</h3>
            <p>{error}</p>
            <button type="button" className="btn-ghost btn-sm" onClick={() => void load()}>
              Reintentar
            </button>
          </div>
        ) : messages.length === 0 ? (
          <div className="panel-empty">
            <span className="panel-empty-icon">
              <Pin size={22} aria-hidden="true" />
            </span>
            <h3>Sin mensajes fijados</h3>
            <p>
              Fija una decisión, un enlace o una idea desde el menú de un mensaje para que todo el
              canal la encuentre.
            </p>
          </div>
        ) : (
          <div className="pinned-list">
            {messages.map((message) => (
              <div className="pinned-row" key={message.id}>
                <button
                  type="button"
                  className="pinned-main"
                  onClick={() => onOpenMessage(message)}
                  title="Abrir en el canal"
                >
                  <span className="saved-top">
                    <Avatar
                      name={message.author.name}
                      color={message.author.avatarColor}
                      size={20}
                    />
                    <strong>{message.author.name}</strong>
                    <time dateTime={message.createdAt}>
                      {formatRelativeShort(message.createdAt)}
                    </time>
                  </span>
                  <span className="saved-snippet">
                    {message.content.replace(/\s+/g, ' ').trim() || 'Archivo adjunto'}
                  </span>
                </button>
                <button
                  type="button"
                  className="icon-btn saved-remove"
                  onClick={() => void unpin(message)}
                  disabled={busyId === message.id}
                  aria-label="Quitar de fijados"
                  title="Quitar de fijados"
                >
                  {busyId === message.id ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    <PinOff size={15} />
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <footer className="panel-foot-hint">
        <Pin size={13} aria-hidden="true" />
        <span>
          {me.name.trim().split(/\s+/)[0]}, cualquier persona del canal puede fijar y quitar
          fijados.
        </span>
      </footer>
    </aside>
  )
}

export default PinnedPanel
