import type {
  AgentApproval,
  BootstrapResponse,
  CallSnapshot,
  ChannelSummary,
  Message,
  User,
  UserSummary,
} from '@nexo/shared'
import {
  CalendarClock,
  ChevronUp,
  FileText,
  Hash,
  ListChecks,
  LoaderCircle,
  Lock,
  Menu,
  PhoneCall,
  Pin,
  Search,
  Sparkles,
  Star,
  Users,
} from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import type { AppLinkType } from '../lib/app-links'
import { cn } from '../lib/format'
import { formatDayLabel, formatFullDate, isSameDay } from '../lib/time'
import { AgentStream, type AgentStreamState } from './AgentStream'
import { Avatar } from './Avatar'
import { Composer } from './Composer'
import { MessageItem } from './MessageItem'

interface ChatViewProps {
  channel: ChannelSummary | null
  me: User
  boot: BootstrapResponse
  messages: Message[]
  hasMore: boolean
  loading: boolean
  loadingOlder: boolean
  onlineIds: Set<string>
  typingUsers: UserSummary[]
  agentTurns: AgentStreamState[]
  approvals: AgentApproval[]
  onDecideApproval: (approvalId: string, optionId: string) => Promise<void>
  onCancelTurn: (turnId: string) => Promise<void>
  highlightMessageId: string | null
  unreadMarkerSeq: number | null
  isFavorite: boolean
  onToggleFavorite: () => void
  onOpenSidebar: () => void
  onOpenMembers: () => void
  onOpenPinned: () => void
  inCallIds: Set<string>
  activeCall: CallSnapshot | null
  inCall: boolean
  onCall: () => void
  onOpenNote: () => void
  onOpenLists: () => void
  onOpenScheduled: () => void
  onSearchInChannel: () => void
  onSend: (
    content: string,
    files: File[],
    embed?: { type: 'note' | 'list'; id: string } | null,
  ) => Promise<boolean>
  onScheduleMessage: (
    content: string,
    scheduledFor: string,
    embed?: { type: 'note' | 'list'; id: string } | null,
    parentId?: string | null,
  ) => Promise<boolean>
  onRemind: (message: Message) => void
  onOpenAppLink: (type: AppLinkType, id: string) => void
  onLoadOlder: () => void
  onReact: (messageId: string, emoji: string) => void
  onOpenThread: (messageId: string) => void
  onEdit: (messageId: string, content: string) => Promise<boolean>
  onDelete: (message: Message) => void
  onPin: (message: Message) => void
  onSave: (message: Message) => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
  onTyping: () => void
  onStopTyping: () => void
}

export function ChatView({
  channel,
  me,
  boot,
  messages,
  hasMore,
  loading,
  loadingOlder,
  onlineIds,
  typingUsers,
  agentTurns,
  approvals,
  onDecideApproval,
  onCancelTurn,
  highlightMessageId,
  unreadMarkerSeq,
  isFavorite,
  onToggleFavorite,
  onOpenSidebar,
  onOpenMembers,
  onOpenPinned,
  inCallIds,
  activeCall,
  inCall,
  onCall,
  onOpenNote,
  onOpenLists,
  onOpenScheduled,
  onSearchInChannel,
  onSend,
  onScheduleMessage,
  onRemind,
  onOpenAppLink,
  onLoadOlder,
  onReact,
  onOpenThread,
  onEdit,
  onDelete,
  onPin,
  onSave,
  onToast,
  onTyping,
  onStopTyping,
}: ChatViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const lastChannelRef = useRef<string | null>(null)
  const streamKeyRef = useRef('')
  const prevCountRef = useRef(0)
  const olderRef = useRef({ active: false, height: 0, top: 0 })

  const mentionNames = useMemo(
    () => [
      ...new Set(boot.members.map((member) => member.name.trim().split(/\s+/)[0] ?? member.name)),
    ],
    [boot.members],
  )
  const channelStreams = useMemo(
    () =>
      agentTurns
        .filter((turn) => turn.channelId === channel?.id && turn.parentId === null)
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt)),
    [agentTurns, channel?.id],
  )
  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    if (channelStreams.length === 0) {
      streamKeyRef.current = ''
      return
    }
    const key = channelStreams.map((turn) => turn.id).join(',')
    const started = key !== streamKeyRef.current
    streamKeyRef.current = key
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 260
    if (started || nearBottom) element.scrollTo({ top: element.scrollHeight, behavior: 'instant' })
  }, [channelStreams])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    if (loadingOlder) {
      olderRef.current = { active: true, height: element.scrollHeight, top: element.scrollTop }
      return
    }
    if (olderRef.current.active) {
      const previous = olderRef.current
      olderRef.current.active = false
      element.scrollTop = previous.top + (element.scrollHeight - previous.height)
      prevCountRef.current = messages.length
    }
  }, [loadingOlder, messages.length])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const channelChanged = lastChannelRef.current !== (channel?.id ?? null)
    if (channelChanged) {
      lastChannelRef.current = channel?.id ?? null
      prevCountRef.current = messages.length
      element.scrollTo({ top: element.scrollHeight, behavior: 'instant' })
      return
    }
    if (loadingOlder || olderRef.current.active) {
      prevCountRef.current = messages.length
      return
    }
    if (highlightMessageId && messages.some((message) => message.id === highlightMessageId)) {
      const target = document.getElementById(`message-${highlightMessageId}`)
      if (target) {
        target.scrollIntoView({ block: 'center' })
        prevCountRef.current = messages.length
        return
      }
    }
    if (messages.length > prevCountRef.current) {
      const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 240
      const latest = messages[messages.length - 1]
      const isOwn = latest?.author.id === me.id
      if (prevCountRef.current === 0) {
        element.scrollTo({ top: element.scrollHeight, behavior: 'instant' })
      } else if (nearBottom || isOwn) {
        element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' })
      }
    } else if (messages.length < prevCountRef.current) {
      const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 160
      if (nearBottom) element.scrollTop = element.scrollHeight
    }
    prevCountRef.current = messages.length
  }, [messages, channel?.id, me.id, loadingOlder, highlightMessageId])

  const typingLabel = (() => {
    const names = typingUsers
      .filter((user) => user.id !== me.id)
      .map((user) => user.name.trim().split(/\s+/)[0] ?? user.name)
    if (names.length === 0) return null
    if (names.length === 1) return `${names[0]} está escribiendo`
    if (names.length === 2) return `${names[0]} y ${names[1]} están escribiendo`
    return 'Varias personas están escribiendo'
  })()

  if (!channel) {
    return (
      <section className="chat-column" aria-label="Conversación">
        <div className="chat-empty">
          <span className="chat-empty-mark">
            <Sparkles size={26} aria-hidden="true" />
          </span>
          <h2>Elige una conversación</h2>
          <p>Selecciona un canal o un mensaje directo en la barra lateral para empezar.</p>
          <button type="button" className="btn-secondary" onClick={onOpenSidebar}>
            <Menu size={16} aria-hidden="true" />
            Abrir navegación
          </button>
        </div>
      </section>
    )
  }

  const isDm = channel.kind === 'dm'
  const dmOnline = channel.dmUserId ? onlineIds.has(channel.dmUserId) : false
  const createdLabel = formatDayLabel(channel.createdAt)
  const placeholder = isDm ? `Mensaje para ${channel.name}` : `Mensaje en #${channel.name}`
  const channelMembers = isDm
    ? []
    : boot.members.filter((member) => channel.memberIds.includes(member.id))
  const previewMembers = [...channelMembers]
    .sort((left, right) => {
      const leftOnline = onlineIds.has(left.id) ? 0 : 1
      const rightOnline = onlineIds.has(right.id) ? 0 : 1
      return leftOnline - rightOnline || left.name.localeCompare(right.name, 'es')
    })
    .slice(0, 3)

  const renderList = () => {
    let unreadShown = unreadMarkerSeq === null
    const nodes = []

    if (!hasMore && !loading && messages.length > 0) {
      nodes.push(
        <div className="channel-intro" key="channel-intro">
          <span className={cn('channel-intro-icon', isDm && 'is-dm')}>
            {isDm ? (
              <Avatar
                name={channel.dmUser?.name ?? channel.name}
                color={channel.dmUser?.avatarColor}
                size={44}
                agent={channel.dmUser?.isAgent}
              />
            ) : channel.kind === 'private' ? (
              <Lock size={22} aria-hidden="true" />
            ) : (
              <Hash size={24} aria-hidden="true" />
            )}
          </span>
          <div>
            <h2>{isDm ? channel.name : `#${channel.name}`}</h2>
            <p>
              {isDm
                ? `Este es el inicio de tu conversación con ${channel.name}. Lo que compartáis aquí solo lo veis vosotros.`
                : channel.description || 'Un canal para conversar, compartir y avanzar.'}
            </p>
            <span className="channel-intro-meta">
              {isDm
                ? (channel.dmUser?.title ?? (dmOnline ? 'En línea' : 'Sin conexión'))
                : `${channel.kind === 'private' ? 'Canal privado' : 'Canal público'} · Creado ${createdLabel.toLowerCase()} · ${channel.memberCount} ${channel.memberCount === 1 ? 'miembro' : 'miembros'}`}
            </span>
            <div className="channel-intro-actions">
              <button type="button" className="intro-chip" onClick={onOpenMembers}>
                <Users size={14} aria-hidden="true" />
                {isDm
                  ? 'Ver conversación'
                  : `${channel.memberCount} ${channel.memberCount === 1 ? 'miembro' : 'miembros'}`}
              </button>
              {!isDm && channel.pinnedCount > 0 && (
                <button type="button" className="intro-chip" onClick={onOpenPinned}>
                  <Pin size={14} aria-hidden="true" />
                  {channel.pinnedCount} {channel.pinnedCount === 1 ? 'fijado' : 'fijados'}
                </button>
              )}
              <button type="button" className="intro-chip" onClick={onSearchInChannel}>
                <Search size={14} aria-hidden="true" />
                Buscar aquí
              </button>
            </div>
          </div>
        </div>,
      )
    }

    messages.forEach((message, index) => {
      const previous = index > 0 ? messages[index - 1] : undefined
      const dateBreak = !previous || !isSameDay(previous.createdAt, message.createdAt)
      let showUnread = false
      if (!unreadShown && unreadMarkerSeq !== null && message.seq >= unreadMarkerSeq) {
        showUnread = true
        unreadShown = true
      }
      const grouped = Boolean(
        previous &&
          !dateBreak &&
          !showUnread &&
          previous.author.id === message.author.id &&
          !previous.deletedAt &&
          !message.deletedAt &&
          new Date(message.createdAt).getTime() - new Date(previous.createdAt).getTime() <
            5 * 60 * 1000,
      )

      if (dateBreak) {
        nodes.push(
          <div className="date-sep" key={`date-${message.id}`}>
            <span title={formatFullDate(message.createdAt)}>
              {formatDayLabel(message.createdAt)}
            </span>
          </div>,
        )
      }
      if (showUnread) {
        nodes.push(
          <div className="unread-sep" key={`unread-${message.id}`}>
            <span>Mensajes nuevos</span>
          </div>,
        )
      }
      nodes.push(
        <MessageItem
          key={message.id}
          message={message}
          me={me}
          members={boot.members}
          mentionNames={mentionNames}
          grouped={grouped}
          highlight={highlightMessageId === message.id}
          inCall={inCallIds.has(message.author.id)}
          onReact={onReact}
          onOpenThread={onOpenThread}
          onEdit={onEdit}
          onDelete={onDelete}
          onPin={onPin}
          onSave={onSave}
          onRemind={onRemind}
          onOpenAppLink={onOpenAppLink}
          onToast={onToast}
        />,
      )
    })

    for (const turn of channelStreams) {
      nodes.push(
        <AgentStream
          key={`stream-${turn.id}`}
          turn={turn}
          member={boot.members.find((member) => member.id === turn.agentId)}
          approvals={approvals.filter((approval) => approval.turnId === turn.id)}
          mentionNames={mentionNames}
          onDecideApproval={onDecideApproval}
          onCancelTurn={onCancelTurn}
        />,
      )
    }

    return nodes
  }

  const callFull = Boolean(
    activeCall && activeCall.participants.length >= activeCall.maxParticipants,
  )
  const callLabel = activeCall
    ? inCall
      ? 'Volver a la llamada'
      : callFull
        ? `Llamada completa (${activeCall.maxParticipants} de ${activeCall.maxParticipants})`
        : 'Unirse a la llamada'
    : isDm
      ? `Iniciar llamada con ${channel.name}`
      : 'Iniciar llamada en este canal'
  const callButtonDisabled = Boolean(activeCall && !inCall && callFull)

  return (
    <section className="chat-column" aria-label={`Conversación con ${channel.name}`}>
      <header className="chat-head">
        <button
          type="button"
          className="icon-btn chat-menu-btn"
          onClick={onOpenSidebar}
          aria-label="Abrir navegación"
        >
          <Menu size={20} />
        </button>
        <div className="chat-head-title">
          {isDm ? (
            <Avatar
              name={channel.dmUser?.name ?? channel.name}
              color={channel.dmUser?.avatarColor}
              size={32}
              presence={channel.dmUserId ? (dmOnline ? 'online' : 'offline') : null}
              agent={channel.dmUser?.isAgent}
            />
          ) : (
            <span className="chat-head-hash" aria-hidden="true">
              {channel.kind === 'private' ? <Lock size={17} /> : <Hash size={19} />}
            </span>
          )}
          <div className="chat-head-text">
            <div className="chat-head-line">
              <h1>{channel.name}</h1>
              {!isDm && (
                <button
                  type="button"
                  className={cn('head-star', isFavorite && 'is-favorite')}
                  onClick={onToggleFavorite}
                  aria-pressed={isFavorite}
                  aria-label={isFavorite ? 'Quitar canal de favoritos' : 'Añadir canal a favoritos'}
                  title={isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                >
                  <Star size={15} fill={isFavorite ? 'currentColor' : 'none'} aria-hidden="true" />
                </button>
              )}
            </div>
            <p>
              {isDm
                ? [
                    channel.dmUserId ? (dmOnline ? 'En línea' : 'Sin conexión') : '',
                    channel.dmUser?.statusEmoji || channel.dmUser?.statusText
                      ? [channel.dmUser?.statusEmoji, channel.dmUser?.statusText]
                          .filter(Boolean)
                          .join(' ')
                      : channel.dmUser?.title,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : channel.description ||
                  (channel.kind === 'private' ? 'Canal privado' : 'Canal público')}
            </p>
          </div>
        </div>
        <div className="chat-head-actions">
          <button
            type="button"
            className={cn('icon-btn head-feature head-call', activeCall && 'is-live')}
            onClick={onCall}
            disabled={callButtonDisabled}
            aria-label={callLabel}
            title={callLabel}
          >
            <PhoneCall size={17} />
          </button>
          <button
            type="button"
            className="icon-btn head-feature"
            onClick={onOpenNote}
            aria-label="Abrir nota del canal"
            title="Nota del canal"
          >
            <FileText size={17} />
          </button>
          <button
            type="button"
            className="icon-btn head-feature"
            onClick={onOpenLists}
            aria-label="Abrir listas del canal"
            title="Listas del canal"
          >
            <ListChecks size={17} />
          </button>
          <button
            type="button"
            className="icon-btn head-feature"
            onClick={onOpenScheduled}
            aria-label="Abrir mensajes programados y recordatorios"
            title="Programados y recordatorios"
          >
            <CalendarClock size={17} />
          </button>
          <button
            type="button"
            className={cn('icon-btn head-pinned', channel.pinnedCount > 0 && 'has-pins')}
            onClick={onOpenPinned}
            aria-label={`Ver mensajes fijados (${channel.pinnedCount})`}
            title="Mensajes fijados"
          >
            <Pin size={17} />
            {channel.pinnedCount > 0 && <span>{channel.pinnedCount}</span>}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onSearchInChannel}
            aria-label="Buscar en este canal"
            title="Buscar en este canal"
          >
            <Search size={18} />
          </button>
          <button
            type="button"
            className="head-members"
            onClick={onOpenMembers}
            aria-label={`Ver personas (${channel.memberCount})`}
            title="Ver personas del canal"
          >
            {previewMembers.length > 0 ? (
              <span className="head-avatar-stack" aria-hidden="true">
                {previewMembers.map((member) => (
                  <Avatar
                    key={member.id}
                    name={member.name}
                    color={member.avatarColor}
                    size={22}
                    agent={member.isAgent}
                  />
                ))}
              </span>
            ) : (
              <Users size={17} aria-hidden="true" />
            )}
            <span className="head-members-count">{channel.memberCount}</span>
          </button>
        </div>
      </header>

      {activeCall && (
        <div className="call-banner" role="status">
          <span className="call-banner-icon" aria-hidden="true">
            <PhoneCall size={16} />
          </span>
          <div className="call-banner-body">
            <strong>
              {inCall
                ? 'Estás en una llamada en esta conversación'
                : activeCall.participants.length === 1
                  ? 'Hay una llamada en curso'
                  : `Llamada en curso · ${activeCall.participants.length} personas`}
            </strong>
            <span>
              {activeCall.participants.map((participant) => participant.name).join(', ')}
              {callFull && !inCall
                ? ` · Llamada completa (${activeCall.maxParticipants} de ${activeCall.maxParticipants}). No caben más participantes.`
                : ` · Máximo ${activeCall.maxParticipants} participantes`}
            </span>
          </div>
          <button
            type="button"
            className={cn('btn-sm', inCall ? 'btn-primary' : 'btn-secondary')}
            onClick={onCall}
            disabled={callButtonDisabled}
            title={callButtonDisabled ? 'La llamada alcanzó el límite de participantes' : callLabel}
          >
            {inCall ? 'Volver a la llamada' : callFull ? 'Completa' : 'Unirse'}
          </button>
        </div>
      )}

      <div className="messages-scroll" ref={scrollRef} tabIndex={-1}>
        <div className="messages-inner">
          {hasMore && (
            <div className="load-older-wrap">
              <button
                type="button"
                className="btn-ghost btn-sm load-older"
                onClick={onLoadOlder}
                disabled={loadingOlder}
              >
                {loadingOlder ? (
                  <LoaderCircle size={14} className="spin" aria-hidden="true" />
                ) : (
                  <ChevronUp size={15} aria-hidden="true" />
                )}
                {loadingOlder ? 'Cargando…' : 'Cargar mensajes anteriores'}
              </button>
            </div>
          )}

          {loading && messages.length === 0 ? (
            <div className="msg-skeletons" role="status" aria-label="Cargando mensajes">
              {[0, 1, 2, 3].map((item) => (
                <div className="msg-skeleton" key={item}>
                  <span className="skeleton skeleton-avatar" />
                  <div>
                    <span className="skeleton skeleton-line skeleton-line-short" />
                    <span className="skeleton skeleton-line" />
                    <span className="skeleton skeleton-line skeleton-line-medium" />
                  </div>
                </div>
              ))}
            </div>
          ) : messages.length === 0 && channelStreams.length === 0 ? (
            <div className="channel-blank">
              <span className={cn('channel-intro-icon channel-intro-icon-large', isDm && 'is-dm')}>
                {isDm ? (
                  <Avatar
                    name={channel.dmUser?.name ?? channel.name}
                    color={channel.dmUser?.avatarColor}
                    size={48}
                    agent={channel.dmUser?.isAgent}
                  />
                ) : channel.kind === 'private' ? (
                  <Lock size={26} aria-hidden="true" />
                ) : (
                  <Hash size={28} aria-hidden="true" />
                )}
              </span>
              <h2>{isDm ? channel.name : `Bienvenido a #${channel.name}`}</h2>
              <p>
                {isDm
                  ? `Este es el inicio de tu conversación con ${channel.name}. Di hola para romper el hielo.`
                  : channel.description ||
                    'Este canal está listo. Escribe el primer mensaje y empieza la conversación.'}
              </p>
              <div className="blank-tips">
                <span>
                  <kbd>Enter</kbd> envía
                </span>
                <span>
                  <kbd>Shift</kbd> + <kbd>Enter</kbd> nueva línea
                </span>
                <span>
                  <strong>**texto**</strong> para destacar
                </span>
              </div>
            </div>
          ) : (
            renderList()
          )}
        </div>
      </div>

      <div className="typing-line" aria-live="polite">
        {typingLabel && (
          <span className="typing-indicator">
            <i className="typing-dots" aria-hidden="true">
              <b />
              <b />
              <b />
            </i>
            {typingLabel}…
          </span>
        )}
      </div>

      <div className="composer-dock">
        <Composer
          key={channel.id}
          placeholder={placeholder}
          draftKey={`channel-${channel.id}`}
          members={boot.members}
          currentUserId={me.id}
          channelId={channel.id}
          onSend={onSend}
          onSchedule={(content, scheduledFor, embed) =>
            onScheduleMessage(content, scheduledFor, embed)
          }
          onTyping={onTyping}
          onStopTyping={onStopTyping}
        />
      </div>
    </section>
  )
}
