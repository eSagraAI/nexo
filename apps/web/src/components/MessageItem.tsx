import {
  type Attachment,
  type FilePreviewKind,
  filePreviewKind,
  type Message,
  type User,
  type WorkspaceMember,
} from '@nexo/shared'
import {
  Bell,
  Bookmark,
  BookmarkCheck,
  Bot,
  Check,
  ChevronRight,
  Copy,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  Link2,
  LoaderCircle,
  MessageCircle,
  Moon,
  MoreHorizontal,
  Music,
  Pencil,
  PhoneCall,
  Pin,
  PinOff,
  Reply,
  SmilePlus,
  Trash2,
} from 'lucide-react'
import {
  type KeyboardEvent,
  lazy,
  memo,
  type MouseEvent as ReactMouseEvent,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { type AppLinkType, appLinkUrl } from '../lib/app-links'
import { useCustomEmojiMap } from '../lib/emoji-context'
import { pdfThumbnailUrl, previewKindLabel } from '../lib/file-preview'
import { cn, formatBytes, messagesMentionUser } from '../lib/format'
import { isDndActive } from '../lib/notifications'
import { RichText } from '../lib/rich-text'
import { formatFullDate, formatRelativeShort, formatTime } from '../lib/time'
import { Avatar } from './Avatar'
import { ChatEmbeds } from './ChatEmbeds'
import { EmojiPicker } from './EmojiPicker'
import { StatusChip } from './StatusChip'

const FileViewer = lazy(() => import('./FileViewer'))

interface MessageItemProps {
  message: Message
  me: User
  members: WorkspaceMember[]
  mentionNames: string[]
  grouped?: boolean
  inThread?: boolean
  hidePin?: boolean
  highlight?: boolean
  inCall?: boolean
  readOnly?: boolean
  onReact: (messageId: string, emoji: string) => void
  onOpenThread?: (messageId: string) => void
  onEdit: (messageId: string, content: string) => Promise<boolean>
  onDelete: (message: Message) => void
  onPin: (message: Message) => void
  onSave: (message: Message) => void
  onRemind?: (message: Message) => void
  onOpenAppLink?: (type: AppLinkType, id: string) => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

function useNearViewport<T extends Element>(rootMargin = '320px') {
  const ref = useRef<T>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (visible) return
    const node = ref.current
    if (!node) return
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [rootMargin, visible])
  return { ref, visible }
}

function AttachmentIcon({ kind }: { kind: FilePreviewKind }) {
  if (kind === 'video') return <Film size={18} aria-hidden="true" />
  if (kind === 'audio') return <Music size={18} aria-hidden="true" />
  if (kind === 'csv') return <FileSpreadsheet size={18} aria-hidden="true" />
  return <FileText size={18} aria-hidden="true" />
}

function LazyImageTile({ image, onOpen }: { image: Attachment; onOpen: () => void }) {
  const { ref, visible } = useNearViewport<HTMLButtonElement>()
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  return (
    <button
      ref={ref}
      type="button"
      className={cn('att-image', 'att-thumb', failed && 'is-failed')}
      onClick={onOpen}
      aria-label={`Abrir vista previa de ${image.name}`}
      title={image.name}
    >
      {!visible ? (
        <span className="att-thumb-placeholder" aria-hidden="true">
          <ImageIcon size={22} />
        </span>
      ) : failed ? (
        <span className="att-thumb-placeholder" aria-hidden="true">
          <ImageIcon size={22} />
          <em>Sin vista previa</em>
        </span>
      ) : (
        <>
          {!loaded && <span className="att-thumb-placeholder" aria-hidden="true" />}
          <img
            className={loaded ? 'is-loaded' : undefined}
            src={image.url}
            alt=""
            loading="lazy"
            draggable={false}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
          />
        </>
      )}
      <span className="att-thumb-name">{image.name}</span>
    </button>
  )
}

function LazyPdfTile({ file, onOpen }: { file: Attachment; onOpen: () => void }) {
  const { ref, visible } = useNearViewport<HTMLDivElement>()
  const [loaded, setLoaded] = useState(false)
  return (
    <div ref={ref} className="att-thumb att-pdf">
      {!visible ? (
        <span className="att-thumb-placeholder" aria-hidden="true">
          <FileText size={24} />
        </span>
      ) : (
        <>
          <iframe
            className="att-pdf-frame"
            src={pdfThumbnailUrl(file.url)}
            title={`Miniatura de ${file.name}`}
            tabIndex={-1}
            aria-hidden="true"
            loading="lazy"
            onLoad={() => setLoaded(true)}
          />
          {!loaded && (
            <span className="att-thumb-placeholder" aria-hidden="true">
              <FileText size={24} />
            </span>
          )}
        </>
      )}
      <span className="att-thumb-kind" aria-hidden="true">
        PDF
      </span>
      <span className="att-thumb-name">{file.name}</span>
      <button
        type="button"
        className="att-thumb-hit"
        onClick={onOpen}
        aria-label={`Abrir vista previa de ${file.name}`}
        title={file.name}
      />
    </div>
  )
}

function AttachmentList({ attachments }: { attachments: Attachment[] }) {
  const [viewer, setViewer] = useState<Attachment | null>(null)
  const visuals = attachments.filter((attachment) => {
    const kind = filePreviewKind(attachment.mime, attachment.name)
    return kind === 'image' || kind === 'pdf'
  })
  const files = attachments.filter((attachment) => {
    const kind = filePreviewKind(attachment.mime, attachment.name)
    return kind !== 'image' && kind !== 'pdf'
  })
  if (attachments.length === 0) return null
  return (
    <>
      <div className="msg-attachments">
        {visuals.length > 0 && (
          <div className={cn('att-grid', visuals.length === 1 && 'is-single')}>
            {visuals.map((item) => {
              const kind = filePreviewKind(item.mime, item.name)
              return kind === 'pdf' ? (
                <LazyPdfTile key={item.id} file={item} onOpen={() => setViewer(item)} />
              ) : (
                <LazyImageTile key={item.id} image={item} onOpen={() => setViewer(item)} />
              )
            })}
          </div>
        )}
        {files.length > 0 && (
          <div className="att-files">
            {files.map((file) => {
              const kind = filePreviewKind(file.mime, file.name)
              return (
                <button
                  key={file.id}
                  type="button"
                  className="att-file"
                  onClick={() => setViewer(file)}
                  aria-label={`Abrir vista previa de ${file.name}`}
                  title={file.name}
                >
                  <span className="att-file-icon">
                    <AttachmentIcon kind={kind} />
                  </span>
                  <span className="att-file-body">
                    <strong>{file.name}</strong>
                    <em>
                      {formatBytes(file.size)} · {previewKindLabel(kind)}
                    </em>
                  </span>
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
              )
            })}
          </div>
        )}
      </div>
      {viewer &&
        createPortal(
          <Suspense
            fallback={
              <div className="modal-layer">
                <button
                  type="button"
                  className="modal-scrim"
                  aria-label="Cerrar vista previa"
                  onClick={() => setViewer(null)}
                />
                <div
                  className="modal-card modal-sm"
                  role="dialog"
                  aria-modal="true"
                  aria-label={`Cargando vista previa de ${viewer.name}`}
                >
                  <div className="modal-empty">
                    <LoaderCircle size={22} aria-hidden="true" />
                    <p>Cargando vista previa…</p>
                  </div>
                </div>
              </div>
            }
          >
            <FileViewer attachment={viewer} onClose={() => setViewer(null)} />
          </Suspense>,
          document.body,
        )}
    </>
  )
}

export const MessageItem = memo(function MessageItem({
  message,
  me,
  members,
  mentionNames,
  grouped = false,
  inThread = false,
  hidePin = false,
  highlight = false,
  inCall = false,
  readOnly = false,
  onReact,
  onOpenThread,
  onEdit,
  onDelete,
  onPin,
  onSave,
  onRemind,
  onOpenAppLink,
  onToast,
}: MessageItemProps) {
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null)
  const [editing, setEditing] = useState(false)
  const [editText, setEditText] = useState(message.content)
  const [savingEdit, setSavingEdit] = useState(false)
  const editRef = useRef<HTMLTextAreaElement>(null)

  const memberById = useMemo(() => new Map(members.map((member) => [member.id, member])), [members])
  const customEmojis = useCustomEmojiMap()
  const myRole = memberById.get(me.id)?.role ?? 'member'
  const isOwner = message.author.id === me.id
  const canModerate = myRole === 'owner' || myRole === 'admin'
  const deleted = Boolean(message.deletedAt)
  const mentionedMe = !deleted && messagesMentionUser(message.content, me.name)

  useEffect(() => {
    if (!editing) return
    const textarea = editRef.current
    if (!textarea) return
    textarea.focus()
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
  }, [editing])

  useEffect(() => {
    if (!menuOpen) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        setMenuPos(null)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [menuOpen])

  const closeMenu = () => {
    setMenuOpen(false)
    setMenuPos(null)
  }

  const openContextMenu = (event: ReactMouseEvent<HTMLElement>) => {
    if (deleted || editing || readOnly) return
    if (window.getSelection()?.toString()) return
    event.preventDefault()
    const width = 218
    const height = isOwner || canModerate ? 425 : 375
    setMenuPos({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - width)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - height)),
    })
    setMenuOpen(true)
  }

  const beginEdit = () => {
    setEditText(message.content)
    setEditing(true)
    closeMenu()
  }

  const cancelEdit = () => {
    setEditing(false)
    setEditText(message.content)
  }

  const saveEdit = async () => {
    const next = editText.trim()
    if (!next || next === message.content) {
      cancelEdit()
      return
    }
    setSavingEdit(true)
    const ok = await onEdit(message.id, next)
    setSavingEdit(false)
    if (ok) setEditing(false)
  }

  const onEditKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      cancelEdit()
    } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void saveEdit()
    }
  }

  const copyText = async () => {
    closeMenu()
    try {
      await navigator.clipboard.writeText(message.content)
      onToast('Mensaje copiado al portapapeles.', 'info')
    } catch {
      onToast('No se pudo copiar el mensaje.', 'error')
    }
  }

  const copyLink = async () => {
    closeMenu()
    try {
      await navigator.clipboard.writeText(appLinkUrl({ type: 'message', id: message.id }))
      onToast('Enlace del mensaje copiado.', 'info')
    } catch {
      onToast('No se pudo copiar el enlace.', 'error')
    }
  }

  const reactionNames = (userIds: string[]) =>
    userIds.map((id) => (id === me.id ? 'Tú' : (memberById.get(id)?.name ?? 'Alguien'))).join(', ')

  const renderMenuItems = () => (
    <>
      {!inThread && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            closeMenu()
            onOpenThread?.(message.id)
          }}
        >
          <Reply size={15} aria-hidden="true" />
          Responder en hilo
        </button>
      )}
      {message.content && (
        <button type="button" role="menuitem" onClick={() => void copyText()}>
          <Copy size={15} aria-hidden="true" />
          Copiar texto
        </button>
      )}
      <button type="button" role="menuitem" onClick={() => void copyLink()}>
        <Link2 size={15} aria-hidden="true" />
        Copiar enlace del mensaje
      </button>
      {!hidePin && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            closeMenu()
            onPin(message)
          }}
        >
          {message.pinned ? (
            <PinOff size={15} aria-hidden="true" />
          ) : (
            <Pin size={15} aria-hidden="true" />
          )}
          {message.pinned ? 'Quitar de fijados' : 'Fijar en el canal'}
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          closeMenu()
          onSave(message)
        }}
      >
        {message.saved ? (
          <BookmarkCheck size={15} aria-hidden="true" />
        ) : (
          <Bookmark size={15} aria-hidden="true" />
        )}
        {message.saved ? 'Editar guardado' : 'Guardar mensaje'}
      </button>
      {onRemind && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            closeMenu()
            onRemind(message)
          }}
        >
          <Bell size={15} aria-hidden="true" />
          Recordarme este mensaje
        </button>
      )}
      {isOwner && (
        <button type="button" role="menuitem" onClick={beginEdit}>
          <Pencil size={15} aria-hidden="true" />
          Editar mensaje
        </button>
      )}
      {(isOwner || canModerate) && (
        <>
          <div className="msg-menu-sep" />
          <button
            type="button"
            role="menuitem"
            className="is-danger"
            onClick={() => {
              closeMenu()
              onDelete(message)
            }}
          >
            <Trash2 size={15} aria-hidden="true" />
            Eliminar mensaje
          </button>
        </>
      )}
    </>
  )

  return (
    <article
      id={`message-${message.id}`}
      className={cn(
        'message',
        grouped && 'is-grouped',
        deleted && 'is-deleted',
        mentionedMe && 'is-mentioned',
        highlight && 'is-highlighted',
        message.status === 'sending' && 'is-sending',
      )}
      aria-label={`Mensaje de ${message.author.name}`}
      onContextMenu={openContextMenu}
    >
      <div className="msg-gutter">
        {!grouped ? (
          <Avatar
            name={message.author.name}
            color={message.author.avatarColor}
            src={message.author.avatarUrl}
            size={38}
            agent={message.author.isAgent}
          />
        ) : (
          <time
            className="msg-gutter-time"
            dateTime={message.createdAt}
            title={formatFullDate(message.createdAt)}
          >
            {formatTime(message.createdAt)}
          </time>
        )}
      </div>

      <div className="msg-main">
        {!grouped && (
          <header className="msg-head">
            <strong className="msg-author">{message.author.name}</strong>
            {!deleted && (
              <StatusChip user={message.author} variant="inline" className="msg-author-status" />
            )}
            {inCall && !deleted && (
              <span className="msg-flag is-call" title="En llamada">
                <PhoneCall size={11} aria-hidden="true" />
                En llamada
              </span>
            )}
            {message.author.isAgent && (
              <span className="msg-flag is-agent" title="Agente de Nexo">
                <Bot size={11} aria-hidden="true" />
                Agente
              </span>
            )}
            {!deleted && isDndActive(message.author.dndUntil) && (
              <span className="msg-flag is-dnd" title="No molestar">
                <Moon size={11} aria-hidden="true" />
                No molestar
              </span>
            )}
            {message.author.title && <span className="msg-role">{message.author.title}</span>}
            <time
              className="msg-time"
              dateTime={message.createdAt}
              title={formatFullDate(message.createdAt)}
            >
              {formatTime(message.createdAt)}
            </time>
            {message.editedAt && !deleted && <span className="msg-edited">editado</span>}
            {message.pinned && !deleted && (
              <span className="msg-flag is-pinned" title="Fijado en el canal">
                <Pin size={11} aria-hidden="true" />
                Fijado
              </span>
            )}
            {message.saved && !deleted && (
              <span className="msg-flag is-saved" title="Guardado en tu lista">
                <BookmarkCheck size={11} aria-hidden="true" />
                Guardado
              </span>
            )}
          </header>
        )}

        {deleted ? (
          <p className="msg-deleted">Este mensaje se eliminó.</p>
        ) : editing ? (
          <div className="msg-edit">
            <textarea
              ref={editRef}
              value={editText}
              onChange={(event) => setEditText(event.target.value)}
              onKeyDown={onEditKeyDown}
              rows={Math.min(8, Math.max(2, editText.split('\n').length))}
              maxLength={4000}
              aria-label="Editar mensaje"
            />
            <div className="msg-edit-actions">
              <span>Enter para guardar · Esc para cancelar</span>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={cancelEdit}
                disabled={savingEdit}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => void saveEdit()}
                disabled={savingEdit || !editText.trim()}
              >
                {savingEdit ? (
                  <LoaderCircle size={14} className="spin" aria-hidden="true" />
                ) : (
                  <Check size={14} aria-hidden="true" />
                )}
                Guardar
              </button>
            </div>
          </div>
        ) : (
          <>
            {message.content && (
              <div className="msg-content">
                <RichText content={message.content} mentionNames={mentionNames} />
                {message.status === 'sending' && (
                  <span className="msg-status">
                    <LoaderCircle size={12} className="spin" aria-hidden="true" />
                    Enviando…
                  </span>
                )}
              </div>
            )}
            <AttachmentList attachments={message.attachments} />
            <ChatEmbeds message={message} members={members} onOpenAppLink={onOpenAppLink} />
            {grouped && (message.editedAt || message.pinned || message.saved) && (
              <div className="msg-inline-meta">
                {message.editedAt && <span className="msg-edited">editado</span>}
                {message.pinned && (
                  <span className="msg-flag is-pinned" title="Fijado en el canal">
                    <Pin size={11} aria-hidden="true" />
                    Fijado
                  </span>
                )}
                {message.saved && (
                  <span className="msg-flag is-saved" title="Guardado en tu lista">
                    <BookmarkCheck size={11} aria-hidden="true" />
                    Guardado
                  </span>
                )}
              </div>
            )}
          </>
        )}

        {!deleted && message.reactions.length > 0 && (
          <div className="reactions">
            {message.reactions.map((reaction) => {
              const custom =
                reaction.emoji.startsWith(':') && reaction.emoji.endsWith(':')
                  ? customEmojis.get(reaction.emoji.slice(1, -1))
                  : undefined
              return (
                <button
                  key={reaction.emoji}
                  type="button"
                  className={cn('reaction-chip', reaction.reacted && 'is-reacted')}
                  onClick={() => onReact(message.id, reaction.emoji)}
                  disabled={readOnly}
                  aria-pressed={reaction.reacted}
                  title={`${reaction.emoji} ${reactionNames(reaction.userIds)}`}
                >
                  {custom ? (
                    <img
                      className="custom-emoji reaction-custom"
                      src={custom.url}
                      alt={`:${custom.name}:`}
                      loading="lazy"
                      draggable={false}
                    />
                  ) : (
                    <span>{reaction.emoji}</span>
                  )}
                  <span>{reaction.count}</span>
                </button>
              )
            })}
            {!readOnly && (
              <span className="reactions-quick-wrap">
                <button
                  type="button"
                  className="reaction-add"
                  onClick={() => setEmojiOpen((current) => !current)}
                  aria-label="Añadir reacción"
                  title="Añadir reacción"
                >
                  <SmilePlus size={14} />
                </button>
                {emojiOpen && (
                  <EmojiPicker
                    onPick={(emoji) => onReact(message.id, emoji)}
                    onClose={() => setEmojiOpen(false)}
                  />
                )}
              </span>
            )}
          </div>
        )}

        {!inThread && !deleted && message.replyCount > 0 && (
          <button type="button" className="thread-link" onClick={() => onOpenThread?.(message.id)}>
            <MessageCircle size={15} aria-hidden="true" />
            <span>
              <strong>{message.replyCount}</strong>{' '}
              {message.replyCount === 1 ? 'respuesta' : 'respuestas'}
            </span>
            {message.lastReplyAt && <em>· última {formatRelativeShort(message.lastReplyAt)}</em>}
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        )}
      </div>

      {!deleted && !editing && !readOnly && (
        <div className={cn('msg-actions', (emojiOpen || menuOpen) && 'is-pinned')}>
          <button
            type="button"
            className="msg-action"
            onClick={() => setEmojiOpen((current) => !current)}
            aria-label="Reaccionar"
            title="Reaccionar"
          >
            <SmilePlus size={15} />
          </button>
          {!inThread && (
            <button
              type="button"
              className="msg-action"
              onClick={() => onOpenThread?.(message.id)}
              aria-label="Responder en hilo"
              title="Responder en hilo"
            >
              <Reply size={15} />
            </button>
          )}
          <button
            type="button"
            className="msg-action"
            onClick={() => {
              setMenuPos(null)
              setMenuOpen((current) => !current)
            }}
            aria-label="Más acciones"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title="Más acciones"
          >
            <MoreHorizontal size={16} />
          </button>
          {emojiOpen && (
            <EmojiPicker
              align="right"
              onPick={(emoji) => onReact(message.id, emoji)}
              onClose={() => setEmojiOpen(false)}
            />
          )}
          {menuOpen && !menuPos && (
            <>
              <button
                type="button"
                className="popover-backdrop"
                aria-label="Cerrar menú del mensaje"
                onClick={closeMenu}
              />
              <div className="msg-menu" role="menu">
                {renderMenuItems()}
              </div>
            </>
          )}
        </div>
      )}
      {menuOpen &&
        menuPos &&
        createPortal(
          <>
            <button
              type="button"
              className="popover-backdrop"
              aria-label="Cerrar menú del mensaje"
              onClick={closeMenu}
            />
            <div
              className="msg-menu is-floating"
              role="menu"
              style={{ left: menuPos.x, top: menuPos.y }}
            >
              {renderMenuItems()}
            </div>
          </>,
          document.body,
        )}
    </article>
  )
})
