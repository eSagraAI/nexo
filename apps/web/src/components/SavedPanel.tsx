import type { BootstrapResponse, SavedMessage } from '@nexo/shared'
import { Bookmark, Hash, LoaderCircle, Pencil, Search, Tag, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, api } from '../api'
import { formatRelativeShort } from '../lib/time'
import { Avatar } from './Avatar'
import BookmarkModal from './BookmarkModal'
import '../styles/discovery.css'

interface SavedPanelProps {
  boot: BootstrapResponse
  refreshKey?: number
  onClose: () => void
  onOpenItem: (item: SavedMessage) => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

export function SavedPanel({
  boot,
  refreshKey = 0,
  onClose,
  onOpenItem,
  onToast,
}: SavedPanelProps) {
  const [items, setItems] = useState<SavedMessage[]>([])
  const [tags, setTags] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [tagFilter, setTagFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [editItem, setEditItem] = useState<SavedMessage | null>(null)
  const requestIdRef = useRef(0)

  const load = useCallback(async () => {
    const requestId = requestIdRef.current + 1
    requestIdRef.current = requestId
    setLoading(true)
    setError(null)
    try {
      const data = await api.savedMessages(boot.workspace.id, {
        q: query.trim() || undefined,
        tag: tagFilter || undefined,
      })
      if (requestId !== requestIdRef.current) return
      setItems(data.items)
      setTags(data.tags)
    } catch (caught) {
      if (requestId !== requestIdRef.current) return
      setError(caught instanceof ApiError ? caught.message : 'No se pudieron cargar los guardados.')
    } finally {
      if (requestId === requestIdRef.current) setLoading(false)
    }
  }, [boot.workspace.id, query, tagFilter])

  useEffect(() => {
    const timer = window.setTimeout(
      () => {
        void load()
      },
      query.trim() || tagFilter ? 200 : 0,
    )
    return () => window.clearTimeout(timer)
  }, [load, query, tagFilter])

  const lastRefreshRef = useRef(refreshKey)
  useEffect(() => {
    if (lastRefreshRef.current === refreshKey) return
    lastRefreshRef.current = refreshKey
    void load()
  }, [refreshKey, load])

  const unsave = async (item: SavedMessage) => {
    if (busyId) return
    setBusyId(item.message.id)
    try {
      await api.saveMessage(item.message.id, false)
      setItems((current) => current.filter((entry) => entry.message.id !== item.message.id))
      if (editItem?.message.id === item.message.id) setEditItem(null)
      onToast('Mensaje quitado de guardados.', 'info')
      void load()
    } catch (caught) {
      onToast(
        caught instanceof ApiError ? caught.message : 'No se pudo quitar el guardado.',
        'error',
      )
    } finally {
      setBusyId(null)
    }
  }

  const applyEditResult = (
    item: SavedMessage,
    result: { saved: boolean; tag: string; note: string },
  ) => {
    setEditItem(null)
    if (!result.saved) {
      setItems((current) => current.filter((entry) => entry.message.id !== item.message.id))
      void load()
      return
    }
    setItems((current) =>
      current.map((entry) =>
        entry.message.id === item.message.id
          ? {
              ...entry,
              tag: result.tag,
              note: result.note,
              message: {
                ...entry.message,
                saved: true,
                savedTag: result.tag,
                savedNote: result.note,
              },
            }
          : entry,
      ),
    )
    if (result.tag) {
      setTags((current) =>
        current.some(
          (entry) => entry.toLocaleLowerCase('es') === result.tag.toLocaleLowerCase('es'),
        )
          ? current
          : [...current, result.tag].sort((left, right) => left.localeCompare(right, 'es')),
      )
    } else {
      setTags((current) => current.filter((entry) => entry !== item.tag))
    }
    void load()
  }

  const filtersActive = query.trim().length > 0 || tagFilter.length > 0
  const clearFilters = () => {
    setQuery('')
    setTagFilter('')
  }

  return (
    <>
      <aside className="panel saved-panel" aria-label="Mensajes guardados">
        <header className="panel-head">
          <div className="panel-head-text">
            <h2>Guardados</h2>
            <p>
              {filtersActive
                ? `${items.length} ${items.length === 1 ? 'resultado' : 'resultados'}`
                : items.length === 0
                  ? 'Tu lista personal'
                  : `${items.length} ${items.length === 1 ? 'mensaje' : 'mensajes'} en tu lista`}
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Cerrar guardados"
          >
            <X size={18} />
          </button>
        </header>

        <div className="saved-controls">
          <div className="saved-search-wrap">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar por texto, etiqueta o nota…"
              aria-label="Buscar en mensajes guardados"
              maxLength={100}
            />
            {loading && <LoaderCircle size={15} className="spin" aria-hidden="true" />}
          </div>
          {tags.length > 0 && (
            // biome-ignore lint/a11y/useSemanticElements: grupo de chips de filtro, no un formulario
            <div className="saved-tags" role="group" aria-label="Filtrar guardados por etiqueta">
              <button
                type="button"
                className={`saved-tag-chip ${tagFilter === '' ? 'is-active' : ''}`}
                onClick={() => setTagFilter('')}
                aria-pressed={tagFilter === ''}
              >
                Todas
              </button>
              {tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={`saved-tag-chip ${tagFilter === tag ? 'is-active' : ''}`}
                  onClick={() => setTagFilter(tag)}
                  aria-pressed={tagFilter === tag}
                >
                  <Tag size={11} aria-hidden="true" />
                  {tag}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="panel-scroll">
          {loading && items.length === 0 ? (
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
              <h3>{filtersActive ? 'Sin resultados' : 'Nada guardado todavía'}</h3>
              <p>
                {filtersActive
                  ? 'No hay guardados que coincidan con esa búsqueda o etiqueta.'
                  : 'Guarda un mensaje desde su menú de acciones para tenerlo a mano. Solo lo verás tú.'}
              </p>
              {filtersActive && (
                <button type="button" className="btn-ghost btn-sm" onClick={clearFilters}>
                  Quitar filtros
                </button>
              )}
            </div>
          ) : (
            <div className="saved-list">
              {items.map((item) => (
                <article className="saved-row is-card" key={item.message.id}>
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
                        agent={item.message.author.isAgent}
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
                    {item.tag && (
                      <span className="saved-tag">
                        <Tag size={11} aria-hidden="true" />
                        {item.tag}
                      </span>
                    )}
                    {item.note && <span className="saved-note">{item.note}</span>}
                    <span className="saved-snippet">
                      {item.message.content.replace(/\s+/g, ' ').trim() || 'Archivo adjunto'}
                    </span>
                    <span className="saved-saved-at">
                      Guardado {formatRelativeShort(item.savedAt)}
                    </span>
                  </button>
                  <div className="saved-actions">
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setEditItem(item)}
                      aria-label="Editar etiqueta y nota"
                      title="Editar guardado"
                    >
                      <Pencil size={15} />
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
                </article>
              ))}
            </div>
          )}
        </div>
      </aside>
      {editItem && (
        <BookmarkModal
          message={editItem.message}
          onClose={() => setEditItem(null)}
          onSaved={(result) => applyEditResult(editItem, result)}
          onToast={onToast}
        />
      )}
    </>
  )
}

export default SavedPanel
