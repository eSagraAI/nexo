import type {
  ActivityChannel,
  BootstrapResponse,
  ChannelSummary,
  SearchContentType,
  SearchResult,
  SearchTextPart,
} from '@nexo/shared'
import {
  FileText,
  Hash,
  ListChecks,
  LoaderCircle,
  MessageCircle,
  MessagesSquare,
  Search,
  Users,
  X,
} from 'lucide-react'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ApiError, api } from '../api'
import { cn } from '../lib/format'
import '../styles/discovery.css'
import {
  flattenSearchGroups,
  groupSearchResults,
  SEARCH_TYPE_LABELS,
  SEARCH_TYPES,
  type SearchDatePreset,
  searchDateRange,
} from '../lib/search'
import { formatShortDate } from '../lib/time'
import { Avatar } from './Avatar'

export interface SearchSeed {
  query: string
  channelId: string | null
  nonce: number
}

interface SearchPanelProps {
  boot: BootstrapResponse
  channel?: ChannelSummary | null
  seed: SearchSeed | null
  onClose: () => void
  onOpenResult: (result: SearchResult) => void
}

const TYPE_OPTIONS: Array<{ value: 'all' | SearchContentType; label: string }> = [
  { value: 'all', label: 'Todo' },
  ...SEARCH_TYPES.map((type) => ({ value: type, label: SEARCH_TYPE_LABELS[type] })),
]

const DATE_OPTIONS: Array<{ value: SearchDatePreset; label: string }> = [
  { value: 'any', label: 'Cualquier fecha' },
  { value: 'today', label: 'Hoy' },
  { value: 'week', label: 'Esta semana' },
  { value: 'range', label: 'Rango personalizado' },
]

const SUGGESTIONS = ['hola', 'idea', 'reunión', 'gracias']

function renderParts(parts: SearchTextPart[]) {
  return parts.map((part, index) =>
    part.match ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: fragmentos de texto estáticos
      <mark key={index}>{part.text}</mark>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: fragmentos de texto estáticos
      <span key={index}>{part.text}</span>
    ),
  )
}

function ResultTypeIcon({ type }: { type: SearchContentType }) {
  if (type === 'topic') return <MessagesSquare size={15} aria-hidden="true" />
  if (type === 'note') return <FileText size={15} aria-hidden="true" />
  if (type === 'list') return <ListChecks size={15} aria-hidden="true" />
  if (type === 'person') return <Users size={15} aria-hidden="true" />
  return <MessageCircle size={15} aria-hidden="true" />
}

function channelIcon(channel: ActivityChannel) {
  if (channel.kind === 'dm') return null
  if (channel.channelType === 'forum') return <MessagesSquare size={11} aria-hidden="true" />
  return <Hash size={11} aria-hidden="true" />
}

function SearchResultItem({
  result,
  index,
  active,
  onOpen,
  onHover,
}: {
  result: SearchResult
  index: number
  active: boolean
  onOpen: () => void
  onHover: () => void
}) {
  return (
    <button
      id={`search-option-${index}`}
      type="button"
      role="option"
      aria-selected={active}
      tabIndex={-1}
      className={cn('search-result', `is-${result.type}`, active && 'is-active')}
      onClick={onOpen}
      onMouseEnter={onHover}
    >
      <span className="search-result-top">
        {result.type === 'message' || result.type === 'person' ? (
          <Avatar
            name={result.type === 'person' ? result.user.name : result.author.name}
            color={result.type === 'person' ? result.user.avatarColor : result.author.avatarColor}
            agent={result.type === 'person' ? result.user.isAgent : result.author.isAgent}
            size={22}
          />
        ) : (
          <span className={cn('search-result-icon', `is-${result.type}`)}>
            <ResultTypeIcon type={result.type} />
          </span>
        )}
        <strong className="search-result-title">{renderParts(result.titleParts)}</strong>
        {result.channel && (
          <span className="search-result-channel">
            {channelIcon(result.channel)}
            {result.channel.name}
          </span>
        )}
        <time dateTime={result.createdAt}>{formatShortDate(result.createdAt)}</time>
      </span>
      {result.type !== 'message' && result.type !== 'person' && result.author && (
        <span className="search-result-by">
          {result.type === 'topic' ? 'Tema de foro' : result.type === 'note' ? 'Nota' : 'Lista'} ·{' '}
          {result.author.name}
        </span>
      )}
      {result.snippet && (
        <span className="search-result-text">{renderParts(result.snippetParts)}</span>
      )}
      {result.type === 'message' && result.parentId && (
        <span className="search-result-tag">
          <MessageCircle size={12} aria-hidden="true" />
          Respuesta en hilo
        </span>
      )}
    </button>
  )
}

export function SearchPanel({ boot, seed, onClose, onOpenResult }: SearchPanelProps) {
  const [query, setQuery] = useState(seed?.query ?? '')
  const [typeFilter, setTypeFilter] = useState<'all' | SearchContentType>('all')
  const [channelFilter, setChannelFilter] = useState(seed?.channelId ?? 'all')
  const [authorFilter, setAuthorFilter] = useState('all')
  const [datePreset, setDatePreset] = useState<SearchDatePreset>('any')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rangeError, setRangeError] = useState<string | null>(null)
  const [tookMs, setTookMs] = useState<number | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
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
    setTypeFilter('all')
    setAuthorFilter('all')
    setDatePreset('any')
    setDateFrom('')
    setDateTo('')
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [seed])

  useEffect(() => {
    const text = query.trim()
    if (text.length < 2) {
      setResults([])
      setTookMs(null)
      setError(null)
      setRangeError(null)
      setLoading(false)
      return
    }
    const range = searchDateRange(datePreset, dateFrom, dateTo)
    if (range.error) {
      setRangeError(range.error)
      setError(null)
      setTookMs(null)
      setResults([])
      setLoading(false)
      return
    }
    setRangeError(null)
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
            type: typeFilter === 'all' ? undefined : typeFilter,
            from: range.from,
            to: range.to,
          },
          controller.signal,
        )
        setResults(data.results)
        setTookMs(data.tookMs)
        setActiveIndex(0)
        setLoading(false)
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === 'AbortError') return
        setError(caught instanceof ApiError ? caught.message : 'No se pudo completar la búsqueda.')
        setResults([])
        setLoading(false)
      }
    }, 220)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [
    query,
    typeFilter,
    channelFilter,
    authorFilter,
    datePreset,
    dateFrom,
    dateTo,
    boot.workspace.id,
  ])

  const hasQuery = query.trim().length >= 2
  const filtersActive =
    typeFilter !== 'all' ||
    channelFilter !== 'all' ||
    authorFilter !== 'all' ||
    datePreset !== 'any'
  const groups = useMemo(() => groupSearchResults(results), [results])
  const ordered = useMemo(() => flattenSearchGroups(groups), [groups])
  const indexById = useMemo(
    () => new Map(ordered.map((result, index) => [result.id, index])),
    [ordered],
  )
  const safeActiveIndex =
    ordered.length === 0 ? -1 : Math.min(Math.max(activeIndex, 0), ordered.length - 1)
  const activeId = safeActiveIndex >= 0 ? `search-option-${safeActiveIndex}` : undefined

  useEffect(() => {
    if (safeActiveIndex < 0) return
    const node = document.getElementById(`search-option-${safeActiveIndex}`)
    node?.scrollIntoView({ block: 'nearest' })
  }, [safeActiveIndex])

  const resetFilters = () => {
    setTypeFilter('all')
    setChannelFilter('all')
    setAuthorFilter('all')
    setDatePreset('any')
    setDateFrom('')
    setDateTo('')
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLInputElement && target.type === 'date')
      ) {
        return
      }
      if (ordered.length === 0) return
      event.preventDefault()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setActiveIndex((current) => {
        const base = Math.min(Math.max(current, 0), ordered.length - 1)
        return (base + delta + ordered.length) % ordered.length
      })
      return
    }
    if (event.key === 'Enter' && target === inputRef.current) {
      const result = ordered[safeActiveIndex]
      if (!result) return
      event.preventDefault()
      onOpenResult(result)
    }
  }

  return (
    <aside className="panel search-panel" aria-label="Búsqueda global" onKeyDown={handleKeyDown}>
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>Buscar en Nexo</h2>
          <p>Mensajes, temas, notas, listas y personas</p>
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
            role="combobox"
            aria-expanded={hasQuery && ordered.length > 0}
            aria-controls="search-result-list"
            aria-autocomplete="list"
            aria-activedescendant={activeId}
            aria-label="Buscar en todo Nexo"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Busca mensajes, notas, personas…"
            maxLength={100}
          />
          {loading && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
        </div>
        <div className="search-filters search-filters-global">
          <label>
            <span>Tipo</span>
            <select
              value={typeFilter}
              onChange={(event) => setTypeFilter(event.target.value as 'all' | SearchContentType)}
            >
              {TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Canal</span>
            <select
              value={channelFilter}
              onChange={(event) => setChannelFilter(event.target.value)}
            >
              <option value="all">Todos</option>
              {boot.channels.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.channelType === 'forum' ? item.name : `#${item.name}`}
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
          <label>
            <span>Fecha</span>
            <select
              value={datePreset}
              onChange={(event) => setDatePreset(event.target.value as SearchDatePreset)}
            >
              {DATE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {datePreset === 'range' && (
          <div className="search-date-range">
            <label>
              <span>Desde</span>
              <input
                type="date"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(event) => setDateFrom(event.target.value)}
              />
            </label>
            <label>
              <span>Hasta</span>
              <input
                type="date"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(event) => setDateTo(event.target.value)}
              />
            </label>
          </div>
        )}
        {filtersActive && (
          <div className="search-filter-bar">
            <span>Filtros activos</span>
            <button type="button" className="btn-ghost btn-sm" onClick={resetFilters}>
              Limpiar filtros
            </button>
          </div>
        )}
      </div>

      <div className="panel-scroll search-results">
        {!hasQuery ? (
          <div className="panel-empty">
            <span className="panel-empty-icon">
              <Search size={22} aria-hidden="true" />
            </span>
            <h3>Encuentra cualquier cosa</h3>
            <p>
              Busca a la vez en mensajes, temas de foro, notas, listas y personas. Solo aparecerá
              contenido de canales a los que perteneces.
            </p>
            {query.trim().length === 1 && (
              <p className="search-min-hint">Escribe al menos 2 caracteres para buscar.</p>
            )}
            <div className="search-suggestions">
              {SUGGESTIONS.map((suggestion) => (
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
        ) : rangeError ? (
          <div className="panel-empty">
            <h3>Rango de fechas no válido</h3>
            <p>{rangeError}</p>
          </div>
        ) : error ? (
          <div className="panel-empty">
            <h3>No se pudo buscar</h3>
            <p>{error}</p>
          </div>
        ) : loading && results.length === 0 ? (
          <div className="search-loading">
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
            Buscando en todo Nexo…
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
              <button type="button" className="btn-ghost btn-sm" onClick={resetFilters}>
                Quitar filtros
              </button>
            )}
          </div>
        ) : (
          <>
            <p className="search-meta" role="status" aria-live="polite">
              {ordered.length} {ordered.length === 1 ? 'resultado' : 'resultados'}
              {tookMs !== null && ` · ${tookMs.toLocaleString('es-ES')} ms`}
              <span className="search-meta-hint">
                <kbd>↑</kbd>
                <kbd>↓</kbd> mover · <kbd>Enter</kbd> abrir
              </span>
            </p>
            <div
              className="search-groups"
              id="search-result-list"
              role="listbox"
              aria-label="Resultados de búsqueda"
            >
              {groups.map((group) => (
                // biome-ignore lint/a11y/useSemanticElements: agrupación de resultados con encabezado propio dentro de un listbox
                <div
                  key={group.type}
                  className="search-group"
                  role="group"
                  aria-labelledby={`search-group-${group.type}`}
                >
                  <div className="search-group-head" id={`search-group-${group.type}`}>
                    <span>
                      <ResultTypeIcon type={group.type} />
                      {group.label}
                    </span>
                    <span className="search-group-count">{group.items.length}</span>
                  </div>
                  <div className="search-list">
                    {group.items.map((result) => {
                      const index = indexById.get(result.id) ?? 0
                      return (
                        <SearchResultItem
                          key={result.id}
                          result={result}
                          index={index}
                          active={index === safeActiveIndex}
                          onOpen={() => onOpenResult(result)}
                          onHover={() => setActiveIndex(index)}
                        />
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <footer className="panel-foot-hint search-foot">
        <Search size={13} aria-hidden="true" />
        Resultados agrupados por tipo · Solo ves contenido con acceso
      </footer>
    </aside>
  )
}

export default SearchPanel
