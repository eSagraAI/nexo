import type {
  AgentApproval,
  Attachment,
  BootstrapResponse,
  ChannelSummary,
  ForumAuditEntry,
  ForumPostPermission,
  ForumSort,
  ForumSubscriptionMode,
  ForumTopicDetailResponse,
  ForumTopicState,
  ForumTopicSummary,
  Message,
  User,
  WorkspaceRole,
} from '@nexo/shared'
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowRightLeft,
  Bell,
  BellOff,
  CalendarClock,
  CheckCircle2,
  FileText,
  ListChecks,
  Lock,
  Menu,
  MessagesSquare,
  Pencil,
  Pin,
  Plus,
  Reply,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, api } from '../api'
import type { AppLinkType } from '../lib/app-links'
import { cn } from '../lib/format'
import { FORUM_STATE_LABELS, isForumModerator, parseTagInput } from '../lib/forum'
import { formatFullDate, formatRelativeShort } from '../lib/time'
import { AgentStream, type AgentStreamState } from './AgentStream'
import { Avatar } from './Avatar'
import BookmarkModal from './BookmarkModal'
import { Composer } from './Composer'
import { HeaderMoreMenu } from './HeaderMoreMenu'
import { MessageItem } from './MessageItem'
import { Modal } from './Modal'

interface ForumConfirmRequest {
  title: string
  body: string
  confirmLabel: string
  danger?: boolean
  onConfirm: () => Promise<void>
}

interface ForumViewProps {
  channel: ChannelSummary
  me: User
  boot: BootstrapResponse
  refreshKey: number
  openTopicRequest: { topicId: string; nonce: number } | null
  highlightMessageId?: string | null
  agentTurns: AgentStreamState[]
  approvals: AgentApproval[]
  onDecideApproval: (approvalId: string, optionId: string) => Promise<void>
  onCancelTurn: (turnId: string) => Promise<void>
  isFavorite: boolean
  onToggleFavorite: () => void
  canManageChannel: boolean
  onOpenChannelPermissions: () => void
  onToggleArchive: () => void
  onOpenSidebar: () => void
  onOpenMembers: () => void
  onOpenNote: () => void
  onOpenTopicNote: (topicId: string) => void
  onOpenLists: () => void
  onOpenScheduled: () => void
  onRemind: (message: Message) => void
  onOpenAppLink: (type: AppLinkType, id: string) => void
  onScheduleMessage: (
    content: string,
    scheduledFor: string,
    embed?: { type: 'note' | 'list'; id: string } | null,
    parentId?: string | null,
  ) => Promise<boolean>
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
  onConfirm: (request: ForumConfirmRequest) => void
}

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo completar la acción. Inténtalo de nuevo.'
}

function newClientId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `c-${Date.now()}-${Math.random().toString(36).slice(2)}`
  }
}

const STATE_OPTIONS: Array<{ value: '' | ForumTopicState; label: string }> = [
  { value: '', label: 'Todos los estados' },
  { value: 'open', label: 'Abiertos' },
  { value: 'resolved', label: 'Resueltos' },
  { value: 'closed', label: 'Cerrados' },
]

export default function ForumView({
  channel,
  me,
  boot,
  refreshKey,
  openTopicRequest,
  highlightMessageId = null,
  agentTurns,
  approvals,
  onDecideApproval,
  onCancelTurn,
  isFavorite,
  onToggleFavorite,
  canManageChannel,
  onOpenChannelPermissions,
  onToggleArchive,
  onOpenSidebar,
  onOpenMembers,
  onOpenNote,
  onOpenTopicNote,
  onOpenLists,
  onOpenScheduled,
  onRemind,
  onOpenAppLink,
  onScheduleMessage,
  onToast,
  onConfirm,
}: ForumViewProps) {
  const [topics, setTopics] = useState<ForumTopicSummary[]>([])
  const [tags, setTags] = useState<string[]>([])
  const [topicTotal, setTopicTotal] = useState(0)
  const [topicsLoading, setTopicsLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [tag, setTag] = useState('')
  const [stateFilter, setStateFilter] = useState<'' | ForumTopicState>('')
  const [authorId, setAuthorId] = useState('')
  const [sort, setSort] = useState<ForumSort>('activity')
  const [localVersion, setLocalVersion] = useState(0)

  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ForumTopicDetailResponse | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [bookmarkTarget, setBookmarkTarget] = useState<Message | null>(null)
  const [creating, setCreating] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newTags, setNewTags] = useState('')

  const [quoteTarget, setQuoteTarget] = useState<{
    messageId: string
    authorName: string
    content: string
  } | null>(null)
  const [editingTopic, setEditingTopic] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editTags, setEditTags] = useState('')
  const [moving, setMoving] = useState(false)
  const [moveTarget, setMoveTarget] = useState('')
  const [busy, setBusy] = useState(false)

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [postPermission, setPostPermission] = useState<ForumPostPermission>(channel.postPermission)
  const [audit, setAudit] = useState<ForumAuditEntry[]>([])
  const [auditLoading, setAuditLoading] = useState(false)

  const scrollRef = useRef<HTMLDivElement>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const lastTopicRef = useRef<string | null>(null)
  const replyCountRef = useRef(0)
  const streamKeyRef = useRef('')

  const workspaceRole = useMemo<WorkspaceRole | undefined>(
    () => boot.members.find((member) => member.id === me.id)?.role,
    [boot.members, me.id],
  )
  const canModerateChannel = isForumModerator(channel, me.id, workspaceRole)
  const archived = Boolean(channel.archived)
  const canCreate = !archived && (channel.postPermission === 'everyone' || canModerateChannel)
  const channelMembers = useMemo(
    () =>
      boot.members
        .filter((member) => channel.memberIds.includes(member.id))
        .sort((left, right) => left.name.localeCompare(right.name, 'es')),
    [boot.members, channel.memberIds],
  )
  const mentionNames = useMemo(
    () => [
      ...new Set(boot.members.map((member) => member.name.trim().split(/\s+/)[0] ?? member.name)),
    ],
    [boot.members],
  )
  const bumpTopics = useCallback(() => setLocalVersion((value) => value + 1), [])

  const loadAudit = useCallback(async () => {
    setAuditLoading(true)
    try {
      const result = await api.forumAudit(channel.id)
      setAudit(result.entries)
    } catch (error) {
      onToast(errorMessage(error), 'error')
    } finally {
      setAuditLoading(false)
    }
  }, [channel.id, onToast])

  useEffect(() => {
    setPostPermission(channel.postPermission)
  }, [channel.postPermission])

  useEffect(() => {
    if (archived) setCreating(false)
  }, [archived])

  useEffect(() => {
    if (!settingsOpen) return
    void loadAudit()
  }, [settingsOpen, loadAudit])

  // Al abrir el formulario de tema, llevar el foco al título.
  useEffect(() => {
    if (creating) titleInputRef.current?.focus()
  }, [creating])

  // Lista de temas: filtros, orden, búsqueda y refrescos en directo.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey y localVersion fuerzan recargar la lista.
  useEffect(() => {
    let cancelled = false
    setTopicsLoading(true)
    const timer = window.setTimeout(
      () => {
        api
          .forumTopics(channel.id, {
            q: query,
            tag: tag || undefined,
            state: stateFilter || undefined,
            authorId: authorId || undefined,
            sort,
          })
          .then((data) => {
            if (cancelled) return
            setTopics(data.topics)
            setTags(data.tags)
            setTopicTotal(data.total)
          })
          .catch((error: unknown) => {
            if (!cancelled) onToast(errorMessage(error), 'error')
          })
          .finally(() => {
            if (!cancelled) setTopicsLoading(false)
          })
      },
      query.trim() ? 160 : 0,
    )
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [channel.id, query, tag, stateFilter, authorId, sort, refreshKey, localVersion, onToast])

  // Detalle del tema abierto.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey y channel.id recargan el detalle.
  useEffect(() => {
    if (!selectedTopicId) return
    let cancelled = false
    setDetailLoading(true)
    api
      .forumTopic(selectedTopicId)
      .then((data) => {
        if (!cancelled) setDetail(data)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
          onToast('Este tema ya no está disponible.', 'info')
          setSelectedTopicId(null)
          setDetail(null)
          bumpTopics()
        } else {
          onToast(errorMessage(error), 'error')
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedTopicId, refreshKey, channel.id, onToast, bumpTopics])

  // Abrir un tema concreto desde búsqueda, actividad o guardados.
  useEffect(() => {
    if (!openTopicRequest) return
    setCreating(false)
    setSelectedTopicId(openTopicRequest.topicId)
    setDetail(null)
    setQuoteTarget(null)
    setEditingTopic(false)
    setMoving(false)
  }, [openTopicRequest])

  const openTopic = (topicId: string, seed?: ForumTopicDetailResponse) => {
    setCreating(false)
    setDetail(seed ?? null)
    setSelectedTopicId(topicId)
    setQuoteTarget(null)
    setEditingTopic(false)
    setMoving(false)
    setBusy(false)
  }

  const backToList = () => {
    setSelectedTopicId(null)
    setDetail(null)
    setQuoteTarget(null)
    setEditingTopic(false)
    setMoving(false)
    setBusy(false)
    bumpTopics()
  }

  // Auto-scroll al abrir un tema y al llegar respuestas o streaming.
  const replyCount = detail?.replies.length ?? 0
  const topicTurns = useMemo(
    () =>
      detail
        ? agentTurns
            .filter((turn) => turn.channelId === channel.id && turn.parentId === detail.post.id)
            .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
        : [],
    [agentTurns, channel.id, detail],
  )
  useEffect(() => {
    const element = scrollRef.current
    if (!element || !selectedTopicId) return
    if (lastTopicRef.current !== selectedTopicId) {
      lastTopicRef.current = selectedTopicId
      replyCountRef.current = replyCount
      element.scrollTop = 0
      return
    }
    if (replyCount > replyCountRef.current) {
      element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' })
    }
    replyCountRef.current = replyCount
  }, [replyCount, selectedTopicId])

  useEffect(() => {
    if (!highlightMessageId || !detail) return
    const timer = window.setTimeout(() => {
      document.getElementById(`message-${highlightMessageId}`)?.scrollIntoView({ block: 'center' })
    }, 80)
    return () => window.clearTimeout(timer)
  }, [highlightMessageId, detail])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    if (topicTurns.length === 0) {
      streamKeyRef.current = ''
      return
    }
    const key = topicTurns.map((turn) => turn.id).join(',')
    const started = key !== streamKeyRef.current
    streamKeyRef.current = key
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 240
    if (started || nearBottom) element.scrollTo({ top: element.scrollHeight, behavior: 'instant' })
  }, [topicTurns])

  const uploadFiles = async (files: File[]): Promise<Attachment[] | null> => {
    const uploaded: Attachment[] = []
    try {
      for (const file of files) uploaded.push(await api.uploadFile(boot.workspace.id, file))
      return uploaded
    } catch (error) {
      onToast(errorMessage(error), 'error')
      return null
    }
  }

  const createTopic = async (content: string, files: File[]): Promise<boolean> => {
    if (!newTitle.trim()) {
      onToast('Escribe un título para el tema.', 'error')
      return false
    }
    const uploaded = await uploadFiles(files)
    if (uploaded === null) return false
    try {
      const created = await api.createForumTopic(channel.id, {
        title: newTitle.trim(),
        content: content || undefined,
        tags: parseTagInput(newTags),
        fileIds: uploaded.map((file) => file.id),
        clientMsgId: newClientId(),
      })
      setNewTitle('')
      setNewTags('')
      bumpTopics()
      openTopic(created.topic.id, created)
      onToast('Tema publicado.', 'success')
      return true
    } catch (error) {
      onToast(errorMessage(error), 'error')
      return false
    }
  }

  const refreshDetail = async (topicId: string): Promise<ForumTopicDetailResponse | null> => {
    try {
      const fresh = await api.forumTopic(topicId)
      setDetail(fresh)
      return fresh
    } catch (error) {
      onToast(errorMessage(error), 'error')
      return null
    }
  }

  const sendReply = async (content: string, files: File[]): Promise<boolean> => {
    if (!detail) return false
    const topicId = detail.topic.id
    const uploaded = await uploadFiles(files)
    if (uploaded === null) return false
    try {
      await api.sendMessage(channel.id, {
        content: content || undefined,
        parentId: detail.post.id,
        fileIds: uploaded.map((file) => file.id),
        quoteMessageId: quoteTarget?.messageId,
        clientMsgId: newClientId(),
      })
    } catch (error) {
      onToast(errorMessage(error), 'error')
      return false
    }
    setQuoteTarget(null)
    bumpTopics()
    await refreshDetail(topicId)
    return true
  }

  const react = async (messageId: string, emoji: string) => {
    try {
      const result = await api.toggleReaction(messageId, emoji)
      setDetail((current) => {
        if (!current) return current
        return {
          ...current,
          post:
            current.post.id === messageId
              ? { ...current.post, reactions: result.reactions }
              : current.post,
          replies: current.replies.map((reply) =>
            reply.message.id === messageId
              ? { ...reply, message: { ...reply.message, reactions: result.reactions } }
              : reply,
          ),
        }
      })
    } catch (error) {
      onToast(errorMessage(error), 'error')
    }
  }

  const editMessage = async (messageId: string, content: string): Promise<boolean> => {
    try {
      const updated = await api.editMessage(messageId, content)
      setDetail((current) => {
        if (!current) return current
        return {
          ...current,
          post: current.post.id === messageId ? updated : current.post,
          replies: current.replies.map((reply) =>
            reply.message.id === messageId
              ? {
                  ...reply,
                  message: {
                    ...reply.message,
                    content: updated.content,
                    editedAt: updated.editedAt,
                  },
                }
              : reply,
          ),
        }
      })
      return true
    } catch (error) {
      onToast(errorMessage(error), 'error')
      return false
    }
  }

  const applySavedResult = (
    messageId: string,
    result: { saved: boolean; tag: string; note: string },
  ) => {
    setDetail((current) => {
      if (!current) return current
      const nextFields = {
        saved: result.saved,
        savedTag: result.saved ? result.tag : '',
        savedNote: result.saved ? result.note : '',
      }
      return {
        ...current,
        post: current.post.id === messageId ? { ...current.post, ...nextFields } : current.post,
        replies: current.replies.map((reply) =>
          reply.message.id === messageId
            ? { ...reply, message: { ...reply.message, ...nextFields } }
            : reply,
        ),
      }
    })
    setBookmarkTarget(null)
  }

  const askDeleteTopic = () => {
    if (!detail) return
    const topic = detail.topic
    const replies = detail.replies.length
    onConfirm({
      title: 'Eliminar tema',
      body: `Se eliminarán «${topic.title}» y ${
        replies === 0
          ? 'su mensaje inicial'
          : `sus ${replies} ${replies === 1 ? 'respuesta' : 'respuestas'}`
      }. Esta acción no se puede deshacer.`,
      confirmLabel: 'Eliminar tema',
      danger: true,
      onConfirm: async () => {
        try {
          await api.deleteForumTopic(topic.id)
          setSelectedTopicId(null)
          setDetail(null)
          bumpTopics()
          onToast('Tema eliminado.', 'info')
        } catch (error) {
          onToast(errorMessage(error), 'error')
          throw error
        }
      },
    })
  }

  const deleteMessage = (message: {
    id: string
    parentId: string | null
    content: string
    author: { name: string }
  }) => {
    if (!detail) return
    if (!message.parentId) {
      askDeleteTopic()
      return
    }
    const topicId = detail.topic.id
    onConfirm({
      title: 'Eliminar respuesta',
      body: 'Esta acción no se puede deshacer. La respuesta desaparecerá para todo el mundo.',
      confirmLabel: 'Eliminar',
      danger: true,
      onConfirm: async () => {
        try {
          await api.deleteMessage(message.id)
          bumpTopics()
          await refreshDetail(topicId)
          onToast('Respuesta eliminada.', 'info')
        } catch (error) {
          onToast(errorMessage(error), 'error')
          throw error
        }
      },
    })
  }

  const acceptReply = async (messageId: string) => {
    if (!detail) return
    try {
      const fresh = await api.acceptForumReply(detail.topic.id, messageId)
      setDetail(fresh)
      bumpTopics()
      onToast(
        fresh.topic.acceptedReplyId === messageId
          ? 'Respuesta marcada como solución.'
          : 'Solución retirada.',
        'success',
      )
    } catch (error) {
      onToast(errorMessage(error), 'error')
    }
  }

  const pinReply = async (messageId: string) => {
    if (!detail) return
    try {
      const fresh = await api.pinForumReply(detail.topic.id, messageId)
      setDetail(fresh)
      bumpTopics()
      onToast(
        fresh.topic.pinnedReplyId === messageId
          ? 'Respuesta fijada en el tema.'
          : 'Respuesta desfijada.',
        'success',
      )
    } catch (error) {
      onToast(errorMessage(error), 'error')
    }
  }

  const subscribe = async (mode: ForumSubscriptionMode) => {
    if (!detail) return
    try {
      const fresh = await api.subscribeForumTopic(detail.topic.id, mode)
      setDetail(fresh)
      onToast(mode === 'subscribed' ? 'Te suscribiste al tema.' : 'Tema silenciado.', 'success')
    } catch (error) {
      onToast(errorMessage(error), 'error')
    }
  }

  const changeState = async (next: 'open' | 'closed') => {
    if (!detail || busy) return
    setBusy(true)
    try {
      const fresh = await api.setForumTopicState(detail.topic.id, next)
      setDetail(fresh)
      bumpTopics()
      onToast(next === 'closed' ? 'Tema cerrado.' : 'Tema reabierto.', 'success')
    } catch (error) {
      onToast(errorMessage(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  const startEditTopic = () => {
    if (!detail) return
    setEditTitle(detail.topic.title)
    setEditTags(detail.topic.tags.join(', '))
    setEditingTopic(true)
    setMoving(false)
  }

  const saveTopicEdit = async () => {
    if (!detail || busy) return
    if (!editTitle.trim()) {
      onToast('Escribe un título para el tema.', 'error')
      return
    }
    setBusy(true)
    try {
      const fresh = await api.updateForumTopic(detail.topic.id, {
        title: editTitle.trim(),
        tags: parseTagInput(editTags),
      })
      setDetail(fresh)
      setEditingTopic(false)
      bumpTopics()
      onToast('Tema actualizado.', 'success')
    } catch (error) {
      onToast(errorMessage(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  const moveTopic = async () => {
    if (!detail || busy || !moveTarget) return
    const destination = detail.availableForums.find((forum) => forum.id === moveTarget)
    setBusy(true)
    try {
      await api.moveForumTopic(detail.topic.id, moveTarget)
      bumpTopics()
      setSelectedTopicId(null)
      setDetail(null)
      setMoving(false)
      onToast(`Tema movido a #${destination?.name ?? 'otro foro'}.`, 'success')
    } catch (error) {
      onToast(errorMessage(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  const saveSettings = async () => {
    if (busy) return
    setBusy(true)
    try {
      await api.updateForumSettings(channel.id, { postPermission })
      onToast('Permisos de publicación actualizados.', 'success')
      await loadAudit()
      setSettingsOpen(false)
    } catch (error) {
      onToast(errorMessage(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  const clearFilters = () => {
    setQuery('')
    setTag('')
    setStateFilter('')
    setAuthorId('')
    setSort('activity')
  }

  const renderHeader = () => (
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
        <span className="chat-head-hash" aria-hidden="true">
          <MessagesSquare size={18} />
        </span>
        <div className="chat-head-text">
          <div className="chat-head-line">
            <h1>{channel.name}</h1>
            <span className="forum-kind">Foro</span>
            {archived && <span className="forum-kind archived-kind">Archivado</span>}
            <button
              type="button"
              className={cn('head-star', isFavorite && 'is-favorite')}
              onClick={onToggleFavorite}
              aria-pressed={isFavorite}
              aria-label={isFavorite ? 'Quitar foro de favoritos' : 'Añadir foro a favoritos'}
              title={isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
            >
              <Star size={15} fill={isFavorite ? 'currentColor' : 'none'} aria-hidden="true" />
            </button>
          </div>
          <p title={channel.description || undefined}>
            {channel.description || 'Preguntas, respuestas y conocimiento compartido.'}
          </p>
        </div>
      </div>
      <div className="chat-head-actions">
        <button
          type="button"
          className="icon-btn head-feature"
          onClick={onOpenNote}
          aria-label="Abrir nota del foro"
          title="Nota del foro"
        >
          <FileText size={17} />
        </button>
        <button
          type="button"
          className="icon-btn head-feature"
          onClick={onOpenLists}
          aria-label="Abrir listas del foro"
          title="Listas del foro"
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
        {canManageChannel && (
          <button
            type="button"
            className="icon-btn head-feature head-permissions"
            onClick={onOpenChannelPermissions}
            aria-label="Permisos del foro"
            title="Permisos del foro"
          >
            <ShieldCheck size={17} aria-hidden="true" />
          </button>
        )}
        {canManageChannel && (
          <button
            type="button"
            className={cn('icon-btn head-feature', archived && 'is-live')}
            onClick={onToggleArchive}
            aria-label={archived ? 'Desarchivar foro' : 'Archivar foro'}
            title={archived ? 'Desarchivar foro' : 'Archivar foro'}
          >
            {archived ? <ArchiveRestore size={17} /> : <Archive size={17} />}
          </button>
        )}
        {canModerateChannel && (
          <button
            type="button"
            className="icon-btn head-feature"
            onClick={() => setSettingsOpen(true)}
            aria-label="Ajustes y auditoría del foro"
            title="Ajustes y auditoría del foro"
          >
            <Settings size={17} />
          </button>
        )}
        <button
          type="button"
          className="head-members"
          onClick={onOpenMembers}
          aria-label={`Ver personas (${channel.memberCount})`}
          title="Ver personas del foro"
        >
          <Users size={17} aria-hidden="true" />
          <span className="head-members-count">{channel.memberCount}</span>
        </button>
        <HeaderMoreMenu
          label="Más acciones del foro"
          items={[
            {
              label: 'Nota del foro',
              icon: <FileText size={16} aria-hidden="true" />,
              onSelect: onOpenNote,
            },
            {
              label: 'Listas del foro',
              icon: <ListChecks size={16} aria-hidden="true" />,
              onSelect: onOpenLists,
            },
            {
              label: 'Programados y recordatorios',
              icon: <CalendarClock size={16} aria-hidden="true" />,
              onSelect: onOpenScheduled,
            },
            ...(canManageChannel
              ? [
                  {
                    label: 'Permisos del foro',
                    icon: <ShieldCheck size={16} aria-hidden="true" />,
                    onSelect: onOpenChannelPermissions,
                  },
                  {
                    label: archived ? 'Desarchivar foro' : 'Archivar foro',
                    icon: archived ? (
                      <ArchiveRestore size={16} aria-hidden="true" />
                    ) : (
                      <Archive size={16} aria-hidden="true" />
                    ),
                    onSelect: onToggleArchive,
                  },
                ]
              : []),
            ...(canModerateChannel
              ? [
                  {
                    label: 'Ajustes y auditoría del foro',
                    icon: <Settings size={16} aria-hidden="true" />,
                    onSelect: () => setSettingsOpen(true),
                  },
                ]
              : []),
          ]}
        />
      </div>
    </header>
  )

  const renderCreate = () => (
    <div className="forum-create">
      <div className="forum-create-head">
        <button type="button" className="forum-back" onClick={() => setCreating(false)}>
          <ArrowLeft size={15} aria-hidden="true" />
          Volver al foro
        </button>
        <h2>Nuevo tema</h2>
      </div>
      <div className="forum-create-body">
        <label className="field">
          <span>Título</span>
          <input
            type="text"
            value={newTitle}
            onChange={(event) => setNewTitle(event.target.value)}
            ref={titleInputRef}
            placeholder="¿Qué quieres preguntar o compartir?"
            maxLength={140}
          />
        </label>
        <label className="field">
          <span>Etiquetas (opcional)</span>
          <input
            type="text"
            value={newTags}
            onChange={(event) => setNewTags(event.target.value)}
            placeholder="diseño, ayuda, idea"
            aria-describedby="forum-tags-hint"
          />
          <small id="forum-tags-hint">Sepáralas con comas. Hasta 5 etiquetas por tema.</small>
        </label>
        <Composer
          key={`forum-new-${channel.id}`}
          placeholder="Escribe la pregunta o el mensaje inicial…"
          draftKey={`forum-new-${channel.id}`}
          members={channelMembers}
          currentUserId={me.id}
          onSend={createTopic}
        />
      </div>
    </div>
  )

  const renderList = () => (
    <>
      <div className="forum-list-wrap">
        <div className="forum-toolbar">
          <div className="forum-search">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar en este foro"
              aria-label="Buscar temas en este foro"
            />
          </div>
          {canCreate && (
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => {
                setCreating(true)
                setNewTitle('')
                setNewTags('')
              }}
            >
              <Plus size={15} aria-hidden="true" />
              Nuevo tema
            </button>
          )}
        </div>
        <div className="forum-filters">
          <select
            value={tag}
            onChange={(event) => setTag(event.target.value)}
            aria-label="Filtrar por etiqueta"
          >
            <option value="">Todas las etiquetas</option>
            {tags.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <select
            value={stateFilter}
            onChange={(event) => setStateFilter(event.target.value as '' | ForumTopicState)}
            aria-label="Filtrar por estado"
          >
            {STATE_OPTIONS.map((option) => (
              <option key={option.value || 'all'} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <select
            value={authorId}
            onChange={(event) => setAuthorId(event.target.value)}
            aria-label="Filtrar por autor"
          >
            <option value="">Cualquier autor</option>
            {channelMembers.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
          <fieldset className="forum-sort" aria-label="Ordenar temas">
            <button
              type="button"
              className={cn(sort === 'activity' && 'is-active')}
              aria-pressed={sort === 'activity'}
              onClick={() => setSort('activity')}
            >
              Actividad
            </button>
            <button
              type="button"
              className={cn(sort === 'newest' && 'is-active')}
              aria-pressed={sort === 'newest'}
              onClick={() => setSort('newest')}
            >
              Recientes
            </button>
          </fieldset>
          <span className="forum-count" aria-live="polite">
            {topicTotal} {topicTotal === 1 ? 'tema' : 'temas'}
          </span>
        </div>
        {archived ? (
          <p className="forum-readonly">
            <Archive size={14} aria-hidden="true" />
            Foro archivado: solo lectura.
          </p>
        ) : (
          !canCreate && (
            <p className="forum-readonly">
              <Lock size={14} aria-hidden="true" />
              Solo lectura: los moderadores publican en este foro.
            </p>
          )
        )}
      </div>
      <div className="messages-scroll forum-scroll">
        <div className="messages-inner">
          {topicsLoading && topics.length === 0 ? (
            <div className="panel-loading" role="status">
              Cargando temas…
            </div>
          ) : topics.length === 0 ? (
            <div className="forum-empty">
              <span className="channel-intro-icon">
                <MessagesSquare size={24} aria-hidden="true" />
              </span>
              <h2>
                {query || tag || stateFilter || authorId
                  ? 'No hay temas con estos filtros'
                  : 'Este foro aún no tiene temas'}
              </h2>
              <p>
                {query || tag || stateFilter || authorId
                  ? 'Prueba con otras palabras o quita algún filtro.'
                  : canCreate
                    ? 'Publica el primer tema para abrir la conversación.'
                    : 'Cuando los moderadores publiquen un tema, lo verás aquí.'}
              </p>
              {query || tag || stateFilter || authorId ? (
                <button type="button" className="btn-secondary btn-sm" onClick={clearFilters}>
                  Limpiar filtros
                </button>
              ) : (
                canCreate && (
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    onClick={() => setCreating(true)}
                  >
                    <Plus size={15} aria-hidden="true" />
                    Nuevo tema
                  </button>
                )
              )}
            </div>
          ) : (
            <div className="forum-list">
              {topics.map((topic) => (
                <button
                  key={topic.id}
                  type="button"
                  className={cn('forum-topic', `is-${topic.state}`)}
                  onClick={() => openTopic(topic.id)}
                >
                  <div className="forum-topic-main">
                    <div className="forum-topic-top">
                      <span className={`forum-state is-${topic.state}`}>
                        {FORUM_STATE_LABELS[topic.state]}
                      </span>
                      <h3>{topic.title}</h3>
                    </div>
                    {topic.excerpt && <p className="forum-topic-excerpt">{topic.excerpt}</p>}
                    <div className="forum-topic-meta">
                      <Avatar
                        name={topic.author.name}
                        color={topic.author.avatarColor}
                        size={18}
                        agent={topic.author.isAgent}
                      />
                      <span>{topic.author.name}</span>
                      {topic.tags.map((item) => (
                        <span className="forum-tag" key={item}>
                          {item}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="forum-topic-side">
                    <span className="forum-count-replies">
                      <strong>{topic.replyCount}</strong>{' '}
                      {topic.replyCount === 1 ? 'respuesta' : 'respuestas'}
                    </span>
                    <time
                      dateTime={topic.lastActivityAt}
                      title={formatFullDate(topic.lastActivityAt)}
                    >
                      {formatRelativeShort(topic.lastActivityAt)}
                    </time>
                    {topic.acceptedReplyId && (
                      <span className="forum-state is-resolved">
                        <CheckCircle2 size={12} aria-hidden="true" />
                        Solución
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  )

  const renderTopic = () => {
    if (!detail) {
      return (
        <div className="forum-topic-page">
          <div className="forum-topic-bar">
            <button type="button" className="forum-back" onClick={backToList}>
              <ArrowLeft size={15} aria-hidden="true" />
              Volver al foro
            </button>
          </div>
          <div className="panel-loading" role="status">
            {detailLoading ? 'Abriendo tema…' : 'Tema no disponible.'}
          </div>
        </div>
      )
    }
    const { topic, post, replies, permissions, availableForums } = detail
    const canReply = permissions.canPost && topic.state !== 'closed'
    const canEditTopic = permissions.canModerate || topic.author.id === me.id
    const isClosed = topic.state === 'closed'
    return (
      <div className="forum-topic-page">
        <div className="forum-topic-bar">
          <button type="button" className="forum-back" onClick={backToList}>
            <ArrowLeft size={15} aria-hidden="true" />
            Volver al foro
          </button>
          <div className="forum-topic-title-row">
            <span className={`forum-state is-${topic.state}`}>
              {FORUM_STATE_LABELS[topic.state]}
            </span>
            {editingTopic ? (
              <div className="forum-edit-form">
                <input
                  type="text"
                  value={editTitle}
                  onChange={(event) => setEditTitle(event.target.value)}
                  aria-label="Título del tema"
                  maxLength={140}
                />
                <input
                  type="text"
                  value={editTags}
                  onChange={(event) => setEditTags(event.target.value)}
                  aria-label="Etiquetas del tema"
                  placeholder="Etiquetas separadas por comas"
                />
                <div className="forum-edit-actions">
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    onClick={() => void saveTopicEdit()}
                    disabled={busy}
                  >
                    Guardar
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => setEditingTopic(false)}
                    disabled={busy}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <>
                <h2>{topic.title}</h2>
                {topic.tags.length > 0 && (
                  <div className="forum-topic-tags">
                    {topic.tags.map((item) => (
                      <span className="forum-tag" key={item}>
                        {item}
                      </span>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
          {!editingTopic && (
            <div className="forum-topic-actions">
              <button type="button" className="forum-act" onClick={() => onOpenTopicNote(topic.id)}>
                <FileText size={13} aria-hidden="true" />
                Nota del tema
              </button>
              {canEditTopic && (
                <button type="button" className="forum-act" onClick={startEditTopic}>
                  <Pencil size={13} aria-hidden="true" />
                  Editar tema
                </button>
              )}
              {permissions.canModerate && (
                <button
                  type="button"
                  className="forum-act"
                  onClick={() =>
                    void changeState(isClosed || topic.state === 'resolved' ? 'open' : 'closed')
                  }
                  disabled={busy}
                >
                  {isClosed || topic.state === 'resolved' ? (
                    <RotateCcw size={13} aria-hidden="true" />
                  ) : (
                    <Lock size={13} aria-hidden="true" />
                  )}
                  {isClosed || topic.state === 'resolved' ? 'Reabrir tema' : 'Cerrar tema'}
                </button>
              )}
              {permissions.canModerate && availableForums.length > 0 && (
                <button
                  type="button"
                  className="forum-act"
                  onClick={() => {
                    setMoving((value) => !value)
                    setMoveTarget((current) => current || availableForums[0]?.id || '')
                    setEditingTopic(false)
                  }}
                  aria-expanded={moving}
                >
                  <ArrowRightLeft size={13} aria-hidden="true" />
                  Mover
                </button>
              )}
              {permissions.canDelete && (
                <button type="button" className="forum-act is-danger" onClick={askDeleteTopic}>
                  <Trash2 size={13} aria-hidden="true" />
                  Eliminar tema
                </button>
              )}
              <fieldset className="forum-sub" aria-label="Suscripción al tema">
                <button
                  type="button"
                  className={cn('forum-act', topic.subscription === 'subscribed' && 'is-active')}
                  aria-pressed={topic.subscription === 'subscribed'}
                  onClick={() => void subscribe('subscribed')}
                >
                  <Bell size={13} aria-hidden="true" />
                  Suscribirse
                </button>
                <button
                  type="button"
                  className={cn('forum-act', topic.subscription === 'muted' && 'is-active')}
                  aria-pressed={topic.subscription === 'muted'}
                  onClick={() => void subscribe('muted')}
                >
                  <BellOff size={13} aria-hidden="true" />
                  Silenciar
                </button>
              </fieldset>
            </div>
          )}
          {moving && !editingTopic && availableForums.length > 0 && (
            <div className="forum-move">
              <label>
                <span>Mover a</span>
                <select
                  value={moveTarget}
                  onChange={(event) => setMoveTarget(event.target.value)}
                  aria-label="Foro de destino"
                >
                  {availableForums.map((forum) => (
                    <option key={forum.id} value={forum.id}>
                      #{forum.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => void moveTopic()}
                disabled={busy || !moveTarget}
              >
                Mover aquí
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setMoving(false)}
                disabled={busy}
              >
                Cancelar
              </button>
            </div>
          )}
        </div>

        <div className="messages-scroll" ref={scrollRef} tabIndex={-1}>
          <div className="messages-inner">
            <div className="forum-post">
              <MessageItem
                message={post}
                me={me}
                members={boot.members}
                mentionNames={mentionNames}
                inThread
                hidePin
                readOnly={archived}
                highlight={highlightMessageId === post.id}
                onReact={(messageId, emoji) => void react(messageId, emoji)}
                onEdit={editMessage}
                onDelete={(message) =>
                  deleteMessage(message as typeof message & { parentId: string | null })
                }
                onPin={() => undefined}
                onSave={setBookmarkTarget}
                onRemind={onRemind}
                onOpenAppLink={onOpenAppLink}
                onToast={onToast}
              />
            </div>
            <div className="thread-divider forum-replies-divider">
              <span>
                {replies.length === 0
                  ? 'Sin respuestas todavía'
                  : `${replies.length} ${replies.length === 1 ? 'respuesta' : 'respuestas'}`}
              </span>
            </div>
            {replies.length === 0 && topicTurns.length === 0 ? (
              <p className="forum-no-replies">
                {isClosed
                  ? 'Este tema está cerrado y no tiene respuestas.'
                  : canReply
                    ? 'Responde abajo para ayudar o continuar la conversación.'
                    : 'Todavía no hay respuestas en este tema.'}
              </p>
            ) : (
              <div className="forum-replies">
                {replies.map((reply) => (
                  <div
                    key={reply.message.id}
                    className={cn(
                      'forum-reply',
                      reply.accepted && 'is-solution',
                      reply.pinned && 'is-pinned-reply',
                    )}
                  >
                    {(reply.accepted || reply.pinned) && (
                      <div className="forum-reply-flags">
                        {reply.accepted && (
                          <span className="forum-flag is-solution">
                            <CheckCircle2 size={12} aria-hidden="true" />
                            Solución
                          </span>
                        )}
                        {reply.pinned && (
                          <span className="forum-flag is-pinned">
                            <Pin size={12} aria-hidden="true" />
                            Fijada
                          </span>
                        )}
                      </div>
                    )}
                    {reply.quote && (
                      <div className="forum-quote">
                        <Reply size={12} aria-hidden="true" />
                        <span>
                          <strong>{reply.quote.authorName}</strong>: {reply.quote.content}
                        </span>
                      </div>
                    )}
                    <MessageItem
                      message={reply.message}
                      me={me}
                      members={boot.members}
                      mentionNames={mentionNames}
                      inThread
                      hidePin
                      readOnly={archived}
                      highlight={highlightMessageId === reply.message.id}
                      onReact={(messageId, emoji) => void react(messageId, emoji)}
                      onEdit={editMessage}
                      onDelete={(message) =>
                        deleteMessage(message as typeof message & { parentId: string | null })
                      }
                      onPin={() => undefined}
                      onSave={setBookmarkTarget}
                      onRemind={onRemind}
                      onOpenAppLink={onOpenAppLink}
                      onToast={onToast}
                    />
                    {!reply.message.deletedAt && (
                      <div className="forum-reply-actions">
                        {canReply && (
                          <button
                            type="button"
                            className="forum-act"
                            onClick={() =>
                              setQuoteTarget({
                                messageId: reply.message.id,
                                authorName: reply.message.author.name,
                                content: reply.message.content.replace(/\s+/g, ' ').slice(0, 120),
                              })
                            }
                          >
                            <Reply size={12} aria-hidden="true" />
                            Citar
                          </button>
                        )}
                        {permissions.canAnswer && (
                          <>
                            <button
                              type="button"
                              className={cn('forum-act', reply.accepted && 'is-active')}
                              onClick={() => void acceptReply(reply.message.id)}
                            >
                              <CheckCircle2 size={12} aria-hidden="true" />
                              {reply.accepted ? 'Quitar solución' : 'Marcar solución'}
                            </button>
                            <button
                              type="button"
                              className={cn('forum-act', reply.pinned && 'is-active')}
                              onClick={() => void pinReply(reply.message.id)}
                            >
                              <Pin size={12} aria-hidden="true" />
                              {reply.pinned ? 'Quitar fijado' : 'Fijar respuesta'}
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                {topicTurns.map((turn) => (
                  <AgentStream
                    key={`stream-${turn.id}`}
                    turn={turn}
                    member={boot.members.find((member) => member.id === turn.agentId)}
                    approvals={approvals.filter((approval) => approval.turnId === turn.id)}
                    mentionNames={mentionNames}
                    onDecideApproval={onDecideApproval}
                    onCancelTurn={onCancelTurn}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="composer-dock">
          {quoteTarget && (
            <div className="forum-quote-preview">
              <Reply size={14} aria-hidden="true" />
              <span>
                Citando a <strong>{quoteTarget.authorName}</strong>: {quoteTarget.content}
              </span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setQuoteTarget(null)}
                aria-label="Quitar cita"
              >
                <X size={14} />
              </button>
            </div>
          )}
          {archived ? (
            <p className="forum-closed-note">
              <Archive size={15} aria-hidden="true" />
              Foro archivado. Desarchívalo para responder.
            </p>
          ) : isClosed ? (
            <p className="forum-closed-note">
              <Lock size={15} aria-hidden="true" />
              Tema cerrado. Un moderador puede reabrirlo para responder.
            </p>
          ) : !permissions.canPost ? (
            <p className="forum-closed-note">
              <Lock size={15} aria-hidden="true" />
              Solo los moderadores pueden responder en este foro.
            </p>
          ) : (
            <Composer
              key={`topic-${topic.id}`}
              placeholder="Escribe una respuesta…"
              draftKey={`forum-topic-${topic.id}`}
              members={channelMembers}
              currentUserId={me.id}
              channelId={channel.id}
              topicId={topic.id}
              onSend={sendReply}
              onSchedule={(content, scheduledFor, embed) =>
                onScheduleMessage(content, scheduledFor, embed, topic.messageId)
              }
            />
          )}
        </div>
      </div>
    )
  }

  return (
    <section className="chat-column forum-column" aria-label={`Foro ${channel.name}`}>
      {renderHeader()}
      {archived && (
        <div className="archived-banner" role="status">
          <Archive size={16} aria-hidden="true" />
          <div className="archived-banner-body">
            <strong>Foro archivado</strong>
            <span>Es de solo lectura. Desarchívalo para crear temas o responder.</span>
          </div>
          {canManageChannel && (
            <button type="button" className="btn-sm btn-secondary" onClick={onToggleArchive}>
              <ArchiveRestore size={14} aria-hidden="true" />
              Desarchivar
            </button>
          )}
        </div>
      )}
      {selectedTopicId ? renderTopic() : creating && !archived ? renderCreate() : renderList()}

      {settingsOpen && (
        <Modal
          title="Ajustes del foro"
          subtitle={`#${channel.name} · permisos de publicación y auditoría`}
          onClose={() => {
            if (!busy) setSettingsOpen(false)
          }}
          footer={
            <>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setSettingsOpen(false)}
                disabled={busy}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void saveSettings()}
                disabled={busy}
              >
                Guardar permisos
              </button>
            </>
          }
        >
          <div className="form-stack">
            <fieldset className="field">
              <legend>Quién puede publicar temas y respuestas</legend>
              <div
                className="forum-perm-options"
                role="radiogroup"
                aria-label="Permisos de publicación"
              >
                <label
                  className={cn('kind-option', postPermission === 'everyone' && 'is-selected')}
                >
                  <input
                    type="radio"
                    name="forum-post-permission"
                    className="visually-hidden"
                    checked={postPermission === 'everyone'}
                    onChange={() => setPostPermission('everyone')}
                  />
                  <span>
                    <strong>Cualquier miembro</strong>
                    <em>Todas las personas del foro pueden crear temas y responder.</em>
                  </span>
                </label>
                <label
                  className={cn('kind-option', postPermission === 'moderators' && 'is-selected')}
                >
                  <input
                    type="radio"
                    name="forum-post-permission"
                    className="visually-hidden"
                    checked={postPermission === 'moderators'}
                    onChange={() => setPostPermission('moderators')}
                  />
                  <span>
                    <strong>Solo moderadores</strong>
                    <em>El resto de miembros puede leer y seguir los temas, sin publicar.</em>
                  </span>
                </label>
              </div>
            </fieldset>
            <div className="field">
              <span>Auditoría reciente</span>
              {auditLoading && audit.length === 0 ? (
                <p className="forum-audit-empty">Cargando auditoría…</p>
              ) : audit.length === 0 ? (
                <p className="forum-audit-empty">Todavía no hay acciones registradas.</p>
              ) : (
                <ul className="forum-audit-list">
                  {audit.slice(0, 20).map((entry) => (
                    <li key={entry.id}>
                      <strong>{entry.summary}</strong>
                      <span>
                        {entry.actorName} · {formatRelativeShort(entry.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Modal>
      )}
      {bookmarkTarget && (
        <BookmarkModal
          message={bookmarkTarget}
          onClose={() => setBookmarkTarget(null)}
          onSaved={(result) => applySavedResult(bookmarkTarget.id, result)}
          onToast={onToast}
        />
      )}
    </section>
  )
}
