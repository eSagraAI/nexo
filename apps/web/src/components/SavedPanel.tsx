import type { BootstrapResponse, SavedMessage } from '@nexo/shared'
import { Bookmark, Hash, LoaderCircle, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { ApiError, api } from '../api'
import { formatRelativeShort } from '../lib/time'
import { Avatar } from './Avatar'

interface SavedPanelProps {
  boot: BootstrapResponse
  onClose: () => void
  onOpenItem: (item: SavedMessage) => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

export function SavedPanel({ boot, onClose, onOpenItem, onToast }: SavedPanelProps) {
  const [items, setItems] = useState<SavedMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.savedMessages(boot.workspace.id)
      setItems(data.items)
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'No se pudieron cargar los guardados.')
    } finally {
      setLoading(false)
    }
  }, [boot.workspace.id])

  useEffect(() => {
    void load()
  }, [load])

  const unsave = async (item: SavedMessage) => {
    if (busyId) return
    setBusyId(item.message.id)
    try {
      await api.saveMessage(item.message.id, false)
      setItems((current) => current.filter((entry) => entry.message.id !== item.message.id))
      onToast('Mensaje quitado de guardados.', 'info')
    } catch (caught) {
      onToast(
        caught instanceof ApiError ? caught.message : 'No se pudo quitar el guardado.',
        'error',
      )
    } finally {
      setBusyId(null)
    }
  }

  return (
    <aside className="panel" aria-label="Mensajes guardados">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>Guardados</h2>
          <p>
            {items.length === 0
              ? 'Tu lista personal'
              : `${items.length} ${items.length === 1 ? 'mensaje' : 'mensajes'} en tu lista`}
          </p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar guardados">
          <X size={18} />
        </button>
      </header>

      <div className="panel-scroll">
        {loading ? (
          <div className="panel-loading">
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
            Abriendo tu lista…
          </div>
        ) : error ? (
          <div className="panel-empty">
            <h3>No se pudo cargar</h3>
            <p>{error}</p>
            <button type="button" className="btn-ghost btn-sm" onClick={() => void load()}>
              Reintentar
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="panel-empty">
            <span className="panel-empty-icon">
              <Bookmark size={22} aria-hidden="true" />
            </span>
            <h3>Nada guardado todavía</h3>
            <p>
              Guarda un mensaje desde su menú de acciones para tenerlo a mano. Solo lo verás tú.
            </p>
          </div>
        ) : (
          <div className="saved-list">
            {items.map((item) => (
              <div className="saved-row" key={item.message.id}>
                <button
                  type="button"
                  className="saved-main"
                  onClick={() => onOpenItem(item)}
                  title="Abrir en su canal"
                >
                  <span className="saved-top">
                    <Avatar
                      name={item.message.author.name}
                      color={item.message.author.avatarColor}
                      size={20}
                    />
                    <strong>{item.message.author.name}</strong>
                    <span className="activity-channel">
                      {item.channel.kind === 'dm' ? null : <Hash size={11} aria-hidden="true" />}
                      {item.channel.name}
                    </span>
                    <time dateTime={item.message.createdAt}>
                      {formatRelativeShort(item.message.createdAt)}
                    </time>
                  </span>
                  <span className="saved-snippet">
                    {item.message.content.replace(/\s+/g, ' ').trim() || 'Archivo adjunto'}
                  </span>
                </button>
                <button
                  type="button"
                  className="icon-btn saved-remove"
                  onClick={() => void unsave(item)}
                  disabled={busyId === item.message.id}
                  aria-label="Quitar de guardados"
                  title="Quitar de guardados"
                >
                  {busyId === item.message.id ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    <Bookmark size={15} />
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  )
}

export default SavedPanel
