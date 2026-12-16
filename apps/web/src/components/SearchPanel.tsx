import type { BootstrapResponse, ChannelSummary, SearchResult } from '@nexo/shared'
import { Hash, LoaderCircle, MessageCircle, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ApiError, api } from '../api'
import { highlightParts } from '../lib/format'
import { formatShortDate } from '../lib/time'
import { Avatar } from './Avatar'

export interface SearchSeed {
  query: string
  channelId: string | null
  nonce: number
}

interface SearchPanelProps {
  boot: BootstrapResponse
  channel: ChannelSummary | null
  seed: SearchSeed | null
  onClose: () => void
  onOpenResult: (result: SearchResult) => void
}

export function SearchPanel({ boot, channel, seed, onClose, onOpenResult }: SearchPanelProps) {
  const [query, setQuery] = useState(seed?.query ?? '')
  const [channelFilter, setChannelFilter] = useState(seed?.channelId ?? 'all')
  const [authorFilter, setAuthorFilter] = useState('all')
  const [results, setResults] = useState<SearchResult[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tookMs, setTookMs] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const lastSeedRef = useRef<number>(-1)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!seed || seed.nonce === lastSeedRef.current) return
    lastSeedRef.current = seed.nonce
    setQuery(seed.query)
    setChannelFilter(seed.channelId ?? 'all')
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [seed])

  useEffect(() => {
    const text = query.trim()
    if (text.length < 2) {
      setResults([])
      setTookMs(null)
      setError(null)
      setLoading(false)
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    const timer = window.setTimeout(async () => {
      try {
        const data = await api.search(
          boot.workspace.id,
          {
            q: text,
            channelId: channelFilter === 'all' ? undefined : channelFilter,
            authorId: authorFilter === 'all' ? undefined : authorFilter,
          },
          controller.signal,
        )
        setResults(data.results)
        setTookMs(data.tookMs)
        setLoading(false)
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === 'AbortError') return
        setError(caught instanceof ApiError ? caught.message : 'No se pudo completar la búsqueda.')
        setResults([])
        setLoading(false)
      }
    }, 240)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query, channelFilter, authorFilter, boot.workspace.id])

  const hasQuery = query.trim().length >= 2
  const filtersActive = channelFilter !== 'all' || authorFilter !== 'all'
  const scopeLabel =
    channelFilter === 'all'
      ? 'todos tus canales'
      : channel?.id === channelFilter && channel.kind !== 'dm'
        ? `#${channel.name}`
        : 'el canal elegido'

  return (
    <aside className="panel" aria-label="Buscar mensajes">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>Buscar mensajes</h2>
          <p>En {scopeLabel}</p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar búsqueda">
          <X size={18} />
        </button>
      </header>

      <div className="search-controls">
        <div className="search-input-wrap">
          <Search size={17} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Busca una palabra o una idea…"
            aria-label="Buscar mensajes"
            maxLength={100}
          />
          {loading && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
        </div>
        <div className="search-filters">
          <label>
            <span>Canal</span>
            <select
              value={channelFilter}
              onChange={(event) => setChannelFilter(event.target.value)}
            >
              <option value="all">Todos</option>
              {boot.channels.map((item) => (
                <option key={item.id} value={item.id}>
                  #{item.name}
                </option>
              ))}
              {boot.dms.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Persona</span>
            <select value={authorFilter} onChange={(event) => setAuthorFilter(event.target.value)}>
              <option value="all">Cualquiera</option>
              {boot.members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="panel-scroll search-results">
        {!hasQuery ? (
          <div className="panel-empty">
            <span className="panel-empty-icon">
              <Search size={22} aria-hidden="true" />
            </span>
            <h3>Encuentra lo que importa</h3>
            <p>
              Busca decisiones, enlaces o ideas en todas tus conversaciones. Solo aparecerán canales
              a los que perteneces.
            </p>
            <div className="search-suggestions">
              {['hola', 'idea', 'gracias'].map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="chip-btn"
                  onClick={() => setQuery(suggestion)}
                >
                  «{suggestion}»
                </button>
              ))}
            </div>
          </div>
        ) : error ? (
          <div className="panel-empty">
            <h3>No se pudo buscar</h3>
            <p>{error}</p>
          </div>
        ) : loading && results.length === 0 ? (
          <div className="search-loading">
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
            Buscando…
          </div>
        ) : results.length === 0 ? (
          <div className="panel-empty">
            <span className="panel-empty-icon">
              <Search size={22} aria-hidden="true" />
            </span>
            <h3>Sin resultados</h3>
            <p>
              No encontramos «{query.trim()}»{filtersActive ? ' con esos filtros' : ''}. Prueba con
              otra palabra.
            </p>
            {filtersActive && (
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => {
                  setChannelFilter('all')
                  setAuthorFilter('all')
                }}
              >
                Quitar filtros
              </button>
            )}
          </div>
        ) : (
          <>
            <p className="search-meta">
              {results.length} {results.length === 1 ? 'resultado' : 'resultados'}
              {tookMs !== null && ` · ${tookMs.toLocaleString('es-ES')} ms`}
            </p>
            <div className="search-list">
              {results.map((result) => (
                <button
                  key={result.message.id}
                  type="button"
                  className="search-result"
                  onClick={() => onOpenResult(result)}
                >
                  <span className="search-result-top">
                    <Avatar
                      name={result.message.author.name}
                      color={result.message.author.avatarColor}
                      size={22}
                    />
                    <strong>{result.message.author.name}</strong>
                    <span className="search-result-channel">
                      {result.channel.kind === 'dm' ? null : <Hash size={12} aria-hidden="true" />}
                      {result.channel.name}
                    </span>
                    <time dateTime={result.message.createdAt}>
                      {formatShortDate(result.message.createdAt)}
                    </time>
                  </span>
                  <span className="search-result-text">
                    {highlightParts(result.message.content || 'Archivo adjunto', query.trim()).map(
                      (part, index) =>
                        part.match ? (
                          // biome-ignore lint/suspicious/noArrayIndexKey: fragmentos de texto estáticos
                          <mark key={index}>{part.text}</mark>
                        ) : (
                          // biome-ignore lint/suspicious/noArrayIndexKey: fragmentos de texto estáticos
                          <span key={index}>{part.text}</span>
                        ),
                    )}
                  </span>
                  {result.message.parentId && (
                    <span className="search-result-tag">
                      <MessageCircle size={12} aria-hidden="true" />
                      Respuesta en hilo
                    </span>
                  )}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </aside>
  )
}
