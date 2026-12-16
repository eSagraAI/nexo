import { FILE_MAX_BYTES, MESSAGE_MAX_LENGTH, type WorkspaceMember } from '@nexo/shared'
import { Bold, Braces, Code, Italic, LoaderCircle, Paperclip, Send, Smile, X } from 'lucide-react'
import {
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { cn, firstNameOf, formatBytes, normalizeText } from '../lib/format'
import { Avatar } from './Avatar'
import { EmojiPicker } from './EmojiPicker'

const MAX_FILES = 5
const MENTION_PATTERN = /(?:^|\s)@([\p{L}\p{N}._-]*)$/u

interface ComposerProps {
  placeholder: string
  draftKey: string
  autoFocus?: boolean
  compact?: boolean
  members?: WorkspaceMember[]
  currentUserId?: string
  onSend: (content: string, files: File[]) => Promise<boolean>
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
  onSend,
  onTyping,
  onStopTyping,
}: ComposerProps) {
  const storageKey = `nexo.draft.${draftKey}`
  const [text, setText] = useState(() => {
    try {
      return localStorage.getItem(storageKey) ?? ''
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
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const lastTypingRef = useRef(0)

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

  useEffect(() => {
    try {
      if (text.trim()) localStorage.setItem(storageKey, text)
      else localStorage.removeItem(storageKey)
    } catch {
      // El almacenamiento local puede estar deshabilitado.
    }
  }, [text, storageKey])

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

  const submit = async () => {
    if (sending) return
    const content = text.trim()
    if (!content && files.length === 0) return
    setSending(true)
    setError(null)
    setMentionQuery(null)
    const ok = await onSend(content, files)
    setSending(false)
    if (ok) {
      setText('')
      setFiles([])
      onStopTyping?.()
      try {
        localStorage.removeItem(storageKey)
      } catch {
        // Sin acceso al almacenamiento local.
      }
      requestAnimationFrame(() => textareaRef.current?.focus())
    }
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

  const canSend = (text.trim().length > 0 || files.length > 0) && !sending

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
