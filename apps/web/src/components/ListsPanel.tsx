import {
  type BootstrapResponse,
  type ChannelSummary,
  LIST_TEMPLATES,
  type ListColumn,
  type ListColumnKind,
  type ListDetail,
  type ListRow,
  type ListRowComment,
  type ListSummary,
  type User,
} from '@nexo/shared'
import {
  ArrowDownUp,
  ArrowLeft,
  CalendarDays,
  Columns3,
  ListChecks,
  LoaderCircle,
  MessageSquare,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, api } from '../api'
import {
  dueState,
  formatListDate,
  LIST_KIND_LABELS,
  LIST_KIND_OPTIONS,
  optionsToInput,
  parseOptionsInput,
} from '../lib/lists'
import { subscribeRealtime } from '../lib/realtime-bus'
import { formatRelativeShort } from '../lib/time'
import { Modal } from './Modal'

interface ListsPanelProps {
  channel: ChannelSummary | null
  me: User
  boot: BootstrapResponse
  initialListId?: string | null
  onClose: () => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo completar la acción. Inténtalo de nuevo.'
}

function CellInput({
  value,
  onCommit,
  placeholder,
  ariaLabel,
}: {
  value: string
  onCommit: (value: string) => void
  placeholder: string
  ariaLabel: string
}) {
  const [local, setLocal] = useState(value)
  const lastRef = useRef(value)
  useEffect(() => {
    if (lastRef.current !== value) {
      lastRef.current = value
      setLocal(value)
    }
  }, [value])
  return (
    <input
      type="text"
      className="list-cell-input"
      value={local}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={(event) => setLocal(event.target.value)}
      onBlur={() => {
        const next = local.trim()
        if (next === value) return
        lastRef.current = next
        onCommit(next)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
    />
  )
}

function TitleInput({
  value,
  onCommit,
  ariaLabel,
  className,
}: {
  value: string
  onCommit: (value: string) => void
  ariaLabel: string
  className?: string
}) {
  const [local, setLocal] = useState(value)
  const lastRef = useRef(value)
  useEffect(() => {
    if (lastRef.current !== value) {
      lastRef.current = value
      setLocal(value)
    }
  }, [value])
  return (
    <input
      type="text"
      className={className}
      value={local}
      aria-label={ariaLabel}
      maxLength={120}
      onChange={(event) => setLocal(event.target.value)}
      onBlur={() => {
        const next = local.trim()
        if (!next) {
          setLocal(value)
          return
        }
        if (next === value) return
        lastRef.current = next
        onCommit(next)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
    />
  )
}

export default function ListsPanel({
  channel,
  me,
  boot,
  initialListId,
  onClose,
  onToast,
}: ListsPanelProps) {
  const [lists, setLists] = useState<ListSummary[]>([])
  const [listsLoading, setListsLoading] = useState(false)
  const [selectedListId, setSelectedListId] = useState<string | null>(initialListId ?? null)
  const [detail, setDetail] = useState<ListDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [debouncedFilter, setDebouncedFilter] = useState('')
  const [sort, setSort] = useState('position')
  const [dir, setDir] = useState<'asc' | 'desc'>('asc')
  const [refreshKey, setRefreshKey] = useState(0)
  const [commentsRowId, setCommentsRowId] = useState<string | null>(null)
  const [comments, setComments] = useState<ListRowComment[]>([])
  const [commentsLoading, setCommentsLoading] = useState(false)
  const [commentText, setCommentText] = useState('')
  const [commentSending, setCommentSending] = useState(false)
  const [columnManagerOpen, setColumnManagerOpen] = useState(false)
  const [newColumnName, setNewColumnName] = useState('')
  const [newColumnKind, setNewColumnKind] = useState<ListColumnKind>('text')
  const [newColumnOptions, setNewColumnOptions] = useState('')
  const [columnBusy, setColumnBusy] = useState(false)
  const [creating, setCreating] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newDescription, setNewDescription] = useState('')
  const [newTemplate, setNewTemplate] = useState('blank')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const channelId = channel?.id ?? null
  const memberNames = useMemo(
    () => new Map(boot.members.map((member) => [member.id, member.name])),
    [boot.members],
  )
  const myRole = boot.members.find((member) => member.id === me.id)?.role ?? 'member'
  const canManage = (list: ListSummary): boolean =>
    list.createdBy?.id === me.id || myRole === 'owner' || myRole === 'admin'

  useEffect(() => {
    if (initialListId) {
      setSelectedListId(initialListId)
      setFilter('')
      setSort('position')
      setDir('asc')
    }
  }, [initialListId])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedFilter(filter), 250)
    return () => window.clearTimeout(timer)
  }, [filter])

  const loadLists = useCallback(async () => {
    if (!channelId) {
      setLists([])
      return
    }
    setListsLoading(true)
    try {
      const data = await api.channelLists(channelId)
      setLists(data.lists)
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setListsLoading(false)
    }
  }, [channelId, onToast])

  const loadDetail = useCallback(
    async (listId: string) => {
      setDetailLoading(true)
      setDetailError(null)
      try {
        const data = await api.list(listId, {
          filter: debouncedFilter,
          sort: sort === 'position' ? undefined : sort,
          dir: sort === 'position' ? undefined : dir,
        })
        setDetail(data)
      } catch (caught) {
        setDetailError(errorMessage(caught))
      } finally {
        setDetailLoading(false)
      }
    },
    [debouncedFilter, dir, sort],
  )

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey fuerza recarga tras eventos en directo
  useEffect(() => {
    if (selectedListId) void loadDetail(selectedListId)
    else void loadLists()
  }, [loadDetail, loadLists, refreshKey, selectedListId])

  useEffect(() => {
    const unsubscribe = subscribeRealtime((event) => {
      if (event.type === 'hello') {
        setRefreshKey((value) => value + 1)
        return
      }
      if (event.type === 'lists.refresh' && event.channelId === channelId) {
        setRefreshKey((value) => value + 1)
      }
    })
    return unsubscribe
  }, [channelId])

  const afterMutation = useCallback(
    (next: ListDetail) => {
      const hasQuery = Boolean(debouncedFilter.trim()) || sort !== 'position' || dir !== 'asc'
      if (hasQuery) void loadDetail(next.list.id)
      else setDetail(next)
      void loadLists()
    },
    [debouncedFilter, dir, loadDetail, loadLists, sort],
  )

  const openList = (listId: string) => {
    setSelectedListId(listId)
    setDetail(null)
    setFilter('')
    setDebouncedFilter('')
    setSort('position')
    setDir('asc')
    setCommentsRowId(null)
    setColumnManagerOpen(false)
    setConfirmDeleteId(null)
  }

  const backToIndex = () => {
    setSelectedListId(null)
    setDetail(null)
    setDetailError(null)
    setCommentsRowId(null)
    setColumnManagerOpen(false)
    setConfirmDeleteId(null)
  }

  const createList = async () => {
    if (!channelId || creating) return
    const title = newTitle.trim()
    if (!title) {
      onToast('Escribe un título para la lista.', 'error')
      return
    }
    setCreating(true)
    try {
      const created = await api.createList(channelId, {
        title,
        description: newDescription.trim() || undefined,
        template: newTemplate,
      })
      setNewTitle('')
      setNewDescription('')
      setNewTemplate('blank')
      setDetail(created)
      setSelectedListId(created.list.id)
      onToast('Lista creada.', 'success')
      void loadLists()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setCreating(false)
    }
  }

  const deleteList = async (listId: string) => {
    if (busy) return
    setBusy(true)
    try {
      await api.deleteList(listId)
      setConfirmDeleteId(null)
      if (selectedListId === listId) backToIndex()
      onToast('Lista eliminada.', 'info')
      void loadLists()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setBusy(false)
    }
  }

  const renameList = async (title: string) => {
    if (!detail) return
    try {
      const next = await api.updateList(detail.list.id, { title })
      afterMutation(next)
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    }
  }

  const addRow = async () => {
    if (!detail || busy) return
    setBusy(true)
    try {
      const next = await api.addListRow(detail.list.id, {})
      afterMutation(next)
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setBusy(false)
    }
  }

  const updateRow = async (
    rowId: string,
    patch: { cells?: Record<string, string>; dueDate?: string | null },
  ) => {
    if (!detail) return
    try {
      const next = await api.updateListRow(detail.list.id, rowId, patch)
      afterMutation(next)
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    }
  }

  const deleteRow = async (rowId: string) => {
    if (!detail) return
    try {
      const next = await api.deleteListRow(detail.list.id, rowId)
      if (commentsRowId === rowId) setCommentsRowId(null)
      afterMutation(next)
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    }
  }

  const addColumn = async () => {
    if (!detail || columnBusy) return
    const name = newColumnName.trim()
    if (!name) {
      onToast('Escribe un nombre para la columna.', 'error')
      return
    }
    setColumnBusy(true)
    try {
      const options =
        newColumnKind === 'status' || newColumnKind === 'tag'
          ? parseOptionsInput(newColumnOptions)
          : undefined
      const next = await api.addListColumn(detail.list.id, {
        name,
        kind: newColumnKind,
        options: options && options.length > 0 ? options : undefined,
      })
      setNewColumnName('')
      setNewColumnOptions('')
      setNewColumnKind('text')
      afterMutation(next)
      onToast('Columna añadida.', 'success')
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setColumnBusy(false)
    }
  }

  const updateColumn = async (columnId: string, patch: { name?: string; options?: string[] }) => {
    if (!detail) return
    try {
      const next = await api.updateListColumn(detail.list.id, columnId, patch)
      afterMutation(next)
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    }
  }

  const deleteColumn = async (columnId: string) => {
    if (!detail) return
    try {
      const next = await api.deleteListColumn(detail.list.id, columnId)
      afterMutation(next)
      onToast('Columna eliminada.', 'info')
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    }
  }

  const toggleComments = async (rowId: string) => {
    if (!detail) return
    if (commentsRowId === rowId) {
      setCommentsRowId(null)
      return
    }
    setCommentsRowId(rowId)
    setComments([])
    setCommentText('')
    setCommentsLoading(true)
    try {
      const data = await api.listRowComments(detail.list.id, rowId)
      setComments(data.comments)
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setCommentsLoading(false)
    }
  }

  const submitComment = async (rowId: string) => {
    if (!detail || commentSending) return
    const content = commentText.trim()
    if (!content) return
    setCommentSending(true)
    try {
      const created = await api.addListRowComment(detail.list.id, rowId, content)
      setComments((previous) => [...previous, created])
      setCommentText('')
      setDetail((previous) =>
        previous
          ? {
              ...previous,
              rows: previous.rows.map((row) =>
                row.id === rowId ? { ...row, commentCount: row.commentCount + 1 } : row,
              ),
            }
          : previous,
      )
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setCommentSending(false)
    }
  }

  const renderCell = (column: ListColumn, row: ListRow) => {
    const value = row.cells[column.id] ?? ''
    if (column.kind === 'person') {
      return (
        <select
          className="list-cell-select"
          value={value}
          aria-label={`${column.name} de la fila`}
          onChange={(event) =>
            void updateRow(row.id, { cells: { [column.id]: event.target.value } })
          }
        >
          <option value="">Sin asignar</option>
          {boot.members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </select>
      )
    }
    if (column.kind === 'date') {
      return (
        <input
          type="date"
          className="list-cell-date"
          value={value}
          aria-label={`${column.name} de la fila`}
          onChange={(event) =>
            void updateRow(row.id, { cells: { [column.id]: event.target.value } })
          }
        />
      )
    }
    if (column.kind === 'status' || column.kind === 'tag') {
      const options = column.options.length > 0 ? column.options : []
      const allOptions = value && !options.includes(value) ? [...options, value] : options
      return (
        <select
          className={`list-cell-select is-${column.kind}`}
          value={value}
          aria-label={`${column.name} de la fila`}
          onChange={(event) =>
            void updateRow(row.id, { cells: { [column.id]: event.target.value } })
          }
        >
          <option value="">—</option>
          {allOptions.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      )
    }
    return (
      <CellInput
        value={value}
        onCommit={(next) => void updateRow(row.id, { cells: { [column.id]: next } })}
        placeholder="Escribe…"
        ariaLabel={`${column.name} de la fila`}
      />
    )
  }

  const renderEditor = () => {
    if (!detail) {
      return (
        <div className="panel-loading">
          {detailLoading ? (
            <>
              <LoaderCircle size={18} className="spin" aria-hidden="true" />
              Abriendo lista…
            </>
          ) : (
            'Lista no disponible.'
          )}
        </div>
      )
    }
    const columns = detail.columns
    const sortOptions = [
      { value: 'position', label: 'Orden manual' },
      { value: 'dueDate', label: 'Vencimiento' },
      { value: 'createdAt', label: 'Creación' },
      ...columns.map((column) => ({ value: column.id, label: column.name })),
    ]
    return (
      <Modal
        title="Lista"
        subtitle={`${channel ? (channel.kind === 'dm' ? channel.name : `#${channel.name}`) : 'canal'} · ${detail.rows.length} de ${detail.totalRows} filas`}
        size="xl"
        onClose={backToIndex}
        footer={
          <>
            {canManage(detail.list) &&
              (confirmDeleteId === detail.list.id ? (
                <>
                  <span className="list-confirm-text">¿Eliminar esta lista y todas sus filas?</span>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => setConfirmDeleteId(null)}
                    disabled={busy}
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    onClick={() => void deleteList(detail.list.id)}
                    disabled={busy}
                  >
                    Sí, eliminar
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn-ghost list-delete-btn"
                  onClick={() => setConfirmDeleteId(detail.list.id)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  Eliminar lista
                </button>
              ))}
            <button type="button" className="btn-primary" onClick={backToIndex}>
              Cerrar
            </button>
          </>
        }
      >
        <div className="list-editor">
          <div className="list-editor-top">
            <TitleInput
              value={detail.list.title}
              onCommit={(value) => void renameList(value)}
              ariaLabel="Título de la lista"
              className="list-title-input"
            />
            <div className="list-editor-tools">
              <div className="list-filter">
                <input
                  type="search"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  placeholder="Filtrar filas…"
                  aria-label="Filtrar filas"
                />
              </div>
              <label className="list-sort">
                <ArrowDownUp size={14} aria-hidden="true" />
                <select
                  value={sort}
                  onChange={(event) => setSort(event.target.value)}
                  aria-label="Ordenar por"
                >
                  {sortOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setDir((current) => (current === 'asc' ? 'desc' : 'asc'))}
                aria-label={dir === 'asc' ? 'Orden ascendente' : 'Orden descendente'}
                title={dir === 'asc' ? 'Ascendente' : 'Descendente'}
              >
                {dir === 'asc' ? '↑' : '↓'}
              </button>
              <button
                type="button"
                className={`btn-ghost btn-sm ${columnManagerOpen ? 'is-active' : ''}`}
                onClick={() => setColumnManagerOpen((current) => !current)}
                aria-expanded={columnManagerOpen}
              >
                <Columns3 size={14} aria-hidden="true" />
                Columnas
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => void addRow()}
                disabled={busy}
              >
                <Plus size={14} aria-hidden="true" />
                Nueva fila
              </button>
            </div>
          </div>

          {columnManagerOpen && (
            <div className="list-column-manager">
              <div className="list-column-list">
                {columns.map((column) => (
                  <div className="list-column-row" key={column.id}>
                    <TitleInput
                      value={column.name}
                      onCommit={(value) => void updateColumn(column.id, { name: value })}
                      ariaLabel={`Nombre de la columna ${column.name}`}
                      className="list-column-name"
                    />
                    <span className="list-kind-badge">{LIST_KIND_LABELS[column.kind]}</span>
                    {(column.kind === 'status' || column.kind === 'tag') && (
                      <TitleInput
                        value={optionsToInput(column.options)}
                        onCommit={(value) =>
                          void updateColumn(column.id, { options: parseOptionsInput(value) })
                        }
                        ariaLabel={`Opciones de ${column.name}`}
                        className="list-column-options"
                      />
                    )}
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => void deleteColumn(column.id)}
                      aria-label={`Eliminar columna ${column.name}`}
                      title="Eliminar columna"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
              <div className="list-column-add">
                <input
                  type="text"
                  value={newColumnName}
                  onChange={(event) => setNewColumnName(event.target.value)}
                  placeholder="Nueva columna"
                  aria-label="Nombre de la nueva columna"
                  maxLength={120}
                />
                <select
                  value={newColumnKind}
                  onChange={(event) => setNewColumnKind(event.target.value as ListColumnKind)}
                  aria-label="Tipo de la nueva columna"
                >
                  {LIST_KIND_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                {(newColumnKind === 'status' || newColumnKind === 'tag') && (
                  <input
                    type="text"
                    value={newColumnOptions}
                    onChange={(event) => setNewColumnOptions(event.target.value)}
                    placeholder="Opciones separadas por comas"
                    aria-label="Opciones de la nueva columna"
                  />
                )}
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => void addColumn()}
                  disabled={columnBusy}
                >
                  <Plus size={14} aria-hidden="true" />
                  Añadir columna
                </button>
              </div>
            </div>
          )}

          <div className="list-table-wrap">
            {detailLoading && <div className="list-loading-bar">Actualizando…</div>}
            <table className="list-table">
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column.id}>
                      <span>{column.name}</span>
                      <em>{LIST_KIND_LABELS[column.kind]}</em>
                    </th>
                  ))}
                  <th className="list-th-due">
                    <span>
                      <CalendarDays size={13} aria-hidden="true" /> Vencimiento
                    </span>
                  </th>
                  <th className="list-th-actions">
                    <span className="visually-hidden">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {detail.rows.length === 0 ? (
                  <tr>
                    <td className="list-empty-cell" colSpan={columns.length + 2}>
                      {detail.filtered
                        ? 'Ninguna fila coincide con el filtro.'
                        : 'Todavía no hay filas. Crea la primera con «Nueva fila».'}
                    </td>
                  </tr>
                ) : (
                  detail.rows.map((row) => {
                    const state = dueState(row.dueDate)
                    const commentsOpen = commentsRowId === row.id
                    return (
                      <Fragment key={row.id}>
                        <tr className={state === 'overdue' ? 'is-overdue' : undefined}>
                          {columns.map((column) => (
                            <td key={column.id}>{renderCell(column, row)}</td>
                          ))}
                          <td>
                            <div className={`list-due is-${state}`}>
                              <input
                                type="date"
                                value={row.dueDate ?? ''}
                                aria-label="Fecha de vencimiento"
                                onChange={(event) =>
                                  void updateRow(row.id, {
                                    dueDate: event.target.value || null,
                                  })
                                }
                              />
                              {row.dueDate && (
                                <span title={formatListDate(row.dueDate)}>
                                  {state === 'overdue'
                                    ? 'Vencida'
                                    : state === 'today'
                                      ? 'Hoy'
                                      : state === 'soon'
                                        ? 'Mañana'
                                        : formatListDate(row.dueDate)}
                                </span>
                              )}
                            </div>
                          </td>
                          <td>
                            <div className="list-row-actions">
                              <button
                                type="button"
                                className={`icon-btn ${commentsOpen ? 'is-active' : ''}`}
                                onClick={() => void toggleComments(row.id)}
                                aria-label={`Comentarios de la fila (${row.commentCount})`}
                                title="Comentarios"
                                aria-expanded={commentsOpen}
                              >
                                <MessageSquare size={14} />
                                {row.commentCount > 0 && <span>{row.commentCount}</span>}
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                onClick={() => void deleteRow(row.id)}
                                aria-label="Eliminar fila"
                                title="Eliminar fila"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                        {commentsOpen && (
                          <tr className="list-comments-row">
                            <td colSpan={columns.length + 2}>
                              <div className="list-comments">
                                {commentsLoading ? (
                                  <span className="list-comments-empty">Cargando comentarios…</span>
                                ) : comments.length === 0 ? (
                                  <span className="list-comments-empty">
                                    Sin comentarios todavía.
                                  </span>
                                ) : (
                                  <ul className="list-comment-list">
                                    {comments.map((comment) => (
                                      <li key={comment.id}>
                                        <strong>{comment.author.name}</strong>
                                        <span>{comment.content}</span>
                                        <em>{formatRelativeShort(comment.createdAt)}</em>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                                <div className="list-comment-form">
                                  <input
                                    type="text"
                                    value={commentText}
                                    onChange={(event) => setCommentText(event.target.value)}
                                    placeholder="Escribe un comentario…"
                                    aria-label="Nuevo comentario"
                                    maxLength={1000}
                                    onKeyDown={(event) => {
                                      if (event.key === 'Enter') {
                                        event.preventDefault()
                                        void submitComment(row.id)
                                      }
                                    }}
                                  />
                                  <button
                                    type="button"
                                    className="btn-primary btn-sm"
                                    onClick={() => void submitComment(row.id)}
                                    disabled={commentSending || !commentText.trim()}
                                  >
                                    {commentSending ? (
                                      <LoaderCircle size={13} className="spin" aria-hidden="true" />
                                    ) : (
                                      <Send size={13} aria-hidden="true" />
                                    )}
                                    Enviar
                                  </button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
          {detail.filtered && (
            <p className="list-filter-note">
              Mostrando {detail.rows.length} de {detail.totalRows} filas ·{' '}
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setFilter('')
                  setDebouncedFilter('')
                  setSort('position')
                  setDir('asc')
                }}
              >
                Quitar filtros y orden
              </button>
            </p>
          )}
        </div>
      </Modal>
    )
  }

  return (
    <aside className="panel lists-panel" aria-label="Listas del canal">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>
            <ListChecks size={18} aria-hidden="true" />
            Listas
            {lists.length > 0 && <span className="panel-count">{lists.length}</span>}
          </h2>
          <p>{channel ? (channel.kind === 'dm' ? channel.name : `#${channel.name}`) : 'Canal'}</p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar listas">
          <X size={18} />
        </button>
      </header>

      {selectedListId ? (
        detailError ? (
          <div className="panel-empty">
            <span className="panel-empty-icon">
              <ListChecks size={24} aria-hidden="true" />
            </span>
            <h3>No se pudo abrir la lista</h3>
            <p>{detailError}</p>
            <button type="button" className="btn-secondary btn-sm" onClick={backToIndex}>
              <ArrowLeft size={14} aria-hidden="true" />
              Volver a las listas
            </button>
          </div>
        ) : (
          renderEditor()
        )
      ) : (
        <div className="panel-scroll lists-index">
          {!channel ? (
            <div className="panel-empty">
              <span className="panel-empty-icon">
                <ListChecks size={24} aria-hidden="true" />
              </span>
              <h3>Elige un canal</h3>
              <p>Abre un canal o un mensaje directo para ver y crear sus listas.</p>
            </div>
          ) : (
            <>
              <div className="list-create-card">
                <h3>Nueva lista</h3>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(event) => setNewTitle(event.target.value)}
                  placeholder="Título de la lista"
                  aria-label="Título de la nueva lista"
                  maxLength={120}
                />
                <input
                  type="text"
                  value={newDescription}
                  onChange={(event) => setNewDescription(event.target.value)}
                  placeholder="Descripción (opcional)"
                  aria-label="Descripción de la nueva lista"
                  maxLength={500}
                />
                <select
                  value={newTemplate}
                  onChange={(event) => setNewTemplate(event.target.value)}
                  aria-label="Plantilla de la lista"
                >
                  {LIST_TEMPLATES.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name}
                    </option>
                  ))}
                </select>
                <p className="list-template-hint">
                  {LIST_TEMPLATES.find((template) => template.id === newTemplate)?.description}
                </p>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() => void createList()}
                  disabled={creating || !newTitle.trim()}
                >
                  {creating ? (
                    <LoaderCircle size={14} className="spin" aria-hidden="true" />
                  ) : (
                    <Plus size={14} aria-hidden="true" />
                  )}
                  Crear lista
                </button>
              </div>

              {listsLoading && lists.length === 0 ? (
                <div className="panel-loading">
                  <LoaderCircle size={18} className="spin" aria-hidden="true" />
                  Cargando listas…
                </div>
              ) : lists.length === 0 ? (
                <div className="panel-empty lists-empty">
                  <span className="panel-empty-icon">
                    <ListChecks size={24} aria-hidden="true" />
                  </span>
                  <h3>Aún no hay listas</h3>
                  <p>
                    Crea una tarea, un proyecto o una lista en blanco. Puedes insertarla en
                    cualquier mensaje del canal.
                  </p>
                </div>
              ) : (
                <ul className="lists-cards">
                  {lists.map((list) => (
                    <li key={list.id} className="list-card">
                      <button
                        type="button"
                        className="list-card-main"
                        onClick={() => openList(list.id)}
                      >
                        <span className="list-card-icon">
                          <ListChecks size={17} aria-hidden="true" />
                        </span>
                        <span className="list-card-body">
                          <strong>{list.title}</strong>
                          {list.description && <em>{list.description}</em>}
                          <span className="list-card-meta">
                            {list.rowCount} {list.rowCount === 1 ? 'fila' : 'filas'} ·{' '}
                            {list.columnCount} {list.columnCount === 1 ? 'columna' : 'columnas'} ·{' '}
                            {formatRelativeShort(list.updatedAt)}
                          </span>
                        </span>
                      </button>
                      {canManage(list) && (
                        <button
                          type="button"
                          className="icon-btn list-card-delete"
                          onClick={() => {
                            if (confirmDeleteId === list.id) void deleteList(list.id)
                            else setConfirmDeleteId(list.id)
                          }}
                          aria-label={
                            confirmDeleteId === list.id
                              ? `Confirmar eliminar ${list.title}`
                              : `Eliminar ${list.title}`
                          }
                          title={
                            confirmDeleteId === list.id
                              ? 'Pulsa otra vez para confirmar'
                              : 'Eliminar lista'
                          }
                        >
                          {confirmDeleteId === list.id ? (
                            <span className="list-confirm-mini">¿Seguro?</span>
                          ) : (
                            <Trash2 size={14} />
                          )}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </aside>
  )
}
