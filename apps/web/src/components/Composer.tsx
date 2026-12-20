import {
  type ChannelAssets,
  type DraftSummary,
  FILE_MAX_BYTES,
  MESSAGE_MAX_LENGTH,
  type WorkspaceMember,
} from '@nexo/shared'
import {
  Bold,
  Braces,
  CalendarClock,
  Code,
  FileText,
  Italic,
  ListChecks,
  LoaderCircle,
  Paperclip,
  Send,
  Smile,
  X,
} from 'lucide-react'
import {
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { api } from '../api'
import {
  clearLocalDraft,
  DRAFT_DEBOUNCE_MS,
  draftPreview,
  readLocalDraft,
  writeLocalDraft,
} from '../lib/drafts'
import { cn, firstNameOf, formatBytes, normalizeText } from '../lib/format'
import { defaultScheduleDate, fromDateTimeLocalValue, toDateTimeLocalValue } from '../lib/schedule'
import { Avatar } from './Avatar'
import { EmojiPicker } from './EmojiPicker'

const MAX_FILES = 5
const MENTION_PATTERN = /(?:^|\s)@([\p{L}\p{N}._-]*)$/u

export interface ComposerEmbed {
  type: 'note' | 'list'
  id: string
  title: string
}

interface ComposerProps {
  placeholder: string
  draftKey: string
  autoFocus?: boolean
  compact?: boolean
  members?: WorkspaceMember[]
  currentUserId?: string
  channelId?: string
  topicId?: string | null
  /** Sincroniza el borrador con el servidor (chat, DM e hilos). */
  syncDraft?: boolean
  /** Hilo destino del borrador; null o vacío para el compositor principal. */
  threadId?: string | null
  onDraftStateChange?: (
    channelId: string,
    threadId: string | null,
    draft: DraftSummary | null,
  ) => void
  onSend: (
    content: string,
    files: File[],
    embed?: { type: 'note' | 'list'; id: string } | null,
  ) => Promise<boolean>
  onSchedule?: (
    content: string,
    scheduledFor: string,
    embed?: { type: 'note' | 'list'; id: string } | null,
  ) => Promise<boolean>
  onTyping?: () => void
  onStopTyping?: () => void
}

export function Composer({
  placeholder,
  draftKey,
  autoFocus = false,
  compact = false,
  members = [],
  currentUserId,
  channelId,
  topicId,
  syncDraft = false,
  threadId = null,
  onDraftStateChange,
  onSend,
  onSchedule,
  onTyping,
  onStopTyping,
}: ComposerProps) {
  const syncEnabled = Boolean(syncDraft && channelId)
  const [text, setText] = useState(() => {
    try {
      return readLocalDraft(localStorage, draftKey)
    } catch {
      return ''
    }
  })
  const [files, setFiles] = useState<File[]>([])
  const [sending, setSending] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mentionQuery, setMentionQuery] = useState<string | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [embed, setEmbed] = useState<ComposerEmbed | null>(null)
  const [embedOpen, setEmbedOpen] = useState(false)
  const [assets, setAssets] = useState<ChannelAssets | null>(null)
  const [assetsLoading, setAssetsLoading] = useState(false)
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [scheduleAt, setScheduleAt] = useState(() => defaultScheduleDate())
  const [scheduling, setScheduling] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const lastTypingRef = useRef(0)
  const textRef = useRef(text)
  const dirtyRef = useRef(false)
  const lastSavedRef = useRef('')
  const saveTimerRef = useRef<number | null>(null)
  const draftStateRef = useRef(onDraftStateChange)
  draftStateRef.current = onDraftStateChange

  const persistDraft = useCallback(
    (content: string, keepalive: boolean) => {
      if (!syncEnabled || !channelId) return
      const normalized = content.trim() ? content : ''
      void api
        .saveDraft(channelId, { threadId, content: normalized }, keepalive)
        .then((result) => {
          lastSavedRef.current = normalized
          draftStateRef.current?.(channelId, threadId, result.draft)
        })
        .catch(() => {
          // Sin conexión el borrador local sigue guardado y se reintenta al escribir.
        })
    },
    [channelId, syncEnabled, threadId],
  )

  const scheduleServerSave = useCallback(
    (content: string) => {
      if (!syncEnabled) return
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null
        persistDraft(content, false)
      }, DRAFT_DEBOUNCE_MS)
    },
    [persistDraft, syncEnabled],
  )

  const clearDraft = useCallback(() => {
    dirtyRef.current = false
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    lastSavedRef.current = ''
    textRef.current = ''
    try {
      clearLocalDraft(localStorage, draftKey)
    } catch {
      // Sin acceso al almacenamiento local.
    }
    if (!syncEnabled || !channelId) {
      return
    }
    void api
      .saveDraft(channelId, { threadId, content: '' })
      .then(() => draftStateRef.current?.(channelId, threadId, null))
      .catch(() => draftStateRef.current?.(channelId, threadId, null))
  }, [channelId, draftKey, syncEnabled, threadId])

  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return []
    const needle = normalizeText(mentionQuery)
    return members
      .filter(
        (member) =>
          member.id !== currentUserId && (!needle || normalizeText(member.name).includes(needle)),
      )
      .slice(0, 6)
  }, [members, currentUserId, mentionQuery])

  useEffect(() => {
    if (autoFocus) textareaRef.current?.focus()
  }, [autoFocus])

  // biome-ignore lint/correctness/useExhaustiveDependencies: el alto se recalcula cuando cambia el texto
  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, 220)}px`
  }, [text])

  // Restaura el borrador guardado en servidor si este dispositivo no tiene nada local.
  useEffect(() => {
    if (!syncEnabled || !channelId) return
    let cancelled = false
    void api
      .channelDrafts(channelId)
      .then((data) => {
        if (cancelled) return
        const serverDraft = data.drafts.find((draft) => draft.threadId === threadId)
        const serverContent = serverDraft?.content ?? ''
        const local = textRef.current
        if (!dirtyRef.current && !local.trim() && serverContent.trim()) {
          textRef.current = serverContent
          lastSavedRef.current = serverContent
          setText(serverContent)
          try {
            writeLocalDraft(localStorage, draftKey, serverContent)
          } catch {
            // Sin acceso al almacenamiento local.
          }
          draftStateRef.current?.(channelId, threadId, {
            channelId,
            threadId,
            preview: draftPreview(serverContent),
            updatedAt: serverDraft?.updatedAt ?? new Date().toISOString(),
          })
          return
        }
        if (local.trim() && local !== serverContent) {
          // Lo escrito en este dispositivo es más reciente: se sube al servidor.
          persistDraft(local, false)
        } else {
          lastSavedRef.current = serverContent.trim() ? serverContent : ''
        }
      })
      .catch(() => {
        // Sin conexión se conserva el borrador local.
      })
    return () => {
      cancelled = true
    }
  }, [channelId, draftKey, persistDraft, syncEnabled, threadId])

  useEffect(() => {
    textRef.current = text
    try {
      writeLocalDraft(localStorage, draftKey, text)
    } catch {
      // El almacenamiento local puede estar deshabilitado.
    }
    if (syncEnabled && dirtyRef.current) scheduleServerSave(text)
  }, [draftKey, scheduleServerSave, syncEnabled, text])

  // Al salir del compositor se envía lo pendiente para no perder lo escrito.
  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      if (!syncEnabled) return
      const current = textRef.current.trim() ? textRef.current : ''
      if (current !== lastSavedRef.current) persistDraft(current, true)
    }
  }, [persistDraft, syncEnabled])

  const showError = (message: string) => {
    setError(message)
  }

  const addFiles = (incoming: FileList | File[]) => {
    const list = Array.from(incoming)
    if (list.length === 0) return
    const accepted: File[] = []
    const current = [...files]
    const seen = new Set(current.map((file) => `${file.name}:${file.size}:${file.lastModified}`))
    for (const file of list) {
      const signature = `${file.name}:${file.size}:${file.lastModified}`
      if (seen.has(signature)) continue
      if (current.length + accepted.length >= MAX_FILES) {
        showError(`Puedes adjuntar hasta ${MAX_FILES} archivos por mensaje.`)
        break
      }
      if (file.size > FILE_MAX_BYTES) {
        showError(`«${file.name}» supera el límite de 10 MB.`)
        continue
      }
      if (file.size === 0) {
        showError(`«${file.name}» está vacío.`)
        continue
      }
      seen.add(signature)
      accepted.push(file)
    }
    if (accepted.length > 0) {
      setFiles([...current, ...accepted])
      if (current.length + accepted.length <= MAX_FILES) setError(null)
      textareaRef.current?.focus()
    }
  }

  const removeFile = (index: number) => {
    setFiles((current) => current.filter((_, position) => position !== index))
    setError(null)
  }

  const syncMentionTrigger = (value: string, cursor: number) => {
    if (members.length === 0) {
      setMentionQuery(null)
      return
    }
    const before = value.slice(0, cursor)
    const match = before.match(MENTION_PATTERN)
    setMentionQuery(match ? (match[1] ?? '') : null)
    setMentionIndex(0)
  }

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const value = event.target.value
    dirtyRef.current = true
    setText(value)
    syncMentionTrigger(value, event.target.selectionStart ?? value.length)
    if (!onTyping && !onStopTyping) return
    if (!value.trim()) {
      onStopTyping?.()
      return
    }
    const now = Date.now()
    if (now - lastTypingRef.current > 1600) {
      lastTypingRef.current = now
      onTyping?.()
    }
  }

  const wrapSelection = (prefix: string, suffix: string, fallback: string) => {
    const textarea = textareaRef.current
    const start = textarea?.selectionStart ?? text.length
    const end = textarea?.selectionEnd ?? text.length
    const selected = text.slice(start, end) || fallback
    const next = `${text.slice(0, start)}${prefix}${selected}${suffix}${text.slice(end)}`
    setText(next)
    setMentionQuery(null)
    requestAnimationFrame(() => {
      const element = textareaRef.current
      if (!element) return
      element.focus()
      const innerStart = start + prefix.length
      element.setSelectionRange(innerStart, innerStart + selected.length)
    })
  }

  const insertEmoji = (emoji: string) => {
    const textarea = textareaRef.current
    const start = textarea?.selectionStart ?? text.length
    const end = textarea?.selectionEnd ?? text.length
    const next = `${text.slice(0, start)}${emoji}${text.slice(end)}`
    setText(next)
    requestAnimationFrame(() => {
      const element = textareaRef.current
      if (!element) return
      element.focus()
      const cursor = start + emoji.length
      element.setSelectionRange(cursor, cursor)
    })
  }

  const insertMention = (member: WorkspaceMember) => {
    const textarea = textareaRef.current
    const cursor = textarea?.selectionStart ?? text.length
    const before = text.slice(0, cursor)
    const match = before.match(MENTION_PATTERN)
    if (!match) {
      setMentionQuery(null)
      return
    }
    const queryLength = match[1]?.length ?? 0
    const start = cursor - queryLength - 1
    const inserted = `@${firstNameOf(member.name)} `
    const next = `${text.slice(0, start)}${inserted}${text.slice(cursor)}`
    setText(next)
    setMentionQuery(null)
    requestAnimationFrame(() => {
      const element = textareaRef.current
      if (!element) return
      element.focus()
      const position = start + inserted.length
      element.setSelectionRange(position, position)
    })
  }

  const openEmbedPicker = async () => {
    if (!channelId) return
    setScheduleOpen(false)
    const next = !embedOpen
    setEmbedOpen(next)
    if (!next) return
    setAssetsLoading(true)
    try {
      const data = await api.channelAssets(channelId, topicId)
      setAssets(data)
    } catch {
      setAssets(null)
      setError('No se pudieron cargar las notas y listas del canal.')
    } finally {
      setAssetsLoading(false)
    }
  }

  const submitSchedule = async () => {
    if (!onSchedule || scheduling) return
    const content = text.trim()
    if (!content && !embed) {
      setError('Escribe un mensaje o inserta una nota o lista para programarlo.')
      return
    }
    const iso = fromDateTimeLocalValue(scheduleAt)
    if (!iso) {
      setError('Elige una fecha y hora válidas.')
      return
    }
    if (new Date(iso).getTime() <= Date.now()) {
      setError('La hora de envío debe estar en el futuro.')
      return
    }
    setScheduling(true)
    setError(null)
    const ok = await onSchedule(content, iso, embed ? { type: embed.type, id: embed.id } : null)
    setScheduling(false)
    if (ok) {
      clearDraft()
      setText('')
      setFiles([])
      setEmbed(null)
      setScheduleOpen(false)
      setScheduleAt(defaultScheduleDate())
      onStopTyping?.()
    }
  }

  const submit = async () => {
    if (sending) return
    const content = text.trim()
    if (!content && files.length === 0 && !embed) return
    setSending(true)
    setError(null)
    setMentionQuery(null)
    const ok = await onSend(content, files, embed ? { type: embed.type, id: embed.id } : null)
    setSending(false)
    if (ok) {
      clearDraft()
      setText('')
      setFiles([])
      setEmbed(null)
      setEmbedOpen(false)
      onStopTyping?.()
      requestAnimationFrame(() => textareaRef.current?.focus())
    }
  }

  const discardDraft = () => {
    if (sending) return
    clearDraft()
    setText('')
    setFiles([])
    setEmbed(null)
    setEmbedOpen(false)
    setScheduleOpen(false)
    setError(null)
    onStopTyping?.()
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void submit()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionQuery !== null && mentionCandidates.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setMentionIndex((current) => (current + 1) % mentionCandidates.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setMentionIndex(
          (current) => (current - 1 + mentionCandidates.length) % mentionCandidates.length,
        )
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        const chosen = mentionCandidates[mentionIndex] ?? mentionCandidates[0]
        if (chosen) insertMention(chosen)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setMentionQuery(null)
        return
      }
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      const key = event.key.toLowerCase()
      if (key === 'b') {
        event.preventDefault()
        wrapSelection('**', '**', 'negrita')
        return
      }
      if (key === 'i') {
        event.preventDefault()
        wrapSelection('_', '_', 'cursiva')
        return
      }
      if (key === 'e') {
        event.preventDefault()
        wrapSelection('`', '`', 'código')
        return
      }
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void submit()
    }
  }

  const handleDragOver = (event: DragEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (event.dataTransfer.types.includes('Files')) setDragActive(true)
  }

  const handleDragLeave = (event: DragEvent<HTMLFormElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragActive(false)
  }

  const handleDrop = (event: DragEvent<HTMLFormElement>) => {
    event.preventDefault()
    setDragActive(false)
    if (event.dataTransfer.files.length > 0) addFiles(event.dataTransfer.files)
  }

  const canSend = (text.trim().length > 0 || files.length > 0 || Boolean(embed)) && !sending
  const channelNote = assets?.channelNote ?? null
  const topicNote = assets?.topicNote ?? null

  return (
    <div className={cn('composer-wrap', compact && 'is-compact')}>
      <form
        className={cn('composer', dragActive && 'is-dragging')}
        onSubmit={handleSubmit}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {dragActive && (
          <div className="composer-drop" aria-hidden="true">
            <Paperclip size={20} />
            Suelta los archivos para adjuntarlos
          </div>
        )}

        {mentionQuery !== null && mentionCandidates.length > 0 && (
          <div className="mention-pop" role="listbox" aria-label="Mencionar a alguien">
            <span className="mention-pop-head">Mencionar a</span>
            {mentionCandidates.map((member, index) => (
              <button
                key={member.id}
                type="button"
                role="option"
                aria-selected={index === mentionIndex}
                className={cn('mention-option', index === mentionIndex && 'is-selected')}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setMentionIndex(index)}
                onClick={() => insertMention(member)}
              >
                <Avatar name={member.name} color={member.avatarColor} size={24} />
                <span className="mention-option-body">
                  <strong>{member.name}</strong>
                  {member.title && <em>{member.title}</em>}
                </span>
                <span className="mention-option-handle">@{firstNameOf(member.name)}</span>
              </button>
            ))}
          </div>
        )}

        {embed && (
          <div className="composer-files composer-embed-chip">
            <span className="composer-file">
              {embed.type === 'note' ? (
                <FileText size={13} aria-hidden="true" />
              ) : (
                <ListChecks size={13} aria-hidden="true" />
              )}
              <span className="composer-file-name">
                {embed.type === 'note' ? 'Nota' : 'Lista'}: {embed.title}
              </span>
              <button type="button" onClick={() => setEmbed(null)} aria-label="Quitar inserción">
                <X size={13} />
              </button>
            </span>
          </div>
        )}

        {embedOpen && channelId && (
          <div
            className="composer-pop embed-picker"
            role="dialog"
            aria-label="Insertar nota o lista"
          >
            <div className="composer-pop-head">
              <strong>Insertar en el mensaje</strong>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setEmbedOpen(false)}
                aria-label="Cerrar"
              >
                <X size={14} />
              </button>
            </div>
            {assetsLoading ? (
              <p className="composer-pop-empty">Cargando…</p>
            ) : !assets || (!channelNote && !topicNote && assets.lists.length === 0) ? (
              <p className="composer-pop-empty">
                Aún no hay notas ni listas en este canal. Créalas desde la cabecera.
              </p>
            ) : (
              <div className="embed-picker-list">
                {channelNote && (
                  <button
                    type="button"
                    className="embed-picker-row"
                    onClick={() => {
                      setEmbed({
                        type: 'note',
                        id: channelNote.id,
                        title: channelNote.title,
                      })
                      setEmbedOpen(false)
                    }}
                  >
                    <FileText size={15} aria-hidden="true" />
                    <span>
                      <strong>{channelNote.title}</strong>
                      <em>Nota del canal</em>
                    </span>
                  </button>
                )}
                {topicNote && (
                  <button
                    type="button"
                    className="embed-picker-row"
                    onClick={() => {
                      setEmbed({
                        type: 'note',
                        id: topicNote.id,
                        title: topicNote.title,
                      })
                      setEmbedOpen(false)
                    }}
                  >
                    <FileText size={15} aria-hidden="true" />
                    <span>
                      <strong>{topicNote.title}</strong>
                      <em>Nota del tema</em>
                    </span>
                  </button>
                )}
                {assets.lists.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="embed-picker-row"
                    onClick={() => {
                      setEmbed({ type: 'list', id: item.id, title: item.title })
                      setEmbedOpen(false)
                    }}
                  >
                    <ListChecks size={15} aria-hidden="true" />
                    <span>
                      <strong>{item.title}</strong>
                      <em>
                        Lista · {item.rowCount} {item.rowCount === 1 ? 'fila' : 'filas'}
                      </em>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {scheduleOpen && onSchedule && (
          <div className="composer-pop schedule-pop" role="dialog" aria-label="Programar mensaje">
            <div className="composer-pop-head">
              <strong>Programar mensaje</strong>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setScheduleOpen(false)}
                aria-label="Cerrar"
              >
                <X size={14} />
              </button>
            </div>
            <label className="schedule-field">
              <span>Enviar el</span>
              <input
                type="datetime-local"
                value={scheduleAt}
                min={toDateTimeLocalValue(new Date())}
                onChange={(event) => setScheduleAt(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    void submitSchedule()
                  }
                }}
              />
            </label>
            <div className="schedule-actions">
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setScheduleOpen(false)}
                disabled={scheduling}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => void submitSchedule()}
                disabled={scheduling}
              >
                {scheduling ? (
                  <LoaderCircle size={14} className="spin" aria-hidden="true" />
                ) : (
                  <CalendarClock size={14} aria-hidden="true" />
                )}
                Programar
              </button>
            </div>
          </div>
        )}

        {files.length > 0 && (
          <div className="composer-files">
            {files.map((file, index) => (
              <span
                className="composer-file"
                key={`${file.name}-${file.size}-${file.lastModified}`}
              >
                <Paperclip size={13} aria-hidden="true" />
                <span className="composer-file-name">{file.name}</span>
                <em>{formatBytes(file.size)}</em>
                <button
                  type="button"
                  onClick={() => removeFile(index)}
                  aria-label={`Quitar ${file.name}`}
                >
                  <X size={13} />
                </button>
              </span>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          className="composer-input"
          value={text}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onClick={(event) =>
            syncMentionTrigger(event.currentTarget.value, event.currentTarget.selectionStart ?? 0)
          }
          placeholder={placeholder}
          rows={1}
          maxLength={MESSAGE_MAX_LENGTH}
          aria-label={placeholder}
          spellCheck
        />

        <div className="composer-bar">
          <div className="composer-tools">
            <button
              type="button"
              className="composer-tool"
              onClick={() => wrapSelection('**', '**', 'negrita')}
              aria-label="Negrita"
              title="Negrita (Ctrl+B)"
            >
              <Bold size={16} />
            </button>
            <button
              type="button"
              className="composer-tool"
              onClick={() => wrapSelection('_', '_', 'cursiva')}
              aria-label="Cursiva"
              title="Cursiva (Ctrl+I)"
            >
              <Italic size={16} />
            </button>
            <button
              type="button"
              className="composer-tool"
              onClick={() => wrapSelection('`', '`', 'código')}
              aria-label="Código en línea"
              title="Código en línea (Ctrl+E)"
            >
              <Code size={16} />
            </button>
            <button
              type="button"
              className="composer-tool"
              onClick={() => wrapSelection('```\n', '\n```', 'bloque de código')}
              aria-label="Bloque de código"
              title="Bloque de código"
            >
              <Braces size={16} />
            </button>
            <span className="composer-tool-sep" aria-hidden="true" />
            <span className="composer-emoji-wrap">
              <button
                type="button"
                className="composer-tool"
                onClick={() => setEmojiOpen((current) => !current)}
                aria-label="Insertar emoji"
                title="Emoji"
                aria-expanded={emojiOpen}
              >
                <Smile size={16} />
              </button>
              {emojiOpen && (
                <EmojiPicker onPick={insertEmoji} onClose={() => setEmojiOpen(false)} />
              )}
            </span>
            <button
              type="button"
              className="composer-tool"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Adjuntar archivo"
              title="Adjuntar archivo (máx. 10 MB)"
            >
              <Paperclip size={16} />
            </button>
            {channelId && (
              <button
                type="button"
                className={cn('composer-tool', embedOpen && 'is-active')}
                onClick={() => void openEmbedPicker()}
                aria-label="Insertar nota o lista"
                title="Insertar nota o lista"
                aria-expanded={embedOpen}
              >
                <ListChecks size={16} />
              </button>
            )}
            {onSchedule && (
              <button
                type="button"
                className={cn('composer-tool', scheduleOpen && 'is-active')}
                onClick={() => {
                  setEmbedOpen(false)
                  setScheduleAt((current) => current || defaultScheduleDate())
                  setScheduleOpen((current) => !current)
                }}
                aria-label="Programar mensaje"
                title="Programar mensaje"
                aria-expanded={scheduleOpen}
              >
                <CalendarClock size={16} />
              </button>
            )}
            <input
              ref={fileInputRef}
              type="file"
              className="visually-hidden"
              multiple
              onChange={(event) => {
                if (event.target.files) addFiles(event.target.files)
                event.target.value = ''
              }}
              tabIndex={-1}
            />
          </div>

          <div className="composer-right">
            {text.trim().length > 0 && !sending && (
              <button
                type="button"
                className="composer-discard"
                onClick={discardDraft}
                aria-label="Descartar borrador"
                title="Descartar borrador"
              >
                <X size={12} aria-hidden="true" />
                <span>Descartar</span>
              </button>
            )}
            {text.length > MESSAGE_MAX_LENGTH - 400 && (
              <span className="composer-count">
                {text.length}/{MESSAGE_MAX_LENGTH}
              </span>
            )}
            <span className="composer-hint">Enter envía · Shift+Enter salto</span>
            <button
              type="submit"
              className="composer-send"
              disabled={!canSend}
              aria-label="Enviar mensaje"
              title="Enviar mensaje"
            >
              {sending ? (
                <LoaderCircle size={17} className="spin" aria-hidden="true" />
              ) : (
                <Send size={17} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </form>
      {error && (
        <p className="composer-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
