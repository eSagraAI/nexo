import type {
  BootstrapResponse,
  ChannelSummary,
  ClientNoteOp,
  ClientRealtimeEvent,
  Note,
  NoteBlock,
  NoteBlockType,
  NotePresence,
  NoteVersion,
  NoteVersionSummary,
  ServerNoteOp,
  User,
} from '@nexo/shared'
import {
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Eye,
  FileText,
  History,
  ImagePlus,
  LoaderCircle,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react'
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ApiError, api } from '../api'
import {
  applyServerOp,
  blockPlaceholder,
  blockTypeLabel,
  createNoteBlock,
  NOTE_BLOCK_OPTIONS,
  noteWordCount,
} from '../lib/notes'
import { publicUrl } from '../lib/public-url'
import { subscribeRealtime } from '../lib/realtime-bus'
import { formatFullDate, formatRelativeShort } from '../lib/time'
import { Avatar } from './Avatar'

interface NotePanelProps {
  noteId?: string | null
  scopeType?: 'channel' | 'topic'
  scopeId?: string
  channel: ChannelSummary | null
  me: User
  boot: BootstrapResponse
  sendRealtime: (event: ClientRealtimeEvent) => void
  onClose: () => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

const TEXT_BLOCK_TYPES: NoteBlockType[] = [
  'heading1',
  'heading2',
  'paragraph',
  'todo',
  'bullet',
  'numbered',
  'quote',
  'code',
]

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo completar la acción. Inténtalo de nuevo.'
}

function RemoteCaret({ presence, text }: { presence: NotePresence; text: string }) {
  const markerRef = useRef<HTMLSpanElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; height: number } | null>(null)
  const offset = Math.max(0, Math.min(presence.cursor?.offset ?? 0, text.length))

  // biome-ignore lint/correctness/useExhaustiveDependencies: se vuelve a medir cuando cambia el texto o el cursor
  useLayoutEffect(() => {
    const marker = markerRef.current
    if (!marker) return
    setPos({
      left: marker.offsetLeft,
      top: marker.offsetTop,
      height: marker.offsetHeight || 20,
    })
  }, [text, offset])

  return (
    <span className="note-caret-layer" aria-hidden="true">
      <span className="note-mirror">
        {text.slice(0, offset)}
        <span ref={markerRef}>|</span>
      </span>
      {pos && (
        <span
          className="note-caret"
          style={{
            left: pos.left,
            top: pos.top,
            height: pos.height,
            background: presence.avatarColor,
          }}
        >
          <em style={{ background: presence.avatarColor }}>{presence.name}</em>
        </span>
      )}
    </span>
  )
}

interface NoteTextAreaProps {
  block: NoteBlock
  value: string
  className?: string
  placeholder: string
  textareaRefs: { current: Map<string, HTMLTextAreaElement> }
  onChange: (value: string) => void
  onFocus: (blockId: string, offset: number) => void
  onBlur: () => void
  onCursor: (blockId: string, offset: number) => void
}

function NoteTextArea({
  block,
  value,
  className,
  placeholder,
  textareaRefs,
  onChange,
  onFocus,
  onBlur,
  onCursor,
}: NoteTextAreaProps) {
  const ref = useRef<HTMLTextAreaElement | null>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: el alto se recalcula cuando cambia el texto
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, 520)}px`
  }, [value])

  return (
    <textarea
      ref={(element) => {
        ref.current = element
        if (element) textareaRefs.current.set(block.id, element)
        else textareaRefs.current.delete(block.id)
      }}
      className={className}
      data-block-id={block.id}
      value={value}
      rows={1}
      placeholder={placeholder}
      spellCheck={block.type !== 'code'}
      aria-label={`${blockTypeLabel(block.type)}: ${placeholder}`}
      onChange={(event) => onChange(event.target.value)}
      onFocus={(event) => onFocus(block.id, event.target.selectionStart ?? 0)}
      onBlur={onBlur}
      onClick={(event) => onCursor(block.id, event.currentTarget.selectionStart ?? 0)}
      onKeyUp={(event) => onCursor(block.id, event.currentTarget.selectionStart ?? 0)}
      onSelect={(event) => onCursor(block.id, event.currentTarget.selectionStart ?? 0)}
    />
  )
}

interface CommitInputProps {
  value: string
  onCommit: (value: string) => void
  placeholder?: string
  ariaLabel: string
  className?: string
  type?: 'text' | 'url'
}

function CommitInput({
  value,
  onCommit,
  placeholder,
  ariaLabel,
  className,
  type = 'text',
}: CommitInputProps) {
  const [local, setLocal] = useState(value)
  const lastValueRef = useRef(value)

  // biome-ignore lint/correctness/useExhaustiveDependencies: sincroniza el valor local cuando llega un cambio remoto
  useEffect(() => {
    if (lastValueRef.current !== value) {
      lastValueRef.current = value
      setLocal(value)
    }
  }, [value])

  const commit = () => {
    const next = local.trim()
    if (next === value) return
    lastValueRef.current = next
    onCommit(next)
  }

  return (
    <input
      type={type}
      className={className}
      value={local}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={(event) => setLocal(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
    />
  )
}

function NoteBlockPreview({ block }: { block: NoteBlock }) {
  if (block.type === 'heading1') return <h3>{block.text || '—'}</h3>
  if (block.type === 'heading2') return <h4>{block.text || '—'}</h4>
  if (block.type === 'todo') {
    return (
      <p className="note-preview-todo">
        <span aria-hidden="true">{block.checked ? '☑' : '☐'}</span> {block.text || '—'}
      </p>
    )
  }
  if (block.type === 'bullet') return <p>• {block.text || '—'}</p>
  if (block.type === 'numbered') return <p>1. {block.text || '—'}</p>
  if (block.type === 'quote') return <blockquote>{block.text || '—'}</blockquote>
  if (block.type === 'code') return <pre className="note-preview-code">{block.text}</pre>
  if (block.type === 'image') {
    return (
      <figure className="note-preview-image">
        {block.url && <img src={block.url} alt={block.text || 'Imagen de la nota'} />}
        {block.text && <figcaption>{block.text}</figcaption>}
      </figure>
    )
  }
  if (block.type === 'link') {
    return (
      <p>
        {block.url ? (
          <a href={block.url} target="_blank" rel="noreferrer noopener">
            {block.text || block.url}
          </a>
        ) : (
          block.text || '—'
        )}
      </p>
    )
  }
  if (block.type === 'table') {
    const rows = block.rows ?? []
    return (
      <table className="note-preview-table">
        <tbody>
          {rows.map((row, rowIndex) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: la vista previa no reordena filas
            <tr key={rowIndex}>
              {row.map((cell, cellIndex) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: la vista previa no reordena celdas
                <td key={cellIndex}>{cell || '—'}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    )
  }
  return <p>{block.text || '—'}</p>
}

export default function NotePanel({
  noteId,
  scopeType,
  scopeId,
  channel,
  me,
  boot,
  sendRealtime,
  onClose,
  onToast,
}: NotePanelProps) {
  const [note, setNote] = useState<Note | null>(null)
  const [blocks, setBlocks] = useState<NoteBlock[]>([])
  const [title, setTitle] = useState('')
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [presences, setPresences] = useState<Record<string, NotePresence>>({})
  const [historyOpen, setHistoryOpen] = useState(false)
  const [versions, setVersions] = useState<NoteVersionSummary[]>([])
  const [versionsLoading, setVersionsLoading] = useState(false)
  const [previewVersion, setPreviewVersion] = useState<NoteVersion | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [savingVersion, setSavingVersion] = useState(false)
  const [uploadingBlockId, setUploadingBlockId] = useState<string | null>(null)

  const noteIdRef = useRef<string | null>(null)
  const blocksRef = useRef<NoteBlock[]>([])
  const serverTextsRef = useRef<Map<string, string>>(new Map())
  const textareaRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map())
  const historyOpenRef = useRef(false)
  const presenceTimerRef = useRef<number | null>(null)
  const pendingPresenceRef = useRef<{
    cursor: { blockId: string; offset: number } | null
    editing: boolean
  } | null>(null)
  const lastPresenceSentRef = useRef(0)

  historyOpenRef.current = historyOpen

  const scopeKey = noteId ? `id:${noteId}` : scopeType && scopeId ? `${scopeType}:${scopeId}` : ''

  const loadNote = useCallback(
    async (options: { silent?: boolean } = {}) => {
      if (!options.silent) {
        setLoading(true)
        setError(null)
        setNote(null)
        setBlocks([])
        setPresences({})
        setHistoryOpen(false)
        setPreviewVersion(null)
      }
      try {
        let loaded: Note | null = null
        if (noteId) loaded = await api.note(noteId)
        else if (scopeType && scopeId) loaded = (await api.noteForScope(scopeType, scopeId)).note
        if (loaded) {
          noteIdRef.current = loaded.id
          blocksRef.current = loaded.document.blocks
          serverTextsRef.current = new Map(
            loaded.document.blocks.map((block) => [block.id, block.text]),
          )
          setNote(loaded)
          setBlocks(loaded.document.blocks)
          setTitle(loaded.title)
        } else {
          noteIdRef.current = null
          setNote(null)
          setBlocks([])
          setTitle('')
        }
      } catch (caught) {
        if (!options.silent) setError(errorMessage(caught))
      } finally {
        if (!options.silent) setLoading(false)
      }
    },
    [noteId, scopeId, scopeType],
  )

  // biome-ignore lint/correctness/useExhaustiveDependencies: recarga cuando cambia el ámbito de la nota
  useEffect(() => {
    void loadNote()
  }, [scopeKey])

  const applyLoadedNote = useCallback((loaded: Note) => {
    noteIdRef.current = loaded.id
    blocksRef.current = loaded.document.blocks
    serverTextsRef.current = new Map(loaded.document.blocks.map((block) => [block.id, block.text]))
    setNote(loaded)
    setBlocks(loaded.document.blocks)
    setTitle(loaded.title)
  }, [])

  // Unirse a la sala de la nota y salir al cerrar o cambiar.
  useEffect(() => {
    const id = note?.id
    if (!id) return
    sendRealtime({ type: 'note.join', noteId: id })
    return () => {
      sendRealtime({ type: 'note.leave', noteId: id })
    }
  }, [note?.id, sendRealtime])

  const refreshVersions = useCallback(async (id?: string) => {
    const target = id ?? noteIdRef.current
    if (!target) return
    setVersionsLoading(true)
    try {
      const data = await api.noteVersions(target)
      if (noteIdRef.current === target) setVersions(data.versions)
    } catch {
      // El historial se reintenta al abrirse.
    } finally {
      setVersionsLoading(false)
    }
  }, [])

  // Eventos en directo de la nota.
  useEffect(() => {
    const unsubscribe = subscribeRealtime((event) => {
      const currentId = noteIdRef.current
      if (event.type === 'hello') {
        if (currentId) sendRealtime({ type: 'note.join', noteId: currentId })
        return
      }
      if (!currentId) return
      if (event.type === 'note.sync' && event.note.id === currentId) {
        applyLoadedNote(event.note)
        return
      }
      if (event.type === 'note.replaced' && event.note.id === currentId) {
        applyLoadedNote(event.note)
        return
      }
      if (event.type === 'note.op' && event.noteId === currentId) {
        const op: ServerNoteOp = event.op
        if (op.type === 'edit') serverTextsRef.current.set(op.blockId, op.text)
        else if (op.type === 'set') serverTextsRef.current.set(op.block.id, op.block.text)
        else if (op.type === 'insert') serverTextsRef.current.set(op.block.id, op.block.text)
        else if (op.type === 'delete') serverTextsRef.current.delete(op.blockId)
        const currentDoc = { blocks: blocksRef.current }
        const nextDoc = applyServerOp(currentDoc, op)
        if (nextDoc !== currentDoc) {
          blocksRef.current = nextDoc.blocks
          setBlocks(nextDoc.blocks)
        }
        if (op.type === 'edit') {
          const active = document.activeElement
          if (active instanceof HTMLTextAreaElement && active.dataset.blockId === op.blockId) {
            const position = active.selectionStart ?? 0
            requestAnimationFrame(() => {
              const element = textareaRefs.current.get(op.blockId)
              if (!element) return
              const nextPosition = Math.min(position, element.value.length)
              element.setSelectionRange(nextPosition, nextPosition)
            })
          }
        }
        return
      }
      if (event.type === 'note.presence' && event.presence.noteId === currentId) {
        const presence = event.presence
        setPresences((previous) => {
          const next = { ...previous }
          if (!presence.active) delete next[presence.userId]
          else next[presence.userId] = presence
          return next
        })
        return
      }
      if (event.type === 'note.version' && event.noteId === currentId) {
        setNote((previous) =>
          previous
            ? {
                ...previous,
                version: event.version,
                updatedAt: event.updatedAt,
                updatedBy: event.updatedBy,
              }
            : previous,
        )
        if (historyOpenRef.current) void refreshVersions(currentId)
      }
    })
    return unsubscribe
  }, [applyLoadedNote, refreshVersions, sendRealtime])

  const flushPresence = useCallback(() => {
    const id = noteIdRef.current
    const pending = pendingPresenceRef.current
    if (!id || !pending) return
    pendingPresenceRef.current = null
    lastPresenceSentRef.current = Date.now()
    sendRealtime({
      type: 'note.presence',
      noteId: id,
      cursor: pending.cursor,
      editing: pending.editing,
    })
  }, [sendRealtime])

  const queuePresence = useCallback(
    (cursor: { blockId: string; offset: number } | null, editing: boolean) => {
      pendingPresenceRef.current = { cursor, editing }
      const elapsed = Date.now() - lastPresenceSentRef.current
      if (elapsed >= 90) {
        if (presenceTimerRef.current) {
          window.clearTimeout(presenceTimerRef.current)
          presenceTimerRef.current = null
        }
        flushPresence()
        return
      }
      if (presenceTimerRef.current) return
      presenceTimerRef.current = window.setTimeout(() => {
        presenceTimerRef.current = null
        flushPresence()
      }, 90 - elapsed)
    },
    [flushPresence],
  )

  useEffect(() => {
    return () => {
      if (presenceTimerRef.current) window.clearTimeout(presenceTimerRef.current)
    }
  }, [])

  const sendOp = useCallback(
    (op: ClientNoteOp) => {
      const id = noteIdRef.current
      if (!id) return
      sendRealtime({ type: 'note.op', noteId: id, op })
    },
    [sendRealtime],
  )

  const handleTextChange = useCallback(
    (block: NoteBlock, value: string) => {
      const baseText = serverTextsRef.current.get(block.id) ?? block.text
      const nextBlocks = blocksRef.current.map((candidate) =>
        candidate.id === block.id ? { ...candidate, text: value } : candidate,
      )
      blocksRef.current = nextBlocks
      setBlocks(nextBlocks)
      sendOp({ type: 'edit', blockId: block.id, baseText, text: value })
      queuePresence({ blockId: block.id, offset: value.length }, true)
    },
    [queuePresence, sendOp],
  )

  const sendSet = useCallback(
    (nextBlock: NoteBlock) => {
      const nextBlocks = blocksRef.current.map((candidate) =>
        candidate.id === nextBlock.id ? nextBlock : candidate,
      )
      blocksRef.current = nextBlocks
      setBlocks(nextBlocks)
      serverTextsRef.current.set(nextBlock.id, nextBlock.text)
      sendOp({ type: 'set', block: nextBlock })
    },
    [sendOp],
  )

  const handleTypeChange = useCallback(
    (block: NoteBlock, type: NoteBlockType) => {
      const next: NoteBlock = { id: block.id, type, text: block.text }
      if (type === 'todo') next.checked = block.checked ?? false
      if (type === 'image' || type === 'link') next.url = block.url ?? ''
      if (type === 'table') {
        next.rows =
          block.rows && block.rows.length > 0
            ? block.rows
            : [
                ['', ''],
                ['', ''],
              ]
      }
      sendSet(next)
    },
    [sendSet],
  )

  const handleAddBlock = useCallback(
    (afterId: string | null, type: NoteBlockType = 'paragraph') => {
      const block = createNoteBlock(type)
      const current = blocksRef.current
      const next = [...current]
      if (afterId) {
        const index = next.findIndex((candidate) => candidate.id === afterId)
        if (index === -1) next.push(block)
        else next.splice(index + 1, 0, block)
      } else {
        next.push(block)
      }
      blocksRef.current = next
      serverTextsRef.current.set(block.id, block.text)
      setBlocks(next)
      sendOp({ type: 'insert', afterId, block })
      window.setTimeout(() => {
        textareaRefs.current.get(block.id)?.focus()
      }, 30)
    },
    [sendOp],
  )

  const handleDeleteBlock = useCallback(
    (blockId: string) => {
      if (blocksRef.current.length <= 1) {
        onToast('La nota necesita al menos un bloque.', 'error')
        return
      }
      const next = blocksRef.current.filter((block) => block.id !== blockId)
      blocksRef.current = next
      serverTextsRef.current.delete(blockId)
      setBlocks(next)
      sendOp({ type: 'delete', blockId })
    },
    [onToast, sendOp],
  )

  const handleTitleBlur = useCallback(async () => {
    const current = note
    if (!current) return
    const nextTitle = title.trim()
    if (!nextTitle) {
      setTitle(current.title)
      return
    }
    if (nextTitle === current.title) return
    try {
      const updated = await api.updateNote(current.id, { title: nextTitle })
      applyLoadedNote(updated)
    } catch (caught) {
      setTitle(current.title)
      onToast(errorMessage(caught), 'error')
    }
  }, [applyLoadedNote, note, onToast, title])

  const createNote = useCallback(async () => {
    const targetScope = scopeType ?? 'channel'
    const targetId = scopeId ?? channel?.id
    if (!targetId) return
    setCreating(true)
    try {
      const { note: created } = await api.createNote({
        scopeType: targetScope,
        scopeId: targetId,
      })
      applyLoadedNote(created)
      onToast('Nota creada. Ya puedes editarla con tu equipo.', 'success')
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setCreating(false)
    }
  }, [applyLoadedNote, channel?.id, onToast, scopeId, scopeType])

  const saveVersion = useCallback(async () => {
    const id = noteIdRef.current
    if (!id || savingVersion) return
    setSavingVersion(true)
    try {
      const { version } = await api.saveNoteVersion(id)
      setNote((previous) => (previous ? { ...previous, version: version.version } : previous))
      if (historyOpenRef.current) await refreshVersions(id)
      onToast(`Versión ${version.version} guardada.`, 'success')
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setSavingVersion(false)
    }
  }, [onToast, refreshVersions, savingVersion])

  const toggleHistory = useCallback(() => {
    const next = !historyOpenRef.current
    historyOpenRef.current = next
    setHistoryOpen(next)
    setPreviewVersion(null)
    if (next) void refreshVersions()
  }, [refreshVersions])

  const viewVersion = useCallback(
    async (version: number) => {
      const id = noteIdRef.current
      if (!id) return
      setPreviewLoading(true)
      try {
        const data = await api.noteVersion(id, version)
        setPreviewVersion(data)
      } catch (caught) {
        onToast(errorMessage(caught), 'error')
      } finally {
        setPreviewLoading(false)
      }
    },
    [onToast],
  )

  const restoreVersion = useCallback(
    async (version: number) => {
      const id = noteIdRef.current
      if (!id || restoring) return
      setRestoring(true)
      try {
        const restored = await api.restoreNoteVersion(id, version)
        applyLoadedNote(restored)
        setPreviewVersion(null)
        await refreshVersions(id)
        onToast(`Versión ${version} restaurada como versión ${restored.version}.`, 'success')
      } catch (caught) {
        onToast(errorMessage(caught), 'error')
      } finally {
        setRestoring(false)
      }
    },
    [applyLoadedNote, onToast, refreshVersions, restoring],
  )

  const copyLink = useCallback(async () => {
    const id = noteIdRef.current
    if (!id) return
    try {
      await navigator.clipboard.writeText(publicUrl(`/notes/${id}`))
      onToast('Enlace de la nota copiado.', 'success')
    } catch {
      onToast('No se pudo copiar el enlace.', 'error')
    }
  }, [onToast])

  const uploadImage = useCallback(
    async (block: NoteBlock, file: File) => {
      setUploadingBlockId(block.id)
      try {
        const attachment = await api.uploadFile(boot.workspace.id, file)
        sendSet({ ...block, url: attachment.url })
        onToast('Imagen insertada en la nota.', 'success')
      } catch (caught) {
        onToast(errorMessage(caught), 'error')
      } finally {
        setUploadingBlockId(null)
      }
    },
    [boot.workspace.id, onToast, sendSet],
  )

  const others = useMemo(
    () =>
      Object.values(presences).filter((presence) => presence.active && presence.userId !== me.id),
    [me.id, presences],
  )
  const editingNames = others
    .filter((presence) => presence.editing)
    .map((presence) => presence.name.trim().split(/\s+/)[0] ?? presence.name)
  const wordCount = useMemo(() => noteWordCount({ blocks }), [blocks])

  const scopeLabel = useMemo(() => {
    if (scopeType === 'topic') return 'Nota del tema'
    if (channel?.kind === 'dm') return `Nota con ${channel.name}`
    if (channel) return `Nota de #${channel.name}`
    return 'Nota compartida'
  }, [channel, scopeType])

  const renderBlockBody = (block: NoteBlock, index: number) => {
    const remoteHere = others.filter((presence) => presence.cursor?.blockId === block.id)
    if (TEXT_BLOCK_TYPES.includes(block.type)) {
      const textarea = (
        <NoteTextArea
          block={block}
          value={block.text}
          className={`note-input note-input-${block.type}`}
          placeholder={blockPlaceholder(block.type)}
          textareaRefs={textareaRefs}
          onChange={(value) => handleTextChange(block, value)}
          onFocus={(blockId, offset) => queuePresence({ blockId, offset }, true)}
          onBlur={() => queuePresence(null, false)}
          onCursor={(blockId, offset) => queuePresence({ blockId, offset }, true)}
        />
      )
      return (
        <div className={`note-block-field is-${block.type}`}>
          {block.type === 'todo' && (
            <input
              type="checkbox"
              className="note-todo-check"
              checked={Boolean(block.checked)}
              onChange={(event) => sendSet({ ...block, checked: event.target.checked })}
              aria-label="Marcar tarea"
            />
          )}
          {(block.type === 'bullet' || block.type === 'numbered') && (
            <span className="note-list-marker" aria-hidden="true">
              {block.type === 'bullet' ? '•' : `${index + 1}.`}
            </span>
          )}
          <div className="note-field-wrap">
            {textarea}
            {remoteHere
              .filter((presence) => presence.cursor)
              .map((presence) => (
                <RemoteCaret key={presence.userId} presence={presence} text={block.text} />
              ))}
          </div>
        </div>
      )
    }
    if (block.type === 'image') {
      return (
        <div className="note-block-field is-image">
          <div className="note-image-controls">
            <CommitInput
              value={block.url ?? ''}
              onCommit={(value) => sendSet({ ...block, url: value })}
              placeholder="URL de la imagen o sube un archivo"
              ariaLabel="URL de la imagen"
              className="note-input note-url-input"
              type="url"
            />
            <label className="btn-ghost btn-sm note-upload-btn">
              {uploadingBlockId === block.id ? (
                <LoaderCircle size={14} className="spin" aria-hidden="true" />
              ) : (
                <ImagePlus size={14} aria-hidden="true" />
              )}
              Subir imagen
              <input
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                className="visually-hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) void uploadImage(block, file)
                  event.target.value = ''
                }}
              />
            </label>
          </div>
          {block.url && (
            <img
              className="note-image-preview"
              src={block.url}
              alt={block.text || 'Imagen de la nota'}
              loading="lazy"
            />
          )}
          <NoteTextArea
            block={block}
            value={block.text}
            className="note-input note-input-paragraph"
            placeholder={blockPlaceholder('image')}
            textareaRefs={textareaRefs}
            onChange={(value) => handleTextChange(block, value)}
            onFocus={(blockId, offset) => queuePresence({ blockId, offset }, true)}
            onBlur={() => queuePresence(null, false)}
            onCursor={(blockId, offset) => queuePresence({ blockId, offset }, true)}
          />
        </div>
      )
    }
    if (block.type === 'link') {
      return (
        <div className="note-block-field is-link">
          <NoteTextArea
            block={block}
            value={block.text}
            className="note-input note-input-paragraph"
            placeholder={blockPlaceholder('link')}
            textareaRefs={textareaRefs}
            onChange={(value) => handleTextChange(block, value)}
            onFocus={(blockId, offset) => queuePresence({ blockId, offset }, true)}
            onBlur={() => queuePresence(null, false)}
            onCursor={(blockId, offset) => queuePresence({ blockId, offset }, true)}
          />
          <CommitInput
            value={block.url ?? ''}
            onCommit={(value) => sendSet({ ...block, url: value })}
            placeholder="https://… o /notes/…"
            ariaLabel="URL del enlace"
            className="note-input note-url-input"
            type="url"
          />
          {block.url && (
            <a
              className="note-link-preview"
              href={block.url}
              target="_blank"
              rel="noreferrer noopener"
            >
              {block.url}
            </a>
          )}
        </div>
      )
    }
    // Tabla
    const rows = block.rows && block.rows.length > 0 ? block.rows : [['', '']]
    const columnCount = Math.max(1, ...rows.map((row) => row.length))
    const updateCell = (rowIndex: number, columnIndex: number, value: string) => {
      const nextRows = rows.map((row) => [...row])
      const targetRow = nextRows[rowIndex]
      if (!targetRow) return
      while (targetRow.length < columnCount) targetRow.push('')
      targetRow[columnIndex] = value
      sendSet({ ...block, rows: nextRows })
    }
    const addRow = () => {
      sendSet({ ...block, rows: [...rows.map((row) => [...row]), Array(columnCount).fill('')] })
    }
    const addColumn = () => {
      sendSet({ ...block, rows: rows.map((row) => [...row, '']) })
    }
    const removeRow = () => {
      if (rows.length <= 1) return
      sendSet({ ...block, rows: rows.slice(0, -1).map((row) => [...row]) })
    }
    const removeColumn = () => {
      if (columnCount <= 1) return
      sendSet({ ...block, rows: rows.map((row) => row.slice(0, -1)) })
    }
    return (
      <div className="note-block-field is-table">
        <div className="note-table-scroll">
          <table className="note-table-editor">
            <tbody>
              {rows.map((row, rowIndex) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: las celdas de la tabla se editan por posición
                <tr key={rowIndex}>
                  {Array.from({ length: columnCount }, (_, columnIndex) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: las celdas de la tabla se editan por posición
                    <td key={columnIndex}>
                      <CommitInput
                        value={row[columnIndex] ?? ''}
                        onCommit={(value) => updateCell(rowIndex, columnIndex, value)}
                        placeholder={rowIndex === 0 ? 'Encabezado' : 'Celda'}
                        ariaLabel={`Celda ${rowIndex + 1}, ${columnIndex + 1}`}
                        className="note-table-input"
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="note-table-actions">
          <button type="button" className="btn-ghost btn-sm" onClick={addRow}>
            <Plus size={13} aria-hidden="true" /> Fila
          </button>
          <button type="button" className="btn-ghost btn-sm" onClick={addColumn}>
            <Plus size={13} aria-hidden="true" /> Columna
          </button>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={removeRow}
            disabled={rows.length <= 1}
          >
            Quitar fila
          </button>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={removeColumn}
            disabled={columnCount <= 1}
          >
            Quitar columna
          </button>
        </div>
      </div>
    )
  }

  return (
    <aside className="panel note-panel" aria-label="Nota compartida">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>
            <FileText size={18} aria-hidden="true" />
            {historyOpen ? 'Historial' : 'Nota'}
            {note && !historyOpen && <span className="panel-count">v{note.version}</span>}
          </h2>
          <p>{scopeLabel}</p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar nota">
          <X size={18} />
        </button>
      </header>

      {loading ? (
        <div className="panel-loading">
          <LoaderCircle size={20} className="spin" aria-hidden="true" />
          Abriendo nota…
        </div>
      ) : error ? (
        <div className="panel-empty">
          <span className="panel-empty-icon">
            <FileText size={24} aria-hidden="true" />
          </span>
          <h3>No se pudo abrir la nota</h3>
          <p>{error}</p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => void loadNote()}>
            Reintentar
          </button>
        </div>
      ) : !note ? (
        <div className="panel-empty">
          <span className="panel-empty-icon">
            <FileText size={24} aria-hidden="true" />
          </span>
          <h3>Nota compartida</h3>
          <p>
            Crea una nota para {scopeLabel.toLowerCase()}. Podréis editarla varias personas a la
            vez, con cursores en directo y historial de versiones.
          </p>
          <button
            type="button"
            className="btn-primary btn-sm"
            onClick={() => void createNote()}
            disabled={creating}
          >
            {creating ? (
              <LoaderCircle size={14} className="spin" aria-hidden="true" />
            ) : (
              <Plus size={14} aria-hidden="true" />
            )}
            Crear nota
          </button>
        </div>
      ) : historyOpen ? (
        <div className="panel-scroll note-history">
          {previewVersion ? (
            <>
              <div className="note-history-bar">
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => setPreviewVersion(null)}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  Volver al historial
                </button>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() => void restoreVersion(previewVersion.version)}
                  disabled={restoring}
                >
                  {restoring ? (
                    <LoaderCircle size={14} className="spin" aria-hidden="true" />
                  ) : (
                    <RotateCcw size={14} aria-hidden="true" />
                  )}
                  Restaurar versión {previewVersion.version}
                </button>
              </div>
              <div className="note-version-meta">
                <strong>{previewVersion.title}</strong>
                <span>
                  v{previewVersion.version} · {previewVersion.author.name} ·{' '}
                  {formatFullDate(previewVersion.createdAt)}
                </span>
              </div>
              <div className="note-preview-doc">
                {previewVersion.document.blocks.map((block) => (
                  <NoteBlockPreview key={block.id} block={block} />
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="note-history-bar">
                <button type="button" className="btn-ghost btn-sm" onClick={toggleHistory}>
                  <ArrowLeft size={14} aria-hidden="true" />
                  Volver a la nota
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => void saveVersion()}
                  disabled={savingVersion}
                >
                  <Save size={14} aria-hidden="true" />
                  Guardar versión actual
                </button>
              </div>
              {versionsLoading && versions.length === 0 ? (
                <div className="panel-loading">
                  <LoaderCircle size={18} className="spin" aria-hidden="true" />
                  Cargando versiones…
                </div>
              ) : versions.length === 0 ? (
                <p className="note-history-empty">Todavía no hay versiones guardadas.</p>
              ) : (
                <ul className="note-version-list">
                  {versions.map((version) => (
                    <li key={version.id} className="note-version-row">
                      <div className="note-version-info">
                        <strong>
                          v{version.version} · {version.title}
                        </strong>
                        <span>
                          {version.author.name} · {formatRelativeShort(version.createdAt)} ·{' '}
                          {version.blockCount} {version.blockCount === 1 ? 'bloque' : 'bloques'}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        onClick={() => void viewVersion(version.version)}
                        disabled={previewLoading}
                      >
                        <Eye size={14} aria-hidden="true" />
                        Ver
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      ) : (
        <>
          <div className="note-toolbar">
            <input
              type="text"
              className="note-title-input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={() => void handleTitleBlur()}
              onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  event.currentTarget.blur()
                }
              }}
              maxLength={120}
              aria-label="Título de la nota"
              placeholder="Título de la nota"
            />
            <div className="note-toolbar-actions">
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => void saveVersion()}
                disabled={savingVersion}
                title="Guardar una versión en el historial"
              >
                {savingVersion ? (
                  <LoaderCircle size={14} className="spin" aria-hidden="true" />
                ) : (
                  <Save size={14} aria-hidden="true" />
                )}
                Guardar versión
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={toggleHistory}
                title="Ver historial de versiones"
              >
                <History size={14} aria-hidden="true" />
                Historial
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => void copyLink()}
                aria-label="Copiar enlace de la nota"
                title="Copiar enlace"
              >
                <Copy size={15} />
              </button>
            </div>
          </div>

          <div className="note-presence-bar" aria-live="polite">
            <span className="note-presence-self">
              <Avatar name={me.name} color={me.avatarColor} size={22} />
              Tú
            </span>
            {others.length === 0 ? (
              <span className="note-presence-text">Solo tú estás mirando esta nota</span>
            ) : (
              <>
                <span className="note-presence-avatars">
                  {others.map((presence) => (
                    <Avatar
                      key={presence.userId}
                      name={presence.name}
                      color={presence.avatarColor}
                      size={22}
                    />
                  ))}
                </span>
                <span className="note-presence-text">
                  {editingNames.length > 0
                    ? `${editingNames.join(', ')} ${editingNames.length === 1 ? 'está escribiendo' : 'están escribiendo'}`
                    : `${others.length} ${others.length === 1 ? 'persona mirando' : 'personas mirando'}`}
                </span>
              </>
            )}
            <span className="note-meta">
              <Clock size={12} aria-hidden="true" />
              {formatRelativeShort(note.updatedAt)} · {wordCount}{' '}
              {wordCount === 1 ? 'palabra' : 'palabras'}
            </span>
          </div>

          <div className="panel-scroll note-editor-scroll">
            {blocks.map((block, index) => {
              const remoteHere = others.filter((presence) => presence.cursor?.blockId === block.id)
              return (
                <div
                  className={`note-block is-${block.type}`}
                  key={block.id}
                  data-block-id={block.id}
                >
                  <div className="note-block-head">
                    <select
                      className="note-block-type"
                      value={block.type}
                      onChange={(event) =>
                        handleTypeChange(block, event.target.value as NoteBlockType)
                      }
                      aria-label="Tipo de bloque"
                    >
                      {NOTE_BLOCK_OPTIONS.map((option) => (
                        <option key={option.type} value={option.type}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <div className="note-block-head-right">
                      {remoteHere.map((presence) => (
                        <span
                          key={presence.userId}
                          className="note-presence-chip"
                          style={{ borderColor: presence.avatarColor }}
                        >
                          {presence.name.trim().split(/\s+/)[0]}
                          {presence.editing ? ' · escribiendo' : ''}
                        </span>
                      ))}
                      <button
                        type="button"
                        className="icon-btn note-block-delete"
                        onClick={() => handleDeleteBlock(block.id)}
                        aria-label="Eliminar bloque"
                        title="Eliminar bloque"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  {renderBlockBody(block, index)}
                  <div className="note-block-foot">
                    <button
                      type="button"
                      className="note-add-inline"
                      onClick={() => handleAddBlock(block.id, 'paragraph')}
                    >
                      <Plus size={12} aria-hidden="true" />
                      Añadir bloque debajo
                    </button>
                  </div>
                </div>
              )
            })}
            <button
              type="button"
              className="note-add-block"
              onClick={() => handleAddBlock(blocks[blocks.length - 1]?.id ?? null, 'paragraph')}
            >
              <Plus size={15} aria-hidden="true" />
              Añadir bloque al final
            </button>
            <p className="note-saved-hint">
              <Check size={13} aria-hidden="true" />
              Los cambios se guardan solos. Las versiones se crean al dejar de escribir o con
              «Guardar versión».
            </p>
          </div>
        </>
      )}
    </aside>
  )
}
