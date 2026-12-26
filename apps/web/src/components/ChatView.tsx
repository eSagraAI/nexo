import type {
  AgentApproval,
  BootstrapResponse,
  CallSnapshot,
  ChannelSummary,
  DraftSummary,
  Message,
  NotificationMode,
  User,
  UserSummary,
} from '@nexo/shared'
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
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
  ShieldCheck,
  Sparkles,
  Star,
  Users,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppLinkType } from '../lib/app-links'
import { cn } from '../lib/format'
import { NOTIFICATION_LEVEL_LABEL } from '../lib/notifications'
import { activeStatus, useStatusNow } from '../lib/status'
import { formatDayLabel, formatFullDate, isSameDay } from '../lib/time'
import { AgentStream, type AgentStreamState } from './AgentStream'
import { Avatar } from './Avatar'
import { Composer } from './Composer'
import { HeaderMoreMenu } from './HeaderMoreMenu'
import { MessageItem } from './MessageItem'

interface ScrollAnchor {
  messageId: string
  offset: number
}

interface StoredScrollAnchor extends ScrollAnchor {
  ownerId: string
  workspaceId: string
  channelId: string
}

function scrollMemoryKey(ownerId: string, workspaceId: string, channelId: string): string {
  return `nexo.scroll.${ownerId}.${workspaceId}.${channelId}`
}

function readScrollAnchor(
  ownerId: string,
  workspaceId: string,
  channelId: string,
): ScrollAnchor | null {
  try {
    const raw = localStorage.getItem(scrollMemoryKey(ownerId, workspaceId, channelId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as { messageId?: unknown; offset?: unknown }
    if (typeof parsed.messageId === 'string' && typeof parsed.offset === 'number') {
      return { messageId: parsed.messageId, offset: parsed.offset }
    }
  } catch {
    // Sin acceso al almacenamiento local.
  }
  return null
}

function writeScrollAnchor(
  ownerId: string,
  workspaceId: string,
  channelId: string,
  anchor: ScrollAnchor,
): void {
  try {
    localStorage.setItem(scrollMemoryKey(ownerId, workspaceId, channelId), JSON.stringify(anchor))
  } catch {
    // Sin acceso al almacenamiento local.
  }
}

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
  onDraftStateChange?: (
    channelId: string,
    threadId: string | null,
    draft: DraftSummary | null,
  ) => void
  unreadMarkerSeq: number | null
  unreadCount: number
  onLoadUnread?: (seq: number) => Promise<void>
  isFavorite: boolean
  onToggleFavorite: () => void
  canManageChannel: boolean
  onOpenChannelPermissions: () => void
  onToggleArchive: () => void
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
  notificationMode: NotificationMode
  onSetNotificationMode: (mode: NotificationMode) => void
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
  onDraftStateChange,
  unreadMarkerSeq,
  unreadCount,
  onLoadUnread,
  isFavorite,
  onToggleFavorite,
  canManageChannel,
  onOpenChannelPermissions,
  onToggleArchive,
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
  notificationMode,
  onSetNotificationMode,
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
  const statusNow = useStatusNow()
  const lastChannelRef = useRef<string | null>(null)
  const lastOwnerRef = useRef('')
  const streamKeyRef = useRef('')
  const prevCountRef = useRef(0)
  const olderRef = useRef({ active: false, height: 0, top: 0 })
  const pendingRestoreRef = useRef<{ anchor: ScrollAnchor | null } | null>(null)
  const unreadScrollPendingRef = useRef(false)
  const [dismissedUnreadKey, setDismissedUnreadKey] = useState<string | null>(null)
  const scrollMemoryTimerRef = useRef<number | null>(null)
  const memoryRafRef = useRef<number>(0)
  const latestAnchorRef = useRef<StoredScrollAnchor | null>(null)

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

  const ownerKey = `${me.id}:${boot.workspace.id}`

  const flushPendingAnchor = useCallback(() => {
    if (scrollMemoryTimerRef.current !== null) {
      window.clearTimeout(scrollMemoryTimerRef.current)
      scrollMemoryTimerRef.current = null
    }
    const pending = latestAnchorRef.current
    latestAnchorRef.current = null
    if (pending) {
      writeScrollAnchor(pending.ownerId, pending.workspaceId, pending.channelId, {
        messageId: pending.messageId,
        offset: pending.offset,
      })
    }
  }, [])

  useEffect(() => {
    return () => {
      if (memoryRafRef.current) window.cancelAnimationFrame(memoryRafRef.current)
      flushPendingAnchor()
    }
  }, [flushPendingAnchor])

  const handleScroll = () => {
    if (!channel || memoryRafRef.current) return
    const channelId = channel.id
    const ownerId = me.id
    const workspaceId = boot.workspace.id
    memoryRafRef.current = window.requestAnimationFrame(() => {
      memoryRafRef.current = 0
      const element = scrollRef.current
      if (!element || lastChannelRef.current !== channelId) return
      const containerTop = element.getBoundingClientRect().top
      const nodes = element.querySelectorAll<HTMLElement>('.message[id^="message-"]')
      let anchor: ScrollAnchor | null = null
      for (const node of nodes) {
        const rect = node.getBoundingClientRect()
        if (rect.bottom > containerTop + 4) {
          anchor = {
            messageId: node.id.slice('message-'.length),
            offset: Math.round(rect.top - containerTop),
          }
          break
        }
      }
      if (!anchor && nodes.length > 0) {
        const last = nodes[nodes.length - 1]
        if (last) {
          anchor = {
            messageId: last.id.slice('message-'.length),
            offset: Math.round(last.getBoundingClientRect().top - containerTop),
          }
        }
      }
      if (!anchor) return
      latestAnchorRef.current = { ownerId, workspaceId, channelId, ...anchor }
      if (scrollMemoryTimerRef.current !== null) {
        window.clearTimeout(scrollMemoryTimerRef.current)
      }
      scrollMemoryTimerRef.current = window.setTimeout(() => {
        scrollMemoryTimerRef.current = null
        const pending = latestAnchorRef.current
        latestAnchorRef.current = null
        if (pending) {
          writeScrollAnchor(pending.ownerId, pending.workspaceId, pending.channelId, {
            messageId: pending.messageId,
            offset: pending.offset,
          })
        }
      }, 180)
    })
  }

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    if (!channel) return
    const channelId = channel.id
    if (lastOwnerRef.current !== ownerKey) {
      flushPendingAnchor()
      lastOwnerRef.current = ownerKey
      lastChannelRef.current = null
      pendingRestoreRef.current = null
      unreadScrollPendingRef.current = false
    }
    const channelChanged = lastChannelRef.current !== channelId
    if (channelChanged) {
      flushPendingAnchor()
      lastChannelRef.current = channelId
      prevCountRef.current = 0
      unreadScrollPendingRef.current = false
      pendingRestoreRef.current = {
        anchor: readScrollAnchor(me.id, boot.workspace.id, channelId),
      }
    }
    if (loadingOlder || olderRef.current.active) {
      prevCountRef.current = messages.length
      return
    }
    if (unreadScrollPendingRef.current) {
      prevCountRef.current = messages.length
      return
    }
    const restore = pendingRestoreRef.current
    if (restore) {
      if (loading && messages.length === 0) return
      if (messages.length === 0) {
        pendingRestoreRef.current = null
        prevCountRef.current = 0
        return
      }
      if (highlightMessageId && messages.some((message) => message.id === highlightMessageId)) {
        const target = document.getElementById(`message-${highlightMessageId}`)
        if (target) {
          target.scrollIntoView({ block: 'center' })
          pendingRestoreRef.current = null
          prevCountRef.current = messages.length
          return
        }
      }
      if (restore.anchor) {
        const target = document.getElementById(`message-${restore.anchor.messageId}`)
        if (target) {
          const containerRect = element.getBoundingClientRect()
          const targetRect = target.getBoundingClientRect()
          element.scrollTop += targetRect.top - containerRect.top - restore.anchor.offset
          pendingRestoreRef.current = null
          prevCountRef.current = messages.length
          return
        }
      }
      if (loading) return
      element.scrollTo({ top: element.scrollHeight, behavior: 'instant' })
      pendingRestoreRef.current = null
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
  }, [
    messages,
    channel,
    me.id,
    boot.workspace.id,
    ownerKey,
    loading,
    loadingOlder,
    highlightMessageId,
    flushPendingAnchor,
  ])

  const unreadMarkerKey =
    channel && unreadMarkerSeq !== null ? `${channel.id}:${unreadMarkerSeq}` : null
  const showUnreadBar = unreadMarkerKey !== null && dismissedUnreadKey !== unreadMarkerKey

  const jumpToUnread = async () => {
    if (!channel || unreadMarkerSeq === null) return
    const markerKey = `${channel.id}:${unreadMarkerSeq}`
    setDismissedUnreadKey(markerKey)
    const firstLoadedSeq = messages[0]?.seq
    const needsAround =
      hasMore &&
      onLoadUnread !== undefined &&
      (firstLoadedSeq === undefined || firstLoadedSeq > unreadMarkerSeq)
    if (needsAround) {
      unreadScrollPendingRef.current = true
      await onLoadUnread(unreadMarkerSeq)
      return
    }
    const separator = document.getElementById(`unread-sep-${channel.id}`)
    if (separator) {
      separator.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    const firstUnread = messages.find((message) => message.seq >= unreadMarkerSeq)
    if (firstUnread) {
      document.getElementById(`message-${firstUnread.id}`)?.scrollIntoView({ block: 'start' })
    }
  }

  useEffect(() => {
    if (!unreadScrollPendingRef.current || unreadMarkerSeq === null || !channel) return
    const separator = document.getElementById(`unread-sep-${channel.id}`)
    if (separator) {
      separator.scrollIntoView({ block: 'center', behavior: 'smooth' })
      unreadScrollPendingRef.current = false
      return
    }
    const firstUnread = messages.find((message) => message.seq >= unreadMarkerSeq)
    if (firstUnread) {
      const target = document.getElementById(`message-${firstUnread.id}`)
      if (target) {
        target.scrollIntoView({ block: 'start' })
        unreadScrollPendingRef.current = false
      }
    }
  }, [messages, channel, unreadMarkerSeq])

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
  const isGroup = isDm && Boolean(channel.dmGroup)
  const archived = Boolean(channel.archived)
  const noWrite = !isDm && channel.myPermissions ? !channel.myPermissions.write : false
  const canUseCalls = boot.myPermissions?.includes('useCalls') ?? true
  const moderatedReadOnly =
    !isDm &&
    !archived &&
    channel.postPermission === 'moderators' &&
    !canManageChannel &&
    channel.createdBy !== me.id
  const dmOnline = !isGroup && channel.dmUserId ? onlineIds.has(channel.dmUserId) : false
  const dmStatus = !isGroup && channel.dmUser ? activeStatus(channel.dmUser, statusNow) : null
  const createdLabel = formatDayLabel(channel.createdAt)
  const placeholder = isDm ? `Mensaje para ${channel.name}` : `Mensaje en #${channel.name}`
  const channelMembers =
    isDm && !isGroup ? [] : boot.members.filter((member) => channel.memberIds.includes(member.id))
  const groupOnlineCount = isGroup
    ? channelMembers.filter((member) => onlineIds.has(member.id)).length
    : 0
  const groupSubtitle = isGroup
    ? `${channel.memberCount} ${channel.memberCount === 1 ? 'persona' : 'personas'}${
        groupOnlineCount > 0 ? ` · ${groupOnlineCount} en línea` : ''
      }`
    : ''
  const groupNames = channelMembers
    .map((member) => (member.id === me.id ? 'tú' : member.name))
    .join(', ')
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
            {!isDm && channel.color && (
              <span
                className="chat-channel-dot"
                style={{ background: channel.color }}
                aria-hidden="true"
              />
            )}
            {isDm ? (
              <Avatar
                name={channel.dmUser?.name ?? channel.name}
                color={channel.dmColor ?? channel.dmUser?.avatarColor}
                src={isGroup ? null : channel.dmUser?.avatarUrl}
                size={44}
                presence={isGroup ? null : dmOnline ? 'online' : 'offline'}
                agent={isGroup ? false : channel.dmUser?.isAgent}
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
                ? isGroup
                  ? `Este es el inicio del grupo. Solo lo veis las ${channel.memberCount} personas que estáis aquí.`
                  : `Este es el inicio de tu conversación con ${channel.name}. Lo que compartáis aquí solo lo veis vosotros.`
                : channel.description || 'Un canal para conversar, compartir y avanzar.'}
            </p>
            <span className="channel-intro-meta">
              {isDm
                ? isGroup
                  ? `Grupo privado · ${groupSubtitle}`
                  : (channel.dmUser?.title ?? (dmOnline ? 'En línea' : 'Sin conexión'))
                : `${channel.kind === 'private' ? 'Canal privado' : 'Canal público'} · Creado ${createdLabel.toLowerCase()} · ${channel.memberCount} ${channel.memberCount === 1 ? 'miembro' : 'miembros'}`}
            </span>
            <div className="channel-intro-actions">
              <button type="button" className="intro-chip" onClick={onOpenMembers}>
                <Users size={14} aria-hidden="true" />
                {isGroup
                  ? `${channel.memberCount} ${channel.memberCount === 1 ? 'miembro' : 'miembros'}`
                  : isDm
                    ? 'Ver conversación'
                    : `${channel.memberCount} ${channel.memberCount === 1 ? 'miembro' : 'miembros'}`}
              </button>
              {(!isDm || isGroup) && channel.pinnedCount > 0 && (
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
          // biome-ignore lint/a11y/useSemanticElements: separador con texto visible dentro del hilo de mensajes
          <div
            className="unread-sep"
            id={`unread-sep-${channel.id}`}
            key={`unread-${message.id}`}
            role="separator"
            aria-label="Mensajes nuevos"
          >
            <span>
              <b className="unread-new-tag">Nuevo</b> · mensajes sin leer
            </span>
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
          readOnly={archived}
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
      ? isGroup
        ? 'Iniciar llamada en el grupo'
        : `Iniciar llamada con ${channel.name}`
      : 'Iniciar llamada en este canal'
  const callButtonDisabled = Boolean(activeCall && !inCall && callFull) || !canUseCalls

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
              color={channel.dmColor ?? channel.dmUser?.avatarColor}
              src={isGroup ? null : channel.dmUser?.avatarUrl}
              size={32}
              presence={
                isGroup ? null : channel.dmUserId ? (dmOnline ? 'online' : 'offline') : null
              }
              agent={isGroup ? false : channel.dmUser?.isAgent}
            />
          ) : (
            <span className="chat-head-hash" aria-hidden="true">
              {channel.kind === 'private' ? <Lock size={17} /> : <Hash size={19} />}
              {channel.color && (
                <span className="chat-channel-dot" style={{ background: channel.color }} />
              )}
            </span>
          )}
          <div className="chat-head-text">
            <div className="chat-head-line">
              <h1>{channel.name}</h1>
              {archived && <span className="forum-kind archived-kind">Archivado</span>}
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
            <p
              title={
                isDm
                  ? isGroup
                    ? groupNames
                    : undefined
                  : channel.description ||
                    (channel.kind === 'private' ? 'Canal privado' : 'Canal público')
              }
            >
              {isDm
                ? isGroup
                  ? groupSubtitle
                  : [
                      channel.dmUserId ? (dmOnline ? 'En línea' : 'Sin conexión') : '',
                      dmStatus?.active ? dmStatus.label : channel.dmUser?.title,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                : channel.description ||
                  (channel.kind === 'private' ? 'Canal privado' : 'Canal público')}
            </p>
          </div>
        </div>
        <div className="chat-head-actions">
          {canManageChannel && !isDm && (
            <button
              type="button"
              className="icon-btn head-feature head-permissions"
              onClick={onOpenChannelPermissions}
              aria-label="Permisos del canal"
              title="Permisos del canal"
            >
              <ShieldCheck size={17} aria-hidden="true" />
            </button>
          )}
          {canManageChannel && (
            <button
              type="button"
              className={cn('icon-btn head-feature head-archive', archived && 'is-live')}
              onClick={onToggleArchive}
              aria-label={archived ? 'Desarchivar canal' : 'Archivar canal'}
              title={archived ? 'Desarchivar canal' : 'Archivar canal'}
            >
              {archived ? <ArchiveRestore size={17} /> : <Archive size={17} />}
            </button>
          )}
          <button
            type="button"
            className={cn('icon-btn head-feature head-call', activeCall && 'is-live')}
            onClick={onCall}
            disabled={callButtonDisabled || archived}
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
            aria-label={
              isGroup
                ? `Ver miembros del grupo (${channel.memberCount})`
                : `Ver personas (${channel.memberCount})`
            }
            title={isGroup ? 'Ver miembros del grupo' : 'Ver personas del canal'}
          >
            {previewMembers.length > 0 ? (
              <span className="head-avatar-stack" aria-hidden="true">
                {previewMembers.map((member) => (
                  <Avatar
                    key={member.id}
                    name={member.name}
                    color={member.avatarColor}
                    src={member.avatarUrl}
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
          <HeaderMoreMenu
            label="Más acciones del canal"
            items={[
              {
                label: isDm
                  ? 'Notificaciones de esta conversación'
                  : 'Notificaciones de este canal',
                heading: true,
              },
              {
                label: NOTIFICATION_LEVEL_LABEL.all,
                checked: notificationMode === 'all',
                onSelect: () => onSetNotificationMode('all'),
              },
              {
                label: NOTIFICATION_LEVEL_LABEL.mentions,
                checked: notificationMode === 'mentions',
                onSelect: () => onSetNotificationMode('mentions'),
              },
              {
                label: NOTIFICATION_LEVEL_LABEL.none,
                checked: notificationMode === 'none',
                onSelect: () => onSetNotificationMode('none'),
              },
              {
                label: 'Acciones',
                heading: true,
                separatorBefore: true,
              },
              {
                label: callLabel,
                icon: <PhoneCall size={16} aria-hidden="true" />,
                onSelect: onCall,
                disabled: callButtonDisabled || archived,
              },
              {
                label: 'Nota del canal',
                icon: <FileText size={16} aria-hidden="true" />,
                onSelect: onOpenNote,
              },
              {
                label: 'Listas del canal',
                icon: <ListChecks size={16} aria-hidden="true" />,
                onSelect: onOpenLists,
              },
              {
                label: 'Programados y recordatorios',
                icon: <CalendarClock size={16} aria-hidden="true" />,
                onSelect: onOpenScheduled,
              },
              {
                label: `Mensajes fijados (${channel.pinnedCount})`,
                icon: <Pin size={16} aria-hidden="true" />,
                onSelect: onOpenPinned,
              },
              ...(canManageChannel
                ? [
                    ...(!isDm
                      ? [
                          {
                            label: 'Permisos del canal',
                            icon: <ShieldCheck size={16} aria-hidden="true" />,
                            onSelect: onOpenChannelPermissions,
                          },
                        ]
                      : []),
                    {
                      label: archived ? 'Desarchivar canal' : 'Archivar canal',
                      icon: archived ? (
                        <ArchiveRestore size={16} aria-hidden="true" />
                      ) : (
                        <Archive size={16} aria-hidden="true" />
                      ),
                      onSelect: onToggleArchive,
                    },
                  ]
                : []),
            ]}
          />
        </div>
      </header>

      {archived && (
        <div className="archived-banner" role="status">
          <Archive size={16} aria-hidden="true" />
          <div className="archived-banner-body">
            <strong>Canal archivado</strong>
            <span>
              Es de solo lectura. Desarchívalo para escribir, reaccionar o iniciar llamadas.
            </span>
          </div>
          {canManageChannel && (
            <button type="button" className="btn-sm btn-secondary" onClick={onToggleArchive}>
              <ArchiveRestore size={14} aria-hidden="true" />
              Desarchivar
            </button>
          )}
        </div>
      )}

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
            title={
              !canUseCalls
                ? 'No tienes permiso para usar llamadas'
                : callButtonDisabled
                  ? 'La llamada alcanzó el límite de participantes'
                  : callLabel
            }
          >
            {inCall ? 'Volver a la llamada' : callFull ? 'Completa' : 'Unirse'}
          </button>
        </div>
      )}

      {showUnreadBar && unreadMarkerSeq !== null && (
        <div className="unread-jump-bar" role="status">
          <span className="unread-jump-text">
            <ArrowDown size={15} aria-hidden="true" />
            {unreadCount > 1 ? `${unreadCount} mensajes nuevos` : '1 mensaje nuevo'}
          </span>
          <button type="button" className="btn-sm btn-primary" onClick={() => void jumpToUnread()}>
            Ir al primer mensaje no leído
          </button>
        </div>
      )}

      <div className="messages-scroll" ref={scrollRef} tabIndex={-1} onScroll={handleScroll}>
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
                {!isDm && channel.color && (
                  <span
                    className="chat-channel-dot"
                    style={{ background: channel.color }}
                    aria-hidden="true"
                  />
                )}
                {isDm ? (
                  <Avatar
                    name={channel.dmUser?.name ?? channel.name}
                    color={channel.dmColor ?? channel.dmUser?.avatarColor}
                    size={48}
                    agent={isGroup ? false : channel.dmUser?.isAgent}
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
                  ? isGroup
                    ? `Este es el inicio del grupo con ${channel.name}. Escribe el primer mensaje para empezar.`
                    : `Este es el inicio de tu conversación con ${channel.name}. Di hola para romper el hielo.`
                  : channel.description ||
                    'Este canal está listo. Escribe el primer mensaje y empieza la conversación.'}
              </p>
              {!archived && (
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
              )}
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

      {noWrite && (
        <div className="readonly-banner" role="status">
          <Lock size={15} aria-hidden="true" />
          <span>
            <strong>No puedes escribir en este canal.</strong> Sus permisos están personalizados;
            puedes leer el historial, las notas y los fijados.
          </span>
        </div>
      )}

      {moderatedReadOnly && !noWrite && (
        <div className="readonly-banner" role="status">
          <Lock size={15} aria-hidden="true" />
          <span>
            <strong>Solo administradores y responsables del canal pueden escribir.</strong> Puedes
            leer el historial, las notas y los fijados.
          </span>
        </div>
      )}

      {!archived && !moderatedReadOnly && !noWrite && (
        <div className="composer-dock">
          <Composer
            key={channel.id}
            placeholder={placeholder}
            draftKey={`channel-${channel.id}`}
            members={boot.members}
            currentUserId={me.id}
            channelId={channel.id}
            syncDraft
            onDraftStateChange={onDraftStateChange}
            onSend={onSend}
            onSchedule={(content, scheduledFor, embed) =>
              onScheduleMessage(content, scheduledFor, embed)
            }
            onTyping={onTyping}
            onStopTyping={onStopTyping}
          />
        </div>
      )}
    </section>
  )
}
