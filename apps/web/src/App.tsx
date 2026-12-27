import type {
  ActivityItem,
  AgentApproval,
  AgentSummary,
  AppearancePreferences,
  Attachment,
  BootstrapResponse,
  CallSnapshot,
  ChannelSummary,
  CreateWorkspaceResponse,
  DraftSummary,
  InviteInfo,
  MeResponse,
  Message,
  NotificationItem,
  NotificationMode,
  NotificationOverride,
  NotificationPreferences,
  NotificationsOverviewResponse,
  ReactionGroup,
  ResolvedTheme,
  SavedMessage,
  SearchResult,
  ServerRealtimeEvent,
  TemplateKind,
  User,
  UserSummary,
  WorkspaceSummary,
} from '@nexo/shared'
import { NEXO_VERSION } from '@nexo/shared'
import { LoaderCircle } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, api } from './api'
import { AgentModal } from './components/AgentModal'
import type { AgentStreamState } from './components/AgentStream'
import {
  AddMembersModal,
  ConfirmDialog,
  ExploreModal,
  InviteModal,
  JoinInviteModal,
  ShortcutsModal,
} from './components/AppModals'
import { AuthScreen } from './components/AuthScreen'
import { ChatView } from './components/ChatView'
import { CommandPalette, type PaletteActions } from './components/CommandPalette'
import { CreateChannelModal, CreateWorkspaceModal } from './components/CreateModals'
import { Brand } from './components/Logo'
import { MembersPanel } from './components/MembersPanel'
import type { SearchSeed } from './components/SearchPanel'
import { Sidebar } from './components/Sidebar'
import { ThreadPanel, type ThreadState } from './components/ThreadPanel'
import { type ToastItem, Toasts } from './components/Toasts'
import { WorkspaceRail } from './components/WorkspaceRail'
import { useRealtime } from './hooks/useRealtime'
import { type AppLink, type AppLinkType, parseAppLink, parseLocationTarget } from './lib/app-links'
import {
  applyAppearance,
  normalizeAppearance,
  readCachedAppearance,
  resolveTheme,
  toggleDensityPreference,
  toggleThemePreference,
  writeCachedAppearance,
} from './lib/appearance'
import { findOtherCallForUser } from './lib/calls'
import {
  checkDesktopUpdate,
  DESKTOP_NOTIFICATION_ACTION_TYPE,
  type DesktopInfo,
  ensureNotificationPermission,
  getDesktopInfo,
  initDesktopBridge,
  installDesktopLinks,
  showDesktopNotification,
  updateAppBadge,
} from './lib/desktop'
import { hasThreadDraft, removeDraftSummary, upsertDraftSummary } from './lib/drafts'
import { EMPTY_EMOJIS, EmojiProvider } from './lib/emoji-context'
import { isForumChannel } from './lib/forum'
import {
  applyIncomingUnread,
  createNotificationBatcher,
  effectiveNotificationMode,
  groupSoundKind,
  messageMentionSignals,
  missedSummaryText,
  NOTIFICATION_LEVEL_LABEL,
  type NotificationBatcher,
  overrideModeForLevel,
  systemNotificationForGroup,
  systemNotificationsAllowed,
} from './lib/notifications'
import { recordPerf } from './lib/perf'
import { setPublicOrigin } from './lib/public-url'
import { emitRealtimeEvent } from './lib/realtime-bus'
import { formatScheduleDate } from './lib/schedule'
import { playNotificationSound } from './lib/sounds'
import {
  type DesktopUpdateInfo,
  dismissUpdateVersion,
  readDismissedUpdateVersion,
  shouldPromptUpdate,
} from './lib/updates'

const ActivityPanel = lazy(() => import('./components/ActivityPanel'))
const SavedPanel = lazy(() => import('./components/SavedPanel'))
const PinnedPanel = lazy(() => import('./components/PinnedPanel'))
const AgentsPanel = lazy(() => import('./components/AgentsPanel'))
const AutomationsPanel = lazy(() => import('./components/AutomationsPanel'))
const AgentSettingsModal = lazy(() => import('./components/AgentSettingsModal'))
const ForumView = lazy(() => import('./components/ForumView'))
const NotePanel = lazy(() => import('./components/NotePanel'))
const ListsPanel = lazy(() => import('./components/ListsPanel'))
const ScheduledPanel = lazy(() => import('./components/ScheduledPanel'))
const RemindModal = lazy(() => import('./components/RemindModal'))
const CallRoom = lazy(() => import('./components/CallRoom'))
const SearchPanel = lazy(() => import('./components/SearchPanel'))
const BookmarkModal = lazy(() => import('./components/BookmarkModal'))
const NotificationInbox = lazy(() => import('./components/NotificationInbox'))
const NotificationsPanel = lazy(() => import('./components/NotificationsPanel'))
const ProfileModal = lazy(() => import('./components/ProfileModal'))
const WorkspaceAdminPanel = lazy(() => import('./components/WorkspaceAdminPanel'))
const ChannelPermissionsModal = lazy(() => import('./components/ChannelPermissionsModal'))
const GroupPanel = lazy(() => import('./components/GroupPanel'))
const AppearanceModal = lazy(() => import('./components/AppearanceModal'))
const UpdateModal = lazy(() => import('./components/UpdateModal'))
const TemplatesModal = lazy(() => import('./components/TemplatesModal'))

type PanelState =
  | { type: 'thread'; messageId: string }
  | { type: 'members' }
  | { type: 'group' }
  | { type: 'search' }
  | { type: 'activity' }
  | { type: 'saved' }
  | { type: 'pinned' }
  | { type: 'agents' }
  | { type: 'automations' }
  | { type: 'inbox' }
  | { type: 'notification-settings' }
  | {
      type: 'note'
      noteId?: string
      scopeType?: 'channel' | 'topic'
      scopeId?: string
      topicId?: string | null
    }
  | { type: 'lists'; listId?: string | null }
  | { type: 'scheduled' }
  | null
type AdminTab =
  'general' | 'members' | 'roles' | 'invites' | 'channels' | 'emojis' | 'backups' | 'audit'

type ModalState =
  | { type: 'create-channel' }
  | { type: 'create-workspace' }
  | { type: 'invite' }
  | { type: 'profile' }
  | { type: 'admin'; tab?: AdminTab }
  | { type: 'channel-permissions'; channelId: string }
  | { type: 'explore' }
  | { type: 'add-members' }
  | { type: 'create-agent' }
  | { type: 'edit-agent'; agent: AgentSummary }
  | { type: 'shortcuts' }
  | { type: 'appearance' }
  | { type: 'templates'; kind: TemplateKind }
  | { type: 'update'; manual: boolean; info?: DesktopUpdateInfo }
  | null

interface ConfirmState {
  title: string
  body: string
  confirmLabel: string
  danger?: boolean
  onConfirm: () => Promise<void>
}

interface CallSession {
  channelId: string
  channelName: string
  kind: ChannelSummary['kind']
}

interface ChannelCacheEntry {
  messages: Message[]
  hasMore: boolean
  loaded: boolean
  loading: boolean
  loadingOlder: boolean
}

const EMPTY_CACHE_ENTRY: ChannelCacheEntry = {
  messages: [],
  hasMore: false,
  loaded: false,
  loading: false,
  loadingOlder: false,
}

function getInviteCodeFromPath(): string | null {
  const match = window.location.pathname.match(/^\/invite\/([^/]+)\/?$/)
  if (!match?.[1]) return null
  try {
    return decodeURIComponent(match[1]).trim() || null
  } catch {
    return null
  }
}

function summaryOf(user: User): UserSummary {
  return {
    id: user.id,
    name: user.name,
    title: user.title,
    bio: user.bio,
    statusEmoji: user.statusEmoji,
    statusText: user.statusText,
    statusExpiresAt: user.statusExpiresAt,
    avatarColor: user.avatarColor,
    avatarUrl: user.avatarUrl,
    isAgent: user.isAgent,
    dndUntil: user.dndUntil,
  }
}

function makeClientId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `c-${Date.now()}-${Math.random().toString(36).slice(2)}`
  }
}

function matchesMessage(message: Message, id: string, clientMsgId?: string | null): boolean {
  return message.id === id || Boolean(clientMsgId && message.clientMsgId === clientMsgId)
}

function normalizeIncomingMessage(message: Message, viewerId: string): Message {
  return {
    ...message,
    reactions: message.reactions.map((group) => ({
      ...group,
      reacted: group.userIds.includes(viewerId),
    })),
  }
}

function upsertMessage(list: Message[], incoming: Message): Message[] {
  const normalized: Message = { ...incoming, status: 'sent' }
  let index = list.findIndex((message) => message.id === normalized.id)
  if (index === -1 && normalized.clientMsgId) {
    index = list.findIndex((message) => message.clientMsgId === normalized.clientMsgId)
  }
  if (index === -1) {
    return [...list, normalized].sort((left, right) => left.seq - right.seq)
  }
  const next = [...list]
  next[index] = normalized
  return next
}

function mergeMessageUpdate(existing: Message, incoming: Message): Message {
  let latestReplyAt = existing.lastReplyAt ?? incoming.lastReplyAt
  if (existing.lastReplyAt && incoming.lastReplyAt && incoming.lastReplyAt > existing.lastReplyAt) {
    latestReplyAt = incoming.lastReplyAt
  }
  return {
    ...incoming,
    status: 'sent',
    replyCount: Math.max(existing.replyCount, incoming.replyCount),
    lastReplyAt: latestReplyAt,
  }
}

function updateAuthorInMessages(list: Message[], user: UserSummary): Message[] {
  let changed = false
  const next = list.map((message) => {
    if (message.author.id !== user.id) return message
    changed = true
    return { ...message, author: { ...message.author, ...user } }
  })
  return changed ? next : list
}

function PanelFallback({ label }: { label: string }) {
  return (
    <aside className="panel panel-fallback" aria-label={label} aria-busy="true">
      <div className="panel-loading">
        <LoaderCircle size={18} className="spin" aria-hidden="true" />
        {label}…
      </div>
    </aside>
  )
}

function ChatSkeleton() {
  return (
    <section className="chat-column chat-skeleton" aria-label="Cargando espacio" aria-busy="true">
      <div className="chat-skel-head">
        <span className="skeleton skeleton-circle" />
        <div className="chat-skel-head-text">
          <span className="skeleton skeleton-line skeleton-line-short" />
          <span className="skeleton skeleton-line skeleton-line-medium skeleton-dim" />
        </div>
        <div className="chat-skel-head-actions">
          <span className="skeleton skeleton-circle skeleton-circle-sm" />
          <span className="skeleton skeleton-circle skeleton-circle-sm" />
        </div>
      </div>
      <div className="chat-skel-body">
        {[0, 1, 2, 3, 4].map((item) => (
          <div className="chat-skel-row" key={item}>
            <span className="skeleton skeleton-avatar" />
            <div>
              <span className="skeleton skeleton-line skeleton-line-short" />
              <span className="skeleton skeleton-line" />
              <span
                className={`skeleton skeleton-line ${item % 2 === 0 ? 'skeleton-line-medium' : 'skeleton-line-short'}`}
              />
            </div>
          </div>
        ))}
      </div>
      <div className="chat-skel-composer">
        <span className="skeleton skeleton-line skeleton-line-medium" />
      </div>
      <span className="visually-hidden" role="status">
        Cargando tu espacio…
      </span>
    </section>
  )
}

function prefersDarkScheme(): boolean {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  } catch {
    return false
  }
}

function readNotifyPref(): boolean {
  try {
    return localStorage.getItem('nexo.notify') === 'on'
  } catch {
    return false
  }
}

export function App() {
  const [sessionChecked, setSessionChecked] = useState(false)
  const [desktopInfo, setDesktopInfo] = useState<DesktopInfo | null>(null)
  const [me, setMe] = useState<User | null>(null)
  const [myWorkspaces, setMyWorkspaces] = useState<WorkspaceSummary[]>([])
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null)
  const [boot, setBoot] = useState<BootstrapResponse | null>(null)
  const [bootLoading, setBootLoading] = useState(false)
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null)
  const [channelCache, setChannelCache] = useState<Record<string, ChannelCacheEntry>>({})
  const [thread, setThread] = useState<ThreadState | null>(null)
  const [panel, setPanel] = useState<PanelState>(null)
  const [onlineIds, setOnlineIds] = useState<Set<string>>(() => new Set())
  const [typingMap, setTypingMap] = useState<Record<string, Record<string, number>>>({})
  const [unreadMarker, setUnreadMarker] = useState<{
    channelId: string
    seq: number
    count: number
  } | null>(null)
  const [highlightMessageId, setHighlightMessageId] = useState<string | null>(null)
  const [bookmarkMessage, setBookmarkMessage] = useState<Message | null>(null)
  const [savedVersion, setSavedVersion] = useState(0)
  const [appearance, setAppearance] = useState<AppearancePreferences>(() => readCachedAppearance())
  const [systemDark, setSystemDark] = useState(prefersDarkScheme)
  const [appearanceSaving, setAppearanceSaving] = useState(false)
  const [appearanceError, setAppearanceError] = useState<string | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [modal, setModal] = useState<ModalState>(null)
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [searchSeed, setSearchSeed] = useState<SearchSeed | null>(null)
  const [inviteCode, setInviteCode] = useState<string | null>(getInviteCodeFromPath)
  const [inviteInfo, setInviteInfo] = useState<InviteInfo | null>(null)
  const [inviteError, setInviteError] = useState<string | null>(null)
  const [inviteJoining, setInviteJoining] = useState(false)
  const [activityCounts, setActivityCounts] = useState({
    mentions: 0,
    threads: 0,
    unread: 0,
  })
  const [activityVersion, setActivityVersion] = useState(0)
  const [notificationUnread, setNotificationUnread] = useState(0)
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPreferences | null>(null)
  const [notificationOverrides, setNotificationOverrides] = useState<NotificationOverride[]>([])
  const [notificationsVersion, setNotificationsVersion] = useState(0)
  const [agentTurns, setAgentTurns] = useState<Record<string, AgentStreamState>>({})
  const [approvals, setApprovals] = useState<Record<string, AgentApproval>>({})
  const [agentsVersion, setAgentsVersion] = useState(0)
  const [automationsVersion, setAutomationsVersion] = useState(0)
  const [forumVersion, setForumVersion] = useState(0)
  const [forumOpenTopic, setForumOpenTopic] = useState<{
    topicId: string
    nonce: number
  } | null>(null)
  const [favorites, setFavorites] = useState<string[]>([])
  const [notifyEnabled, setNotifyEnabled] = useState<boolean>(readNotifyPref)
  const [remindMessage, setRemindMessage] = useState<Message | null>(null)
  const [callsByChannel, setCallsByChannel] = useState<Record<string, CallSnapshot>>({})
  const [callSession, setCallSession] = useState<CallSession | null>(null)
  const [callMinimized, setCallMinimized] = useState(false)

  const favoritesRef = useRef<string[]>([])
  const notifyEnabledRef = useRef(notifyEnabled)
  const activeWorkspaceRef = useRef<string | null>(null)
  const activeChannelRef = useRef<string | null>(null)
  const bootRef = useRef<BootstrapResponse | null>(null)
  const meRef = useRef<User | null>(null)
  const appearanceRef = useRef(appearance)
  const systemDarkRef = useRef(systemDark)
  const appearanceVersionRef = useRef(0)
  const threadRef = useRef<ThreadState | null>(null)
  const panelRef = useRef<PanelState>(null)
  const channelCacheRef = useRef<Record<string, ChannelCacheEntry>>(channelCache)
  const refreshTimerRef = useRef<number | null>(null)
  const refreshAllRef = useRef<() => Promise<void>>(async () => undefined)
  const refreshWorkspaceRef = useRef<() => Promise<void>>(async () => undefined)
  const searchNonceRef = useRef(0)
  const threadRequestRef = useRef(0)
  const toastIdRef = useRef(0)
  const activityTimerRef = useRef<number | null>(null)
  const notificationPrefsRef = useRef<NotificationPreferences | null>(null)
  const notificationOverridesRef = useRef<NotificationOverride[]>([])
  const notificationBatcherRef = useRef<NotificationBatcher | null>(null)
  const notificationBatchFlushRef = useRef<(items: NotificationItem[]) => void>(() => undefined)
  const notificationWorkspaceMapRef = useRef(new WeakMap<NotificationItem, string>())
  const openWorkspaceRef = useRef<(workspaceId: string) => Promise<void>>(async () => undefined)
  const hadHelloRef = useRef(false)
  const summaryBusyRef = useRef(false)
  const openInboxRef = useRef<() => void>(() => undefined)
  const forumNonceRef = useRef(0)
  const initialLoadRecordedRef = useRef(false)
  const jumpToMessageRef = useRef<
    (channelId: string, messageId: string, parentId: string | null, seq: number) => Promise<void>
  >(async () => undefined)
  const initialTargetRef = useRef<AppLink | null>(parseLocationTarget())
  const callSessionRef = useRef<CallSession | null>(null)
  const callsByChannelRef = useRef<Record<string, CallSnapshot>>({})

  activeWorkspaceRef.current = activeWorkspaceId
  activeChannelRef.current = activeChannelId
  bootRef.current = boot
  meRef.current = me
  threadRef.current = thread
  panelRef.current = panel
  channelCacheRef.current = channelCache
  favoritesRef.current = favorites
  notifyEnabledRef.current = notifyEnabled
  notificationPrefsRef.current = notificationPrefs
  notificationOverridesRef.current = notificationOverrides
  callSessionRef.current = callSession
  callsByChannelRef.current = callsByChannel
  const inCallIds = useMemo(() => {
    const ids = new Set<string>()
    for (const call of Object.values(callsByChannel)) {
      for (const participant of call.participants) ids.add(participant.userId)
    }
    return ids
  }, [callsByChannel])
  const favoriteIds = useMemo(() => new Set(favorites), [favorites])

  const toast = useCallback(
    (
      message: string,
      tone: ToastItem['tone'] = 'info',
      options?: { actionLabel?: string; onAction?: () => void; duration?: number },
    ) => {
      toastIdRef.current += 1
      const id = toastIdRef.current
      setToasts((current) => [
        ...current.slice(-3),
        {
          id,
          message,
          tone,
          actionLabel: options?.actionLabel,
          onAction: options?.onAction,
        },
      ])
      window.setTimeout(
        () => setToasts((current) => current.filter((item) => item.id !== id)),
        options?.duration ?? (tone === 'error' ? 5000 : 3200),
      )
    },
    [],
  )

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((item) => item.id !== id))
  }, [])

  const commitThread = useCallback((next: ThreadState | null) => {
    threadRef.current = next
    setThread(next)
  }, [])

  const saveAppearance = useCallback((next: AppearancePreferences) => {
    const previous = appearanceRef.current
    appearanceRef.current = next
    setAppearance(next)
    setAppearanceError(null)
    writeCachedAppearance(next)
    applyAppearance(document.documentElement, next, systemDarkRef.current, document)
    if (!meRef.current) return
    const version = ++appearanceVersionRef.current
    setAppearanceSaving(true)
    void api
      .updateAppearance(next)
      .then((result) => {
        if (appearanceVersionRef.current !== version) return
        setMe((current) => (current ? { ...current, appearance: result.user.appearance } : current))
        setAppearanceSaving(false)
        setAppearanceError(null)
      })
      .catch((error: unknown) => {
        if (appearanceVersionRef.current !== version) return
        appearanceRef.current = previous
        setAppearance(previous)
        writeCachedAppearance(previous)
        applyAppearance(document.documentElement, previous, systemDarkRef.current, document)
        setAppearanceSaving(false)
        setAppearanceError(
          error instanceof ApiError ? error.message : 'No se pudo guardar la apariencia.',
        )
      })
  }, [])

  const toggleTheme = useCallback(() => {
    saveAppearance(toggleThemePreference(appearanceRef.current, systemDarkRef.current))
  }, [saveAppearance])

  const toggleDensity = useCallback(() => {
    saveAppearance(toggleDensityPreference(appearanceRef.current))
  }, [saveAppearance])

  const openAppearance = useCallback(() => {
    setAppearanceError(null)
    setModal({ type: 'appearance' })
  }, [])

  const openUpdateCheck = useCallback(() => {
    setModal({ type: 'update', manual: true })
  }, [])

  const dismissUpdate = useCallback((version: string) => {
    dismissUpdateVersion(version)
  }, [])

  const toggleFavorite = useCallback(
    async (channelId: string) => {
      const workspaceId = activeWorkspaceRef.current
      const previous = favoritesRef.current
      const isFavorite = previous.includes(channelId)
      const optimistic = isFavorite
        ? previous.filter((id) => id !== channelId)
        : [...previous, channelId]
      favoritesRef.current = optimistic
      setFavorites(optimistic)
      if (!workspaceId) return
      try {
        const result = isFavorite
          ? await api.removeFavorite(workspaceId, channelId)
          : await api.addFavorite(workspaceId, channelId)
        if (activeWorkspaceRef.current !== workspaceId) return
        favoritesRef.current = result.favorites
        setFavorites(result.favorites)
      } catch (error) {
        if (activeWorkspaceRef.current === workspaceId) {
          favoritesRef.current = previous
          setFavorites(previous)
        }
        toast(
          error instanceof ApiError ? error.message : 'No se pudieron actualizar los favoritos.',
          'error',
        )
      }
    },
    [toast],
  )

  const reorderFavorites = useCallback(
    async (channelIds: string[]) => {
      const workspaceId = activeWorkspaceRef.current
      const previous = favoritesRef.current
      favoritesRef.current = channelIds
      setFavorites(channelIds)
      if (!workspaceId) return
      try {
        const result = await api.reorderFavorites(workspaceId, channelIds)
        if (activeWorkspaceRef.current !== workspaceId) return
        favoritesRef.current = result.favorites
        setFavorites(result.favorites)
      } catch (error) {
        if (activeWorkspaceRef.current === workspaceId) {
          favoritesRef.current = previous
          setFavorites(previous)
        }
        toast(
          error instanceof ApiError ? error.message : 'No se pudo guardar el orden de favoritos.',
          'error',
        )
      }
    },
    [toast],
  )

  const toggleNotifications = useCallback(async () => {
    if (notifyEnabledRef.current) {
      notifyEnabledRef.current = false
      setNotifyEnabled(false)
      try {
        localStorage.setItem('nexo.notify', 'off')
      } catch {
        // Sin acceso al almacenamiento local.
      }
      toast('Notificaciones del escritorio desactivadas.', 'info')
      return
    }
    const granted = await ensureNotificationPermission()
    if (!granted) {
      toast(
        'El sistema bloqueó las notificaciones. Actívalas en los ajustes del navegador o de Windows.',
        'error',
      )
      return
    }
    notifyEnabledRef.current = true
    setNotifyEnabled(true)
    try {
      localStorage.setItem('nexo.notify', 'on')
    } catch {
      // Sin acceso al almacenamiento local.
    }
    toast('Notificaciones del escritorio activadas.', 'success')
  }, [toast])

  // Si hay avisos activados, comprobamos el permiso al iniciar sesión.
  useEffect(() => {
    if (!me || !notifyEnabled) return
    void ensureNotificationPermission().catch(() => false)
  }, [me, notifyEnabled])

  const clearInviteState = useCallback(() => {
    if (window.location.pathname.startsWith('/invite/')) window.history.replaceState(null, '', '/')
    setInviteCode(null)
    setInviteInfo(null)
    setInviteError(null)
  }, [])

  // Sesión inicial.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const data = await api.me()
        if (cancelled) return
        setMe(data.user)
        setMyWorkspaces(data.workspaces)
      } catch {
        if (!cancelled) {
          setMe(null)
          setMyWorkspaces([])
        }
      } finally {
        if (!cancelled) setSessionChecked(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // Origen público opcional para enlaces de invitación y permanentes.
  useEffect(() => {
    let cancelled = false
    api
      .config()
      .then((data) => {
        if (!cancelled) setPublicOrigin(data.publicUrl)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  // Información pública de una invitación.
  useEffect(() => {
    if (!inviteCode) return
    let cancelled = false
    setInviteInfo(null)
    setInviteError(null)
    api
      .inviteInfo(inviteCode)
      .then((info) => {
        if (!cancelled) setInviteInfo(info)
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setInviteError(error instanceof ApiError ? error.message : 'La invitación no es válida.')
        }
      })
    return () => {
      cancelled = true
    }
  }, [inviteCode])

  // Apariencia: se aplica al documento y se guarda en caché; el servidor manda al entrar.
  appearanceRef.current = appearance
  systemDarkRef.current = systemDark
  const resolvedTheme = resolveTheme(appearance.theme, systemDark)

  useEffect(() => {
    writeCachedAppearance(appearance)
    applyAppearance(document.documentElement, appearance, systemDark, document)
  }, [appearance, systemDark])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  // Limpieza de indicadores de escritura caducados.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now()
      setTypingMap((previous) => {
        let changed = false
        const next: Record<string, Record<string, number>> = {}
        for (const [channelId, users] of Object.entries(previous)) {
          const kept: Record<string, number> = {}
          for (const [userId, expiry] of Object.entries(users)) {
            if (expiry > now) kept[userId] = expiry
            else changed = true
          }
          if (Object.keys(kept).length > 0) next[channelId] = kept
        }
        return changed ? next : previous
      })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])

  // Atajo Ctrl/Cmd + K.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        if (!meRef.current) return
        event.preventDefault()
        if (!modal && !confirm) setPaletteOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modal, confirm])

  const applyUpdatedMessage = useCallback(
    (raw: Message) => {
      const message = normalizeIncomingMessage(raw, meRef.current?.id ?? '')
      const currentThread = threadRef.current
      if (currentThread) {
        let changed = false
        let parent = currentThread.parent
        if (parent.id === message.id) {
          parent = mergeMessageUpdate(parent, message)
          changed = true
        }
        const replies = currentThread.replies.map((reply) => {
          if (reply.id !== message.id) return reply
          changed = true
          return mergeMessageUpdate(reply, message)
        })
        if (changed) commitThread({ ...currentThread, parent, replies })
      }
      if (!message.parentId) {
        setChannelCache((previous) => {
          const entry = previous[message.channelId]
          if (!entry) return previous
          let changed = false
          const messages = entry.messages.map((existing) => {
            if (existing.id !== message.id) return existing
            changed = true
            return mergeMessageUpdate(existing, message)
          })
          return changed ? { ...previous, [message.channelId]: { ...entry, messages } } : previous
        })
      }
    },
    [commitThread],
  )

  const applyDeletedLocal = useCallback(
    (messageId: string, channelId: string, parentId: string | null) => {
      const tombstone = new Date().toISOString()
      const currentThread = threadRef.current
      let parentCount: number | null = null
      let parentLastReplyAt: string | null | undefined
      if (parentId) {
        if (currentThread && currentThread.parent.id === parentId) {
          const replies = currentThread.replies.filter((reply) => reply.id !== messageId)
          const updatedParent = {
            ...currentThread.parent,
            replyCount: replies.length,
            lastReplyAt: replies[replies.length - 1]?.createdAt ?? null,
          }
          commitThread({ ...currentThread, parent: updatedParent, replies })
          parentCount = replies.length
          parentLastReplyAt = updatedParent.lastReplyAt
        }
      } else if (currentThread && currentThread.parent.id === messageId) {
        commitThread({
          ...currentThread,
          parent: {
            ...currentThread.parent,
            deletedAt: currentThread.parent.deletedAt ?? tombstone,
            content: '',
            attachments: [],
            reactions: [],
          },
        })
      }
      setChannelCache((previous) => {
        const entry = previous[channelId]
        if (!entry) return previous
        let messages: Message[]
        if (parentId) {
          messages = entry.messages.map((message) => {
            if (message.id !== parentId) return message
            return {
              ...message,
              replyCount: parentCount ?? Math.max(0, message.replyCount - 1),
              lastReplyAt: parentCount !== null ? (parentLastReplyAt ?? null) : message.lastReplyAt,
            }
          })
        } else {
          messages = entry.messages.flatMap((message) => {
            if (message.id !== messageId) return [message]
            if (message.replyCount > 0) {
              return [
                {
                  ...message,
                  deletedAt: message.deletedAt ?? tombstone,
                  content: '',
                  attachments: [],
                  reactions: [],
                },
              ]
            }
            return []
          })
        }
        return { ...previous, [channelId]: { ...entry, messages } }
      })
    },
    [commitThread],
  )

  const applyReactionsLocal = useCallback(
    (messageId: string, channelId: string, parentId: string | null, reactions: ReactionGroup[]) => {
      const viewerId = meRef.current?.id ?? ''
      const normalized = reactions.map((group) => ({
        ...group,
        reacted: group.userIds.includes(viewerId),
      }))
      const currentThread = threadRef.current
      if (currentThread) {
        let changed = false
        let parent = currentThread.parent
        if (parent.id === messageId) {
          parent = { ...parent, reactions: normalized }
          changed = true
        }
        const replies = currentThread.replies.map((reply) => {
          if (reply.id !== messageId) return reply
          changed = true
          return { ...reply, reactions: normalized }
        })
        if (changed) commitThread({ ...currentThread, parent, replies })
      }
      if (!parentId) {
        setChannelCache((previous) => {
          const entry = previous[channelId]
          if (!entry) return previous
          let changed = false
          const messages = entry.messages.map((message) => {
            if (message.id !== messageId) return message
            changed = true
            return { ...message, reactions: normalized }
          })
          return changed ? { ...previous, [channelId]: { ...entry, messages } } : previous
        })
      }
    },
    [commitThread],
  )

  const applyPinnedLocal = useCallback(
    (messageId: string, channelId: string, pinned: boolean, pinnedCount: number) => {
      const currentThread = threadRef.current
      if (currentThread) {
        let changed = false
        let parent = currentThread.parent
        if (parent.id === messageId) {
          parent = { ...parent, pinned }
          changed = true
        }
        const replies = currentThread.replies.map((reply) => {
          if (reply.id !== messageId) return reply
          changed = true
          return { ...reply, pinned }
        })
        if (changed) commitThread({ ...currentThread, parent, replies })
      }
      setChannelCache((previous) => {
        const entry = previous[channelId]
        if (!entry) return previous
        let changed = false
        const messages = entry.messages.map((message) => {
          if (message.id !== messageId) return message
          changed = true
          return { ...message, pinned }
        })
        return changed ? { ...previous, [channelId]: { ...entry, messages } } : previous
      })
      setBoot((previous) => {
        if (!previous) return previous
        const patch = (channel: ChannelSummary): ChannelSummary =>
          channel.id === channelId ? { ...channel, pinnedCount } : channel
        return {
          ...previous,
          channels: previous.channels.map(patch),
          dms: previous.dms.map(patch),
        }
      })
    },
    [commitThread],
  )

  const applySavedLocal = useCallback(
    (messageId: string, saved: boolean, tag = '', note = '') => {
      const nextFields = {
        saved,
        savedTag: saved ? tag : '',
        savedNote: saved ? note : '',
      }
      const currentThread = threadRef.current
      if (currentThread) {
        let changed = false
        let parent = currentThread.parent
        if (parent.id === messageId) {
          parent = { ...parent, ...nextFields }
          changed = true
        }
        const replies = currentThread.replies.map((reply) => {
          if (reply.id !== messageId) return reply
          changed = true
          return { ...reply, ...nextFields }
        })
        if (changed) commitThread({ ...currentThread, parent, replies })
      }
      setChannelCache((previous) => {
        let changed = false
        const next: Record<string, ChannelCacheEntry> = { ...previous }
        for (const [channelId, entry] of Object.entries(previous)) {
          const messages = entry.messages.map((message) => {
            if (message.id !== messageId) return message
            changed = true
            return { ...message, ...nextFields }
          })
          if (messages !== entry.messages) next[channelId] = { ...entry, messages }
        }
        return changed ? next : previous
      })
      setSavedVersion((version) => version + 1)
    },
    [commitThread],
  )

  const scheduleRefresh = useCallback(() => {
    if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current)
    refreshTimerRef.current = window.setTimeout(() => {
      void refreshAllRef.current()
    }, 150)
  }, [])

  const refreshActivity = useCallback(async () => {
    const workspaceId = activeWorkspaceRef.current
    if (!workspaceId) return
    try {
      const data = await api.activity(workspaceId)
      if (activeWorkspaceRef.current !== workspaceId) return
      setActivityCounts(data.counts)
      setActivityVersion((version) => version + 1)
    } catch {
      // La bandeja vuelve a intentarlo cuando se abre.
    }
  }, [])

  const scheduleActivityRefresh = useCallback(() => {
    if (activityTimerRef.current) window.clearTimeout(activityTimerRef.current)
    activityTimerRef.current = window.setTimeout(() => {
      void refreshActivity()
    }, 500)
  }, [refreshActivity])

  const markNotificationSeen = useCallback(
    (workspaceId: string | null, viewerId: string | null, at = Date.now()) => {
      if (!workspaceId || !viewerId) return
      try {
        localStorage.setItem(`nexo.notifications.lastSeen.${viewerId}.${workspaceId}`, String(at))
      } catch {
        // Sin acceso al almacenamiento local.
      }
    },
    [],
  )

  const applyNotificationOverview = useCallback(
    (overview: NotificationsOverviewResponse, refreshCounters: boolean) => {
      const previous = notificationPrefsRef.current
      const previousOverrides = notificationOverridesRef.current
      const changed =
        Boolean(previous) &&
        (previous?.mode !== overview.preferences.mode ||
          previous?.mutedAgentIds.join(',') !== overview.preferences.mutedAgentIds.join(',') ||
          JSON.stringify(previousOverrides) !== JSON.stringify(overview.overrides))
      setNotificationUnread(overview.counts.unread)
      setNotificationPrefs(overview.preferences)
      notificationPrefsRef.current = overview.preferences
      setNotificationOverrides(overview.overrides)
      notificationOverridesRef.current = overview.overrides
      if (refreshCounters && changed) void refreshWorkspaceRef.current()
    },
    [],
  )

  const refreshNotificationState = useCallback(async () => {
    const workspaceId = activeWorkspaceRef.current
    if (!workspaceId) return
    try {
      const data = await api.notificationsOverview(workspaceId)
      if (activeWorkspaceRef.current !== workspaceId) return
      applyNotificationOverview(data, true)
    } catch {
      // El panel y los eventos en directo vuelven a intentarlo.
    }
  }, [applyNotificationOverview])

  const handleNotificationOverview = useCallback(
    (overview: NotificationsOverviewResponse) => {
      applyNotificationOverview(overview, true)
    },
    [applyNotificationOverview],
  )

  const handleNotificationUnread = useCallback((unread: number) => {
    setNotificationUnread(unread)
  }, [])

  const handleDndChanged = useCallback((updated: User, dndUntil: string | null) => {
    const patch = <T extends { id: string; dndUntil?: string | null }>(item: T): T =>
      item.id === updated.id ? { ...item, ...updated, dndUntil } : item
    setMe((previous) => (previous ? { ...previous, ...updated, dndUntil } : previous))
    setBoot((previous) =>
      previous
        ? {
            ...previous,
            members: previous.members.map((member) => patch(member)),
            dms: previous.dms.map((dm) =>
              dm.dmUser?.id === updated.id
                ? { ...dm, dmUser: { ...dm.dmUser, ...updated, dndUntil } }
                : dm,
            ),
          }
        : previous,
    )
    setNotificationPrefs((previous) => {
      if (!previous) return previous
      const next = { ...previous, dndUntil, dndActive: Boolean(dndUntil) }
      notificationPrefsRef.current = next
      return next
    })
  }, [])

  const checkMissedSummary = useCallback(
    async (workspaceId: string, reconnect: boolean) => {
      const viewer = meRef.current
      if (!viewer || summaryBusyRef.current) return
      const key = `nexo.notifications.lastSeen.${viewer.id}.${workspaceId}`
      let stored = 0
      try {
        stored = Number(localStorage.getItem(key) ?? '0') || 0
      } catch {
        stored = 0
      }
      const now = Date.now()
      if (!stored || (!reconnect && now - stored < 60_000)) {
        markNotificationSeen(workspaceId, viewer.id, now)
        return
      }
      summaryBusyRef.current = true
      try {
        const summary = await api.notificationsSummary(workspaceId, new Date(stored).toISOString())
        if (activeWorkspaceRef.current === workspaceId && summary.total > 0) {
          const text = missedSummaryText(summary)
          toast(text, 'info', {
            actionLabel: 'Ver notificaciones',
            onAction: () => openInboxRef.current(),
            duration: 9000,
          })
          if (
            notifyEnabledRef.current &&
            summary.systemAllowed &&
            systemNotificationsAllowed(notificationPrefsRef.current, new Date())
          ) {
            void showDesktopNotification({
              title: 'Novedades mientras no estabas',
              body: text,
              tag: `nexo-summary-${workspaceId}`,
              onClick: () => openInboxRef.current(),
            })
          }
        }
      } catch {
        // Si falla el resumen, no interrumpimos la vuelta a la aplicación.
      } finally {
        summaryBusyRef.current = false
        markNotificationSeen(workspaceId, viewer.id, Date.now())
      }
    },
    [markNotificationSeen, toast],
  )

  // Aprobaciones pendientes del canal activo (para refrescar tras recargar la página).
  const loadChannelApprovals = useCallback(async (channelId: string) => {
    try {
      const result = await api.channelApprovals(channelId)
      if (activeChannelRef.current !== channelId) return
      setApprovals((previous) => {
        const next = { ...previous }
        for (const [id, approval] of Object.entries(next)) {
          if (approval.channelId === channelId && approval.status === 'pending') delete next[id]
        }
        for (const approval of result.approvals) next[approval.id] = approval
        return next
      })
    } catch {
      // Sin permisos o sin conexión: el flujo en directo seguirá actualizando.
    }
  }, [])

  const activateChannel = useCallback(
    async (
      channelId: string,
      sourceBoot?: BootstrapResponse | null,
      options: { closePanels?: boolean; preserveUnreadMarker?: boolean; force?: boolean } = {},
    ) => {
      const startedAt = performance.now()
      const source = sourceBoot ?? bootRef.current
      if (!source) return
      const summary = [...source.channels, ...source.dms].find(
        (channel) => channel.id === channelId,
      )
      if (!summary) return

      const closePanels = options.closePanels ?? true
      const switchingChannel = activeChannelRef.current !== channelId
      activeChannelRef.current = channelId
      setActiveChannelId(channelId)
      if (switchingChannel) setForumOpenTopic(null)
      void loadChannelApprovals(channelId)
      setHighlightMessageId(null)
      if (!options.preserveUnreadMarker) setUnreadMarker(null)
      if (closePanels) {
        setPanel(null)
        panelRef.current = null
        commitThread(null)
      }
      setSidebarOpen(false)
      try {
        localStorage.setItem(`nexo.channel.${source.workspace.id}`, channelId)
      } catch {
        // Sin acceso al almacenamiento local.
      }
      if (!window.location.pathname.startsWith('/invite/')) {
        window.history.replaceState(null, '', `/?c=${encodeURIComponent(channelId)}`)
      }
      setChannelCache((previous) => {
        const existing = previous[channelId]
        return {
          ...previous,
          [channelId]: {
            messages: existing?.messages ?? [],
            hasMore: existing?.hasMore ?? false,
            loaded: existing?.loaded ?? false,
            loading: !existing?.loaded,
            loadingOlder: false,
          },
        }
      })

      // Cambio de canal instantáneo: la caché local ya tiene la conversación.
      const cached = channelCacheRef.current[channelId]
      if (cached?.loaded && !options.force) {
        if (!options.preserveUnreadMarker && summary.unreadCount > 0) {
          const firstUnreadSeq =
            summary.firstUnreadSeq ??
            cached.messages.find(
              (message) =>
                !message.parentId &&
                message.seq > summary.lastReadSeq &&
                message.author.id !== meRef.current?.id,
            )?.seq
          setUnreadMarker(
            firstUnreadSeq !== undefined && firstUnreadSeq !== null
              ? { channelId, seq: firstUnreadSeq, count: summary.unreadCount }
              : null,
          )
        }
        const maxSeq = Math.max(
          summary.lastSeq,
          ...cached.messages.map((message) => message.seq),
          0,
        )
        const patch = (channel: ChannelSummary): ChannelSummary =>
          channel.id === channelId
            ? {
                ...channel,
                unreadCount: 0,
                hasUnreadMentions: false,
                firstUnreadSeq: null,
                lastReadSeq: Math.max(channel.lastReadSeq, maxSeq),
                lastSeq: Math.max(channel.lastSeq, maxSeq),
              }
            : channel
        setBoot((previous) =>
          previous
            ? {
                ...previous,
                channels: previous.channels.map(patch),
                dms: previous.dms.map(patch),
              }
            : previous,
        )
        if (maxSeq > 0) void api.markRead(channelId, maxSeq).catch(() => undefined)
        scheduleActivityRefresh()
        requestAnimationFrame(() => recordPerf('channel-switch', performance.now() - startedAt))
        return
      }

      try {
        const result = await api.messages(channelId)
        if (activeChannelRef.current !== channelId) return
        setChannelCache((previous) => ({
          ...previous,
          [channelId]: {
            messages: result.messages,
            hasMore: result.hasMore,
            loaded: true,
            loading: false,
            loadingOlder: false,
          },
        }))
        if (!options.preserveUnreadMarker && summary.unreadCount > 0) {
          const firstUnreadSeq =
            summary.firstUnreadSeq ??
            result.messages.find(
              (message) =>
                !message.parentId &&
                message.seq > summary.lastReadSeq &&
                message.author.id !== meRef.current?.id,
            )?.seq
          setUnreadMarker(
            firstUnreadSeq !== undefined && firstUnreadSeq !== null
              ? { channelId, seq: firstUnreadSeq, count: summary.unreadCount }
              : null,
          )
        }
        const maxSeq = Math.max(
          summary.lastSeq,
          ...result.messages.map((message) => message.seq),
          0,
        )
        const patch = (channel: ChannelSummary): ChannelSummary =>
          channel.id === channelId
            ? {
                ...channel,
                unreadCount: 0,
                hasUnreadMentions: false,
                firstUnreadSeq: null,
                lastReadSeq: Math.max(channel.lastReadSeq, maxSeq),
                lastSeq: Math.max(channel.lastSeq, maxSeq),
              }
            : channel
        setBoot((previous) =>
          previous
            ? {
                ...previous,
                channels: previous.channels.map(patch),
                dms: previous.dms.map(patch),
              }
            : previous,
        )
        if (maxSeq > 0) void api.markRead(channelId, maxSeq).catch(() => undefined)
        scheduleActivityRefresh()
        requestAnimationFrame(() => recordPerf('channel-switch', performance.now() - startedAt))
      } catch (error) {
        if (activeChannelRef.current !== channelId) return
        setChannelCache((previous) => ({
          ...previous,
          [channelId]: { ...(previous[channelId] ?? EMPTY_CACHE_ENTRY), loading: false },
        }))
        if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
          toast('Este canal ya no está disponible.', 'error')
          void refreshWorkspaceRef.current()
        } else if (error instanceof ApiError) {
          toast(error.message, 'error')
        }
      }
    },
    [commitThread, loadChannelApprovals, scheduleActivityRefresh, toast],
  )

  const openAppLink = useCallback(
    async (type: AppLinkType, id: string) => {
      try {
        if (type === 'message') {
          const detail = await api.messageDetail(id)
          await jumpToMessageRef.current(
            detail.channel.id,
            detail.message.id,
            detail.message.parentId,
            detail.message.seq,
          )
          window.history.replaceState(null, '', `/m/${encodeURIComponent(id)}`)
          return
        }
        if (type === 'note') {
          const note = await api.note(id)
          await activateChannel(note.channelId, bootRef.current, { closePanels: true })
          const next: PanelState = { type: 'note', noteId: id }
          panelRef.current = next
          setPanel(next)
          window.history.replaceState(null, '', `/notes/${encodeURIComponent(id)}`)
          return
        }
        if (type === 'list') {
          const detail = await api.list(id)
          await activateChannel(detail.list.channelId, bootRef.current, { closePanels: true })
          const next: PanelState = { type: 'lists', listId: id }
          panelRef.current = next
          setPanel(next)
          window.history.replaceState(null, '', `/lists/${encodeURIComponent(id)}`)
          return
        }
        const detail = await api.forumTopic(id)
        await activateChannel(detail.topic.channelId, bootRef.current, { closePanels: true })
        forumNonceRef.current += 1
        setForumOpenTopic({ topicId: id, nonce: forumNonceRef.current })
        window.history.replaceState(null, '', `/forum/topics/${encodeURIComponent(id)}`)
      } catch (error) {
        toast(error instanceof ApiError ? error.message : 'No se pudo abrir el enlace.', 'error')
      }
    },
    [activateChannel, toast],
  )

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return
      }
      const target = event.target as Element | null
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!anchor) return
      const link = parseAppLink(anchor.getAttribute('href') ?? '')
      if (!link) return
      event.preventDefault()
      void openAppLink(link.type, link.id)
    }
    const onPopState = () => {
      const link = parseLocationTarget()
      if (link) void openAppLink(link.type, link.id)
    }
    document.addEventListener('click', onClick)
    window.addEventListener('popstate', onPopState)
    return () => {
      document.removeEventListener('click', onClick)
      window.removeEventListener('popstate', onPopState)
    }
  }, [openAppLink])

  const applyCallsSnapshot = useCallback((calls: CallSnapshot[]) => {
    setCallsByChannel(Object.fromEntries(calls.map((call) => [call.channelId, call])))
  }, [])

  const refreshCalls = useCallback(async () => {
    try {
      const data = await api.calls()
      applyCallsSnapshot(data.calls)
    } catch {
      // Si falla la carga inicial, los eventos en directo mantendrán el estado.
    }
  }, [applyCallsSnapshot])

  const handleAccessRevoked = useCallback(
    async (workspaceId: string, reason: 'removed' | 'suspended') => {
      if (activeWorkspaceRef.current === workspaceId) {
        bootRef.current = null
        activeWorkspaceRef.current = null
        activeChannelRef.current = null
        threadRef.current = null
        panelRef.current = null
        channelCacheRef.current = {}
        favoritesRef.current = []
        setBoot(null)
        setActiveWorkspaceId(null)
        setActiveChannelId(null)
        setBootLoading(false)
        commitThread(null)
        setPanel(null)
        setChannelCache({})
        setFavorites([])
        setUnreadMarker(null)
        setHighlightMessageId(null)
        setSearchSeed(null)
        setForumOpenTopic(null)
        setAgentTurns({})
        setApprovals({})
        setCallSession(null)
        setCallMinimized(false)
        setTypingMap({})
        setOnlineIds(new Set())
        setActivityCounts({ mentions: 0, threads: 0, unread: 0 })
        setNotificationUnread(0)
        setNotificationPrefs(null)
        notificationPrefsRef.current = null
        setModal(null)
        setConfirm(null)
        setPaletteOpen(false)
        setSidebarOpen(false)
      }
      toast(
        reason === 'suspended'
          ? 'Tu cuenta quedó suspendida en este espacio.'
          : 'Ya no tienes acceso a este espacio: te expulsaron.',
        'error',
      )
      try {
        const data = await api.me()
        setMe(data.user)
        setMyWorkspaces(data.workspaces)
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          setMe(null)
          setMyWorkspaces([])
        }
      }
    },
    [commitThread, toast],
  )

  const handleRealtimeEvent = useCallback(
    (event: ServerRealtimeEvent) => {
      emitRealtimeEvent(event)
      const bumpForumIfActive = (channelId: string | null | undefined): void => {
        if (!channelId || activeChannelRef.current !== channelId) return
        const current = bootRef.current
        if (!current) return
        const channel = [...current.channels, ...current.dms].find((item) => item.id === channelId)
        if (channel && isForumChannel(channel)) setForumVersion((version) => version + 1)
      }
      switch (event.type) {
        case 'hello': {
          setOnlineIds(new Set(event.onlineUserIds))
          const wsId = activeWorkspaceRef.current
          const reconnect = hadHelloRef.current
          hadHelloRef.current = true
          if (wsId) void checkMissedSummary(wsId, reconnect)
          const channelId = activeChannelRef.current
          if (channelId && bootRef.current) {
            void activateChannel(channelId, bootRef.current, {
              closePanels: false,
              preserveUnreadMarker: true,
              force: true,
            })
          }
          break
        }
        case 'presence.changed': {
          setOnlineIds((previous) => {
            const next = new Set(previous)
            if (event.online) next.add(event.userId)
            else next.delete(event.userId)
            return next
          })
          break
        }
        case 'typing.started': {
          setTypingMap((previous) => ({
            ...previous,
            [event.channelId]: {
              ...(previous[event.channelId] ?? {}),
              [event.userId]: Date.now() + 4200,
            },
          }))
          break
        }
        case 'typing.stopped': {
          setTypingMap((previous) => {
            const current = previous[event.channelId]
            if (!current || !(event.userId in current)) return previous
            const nextChannel = { ...current }
            delete nextChannel[event.userId]
            return { ...previous, [event.channelId]: nextChannel }
          })
          break
        }
        case 'workspace.refresh': {
          scheduleRefresh()
          break
        }
        case 'workspace.access_revoked': {
          void handleAccessRevoked(event.workspaceId, event.reason)
          break
        }
        case 'favorites.updated': {
          if (event.workspaceId === activeWorkspaceRef.current) {
            favoritesRef.current = event.favorites
            setFavorites(event.favorites)
          }
          break
        }
        case 'forum.refresh': {
          if (event.channelId === activeChannelRef.current) {
            setForumVersion((version) => version + 1)
          }
          break
        }
        case 'agents.refresh': {
          setAgentsVersion((version) => version + 1)
          break
        }
        case 'automations.refresh': {
          setAutomationsVersion((version) => version + 1)
          break
        }
        case 'notification.created': {
          const item = event.notification
          if (!item.read) setNotificationUnread((count) => count + 1)
          setNotificationsVersion((version) => version + 1)
          markNotificationSeen(activeWorkspaceRef.current, meRef.current?.id ?? null)
          const workspaceId = activeWorkspaceRef.current
          if (workspaceId) notificationWorkspaceMapRef.current.set(item, workspaceId)
          const activeVisible =
            Boolean(item.channel && activeChannelRef.current === item.channel.id) &&
            document.visibilityState === 'visible'
          const focusedActive = activeVisible && document.hasFocus()
          if (!item.read && item.channel && item.kind === 'mention' && !activeVisible) {
            const channelId = item.channel.id
            const patchChannel = (channel: ChannelSummary): ChannelSummary =>
              channel.id === channelId ? { ...channel, hasUnreadMentions: true } : channel
            setBoot((previous) =>
              previous
                ? {
                    ...previous,
                    channels: previous.channels.map(patchChannel),
                    dms: previous.dms.map(patchChannel),
                  }
                : previous,
            )
          }
          if (
            event.system &&
            !focusedActive &&
            systemNotificationsAllowed(notificationPrefsRef.current, new Date())
          ) {
            const wantsDesktop = notifyEnabledRef.current
            const wantsSound = notificationPrefsRef.current?.soundEnabled !== false
            if (wantsDesktop || wantsSound) {
              if (!notificationBatcherRef.current) {
                notificationBatcherRef.current = createNotificationBatcher({
                  delayMs: 1500,
                  onFlush: (items) => notificationBatchFlushRef.current(items),
                })
              }
              notificationBatcherRef.current.push(item)
            }
          }
          break
        }
        case 'notifications.refresh': {
          setNotificationsVersion((version) => version + 1)
          void refreshNotificationState()
          break
        }
        case 'automation.notification': {
          toast(`Automatización «${event.ruleName}»: ${event.text}`, 'info')
          if (
            notifyEnabledRef.current &&
            systemNotificationsAllowed(notificationPrefsRef.current, new Date())
          ) {
            void showDesktopNotification({
              title: `Automatización «${event.ruleName}»`,
              body: event.text.replace(/\s+/g, ' ').trim().slice(0, 140),
              tag: `nexo-automation-${event.ruleId}`,
              onClick: () => {
                if (event.channelId) void activateChannel(event.channelId, bootRef.current)
              },
            })
          }
          break
        }
        case 'agent.turn': {
          const snapshot = event.turn
          setAgentTurns((previous) => ({
            ...previous,
            [snapshot.id]: { ...snapshot, text: previous[snapshot.id]?.text ?? '' },
          }))
          break
        }
        case 'agent.turn.delta': {
          setAgentTurns((previous) => {
            const existing: AgentStreamState = previous[event.turnId] ?? {
              id: event.turnId,
              agentId: event.agentId,
              channelId: event.channelId,
              parentId: event.parentId,
              status: 'running',
              tool: null,
              createdAt: new Date().toISOString(),
              text: '',
              testMode: false,
              previews: [],
            }
            return {
              ...previous,
              [event.turnId]: { ...existing, text: existing.text + event.delta },
            }
          })
          break
        }
        case 'agent.turn.finished': {
          setAgentTurns((previous) => {
            if (!(event.turnId in previous)) return previous
            const next = { ...previous }
            delete next[event.turnId]
            return next
          })
          setApprovals((previous) => {
            let changed = false
            const next: Record<string, AgentApproval> = {}
            for (const [id, approval] of Object.entries(previous)) {
              if (approval.turnId === event.turnId) changed = true
              else next[id] = approval
            }
            return changed ? next : previous
          })
          setAgentsVersion((version) => version + 1)
          if (event.status === 'failed') {
            toast(
              event.error
                ? `El agente no pudo terminar: ${event.error}`
                : 'El agente no pudo terminar el turno.',
              'error',
            )
          }
          break
        }
        case 'agent.approval': {
          const approval = event.approval
          setApprovals((previous) => ({ ...previous, [approval.id]: approval }))
          setAgentsVersion((version) => version + 1)
          break
        }
        case 'member.updated': {
          const user = event.user
          setBoot((previous) => {
            if (!previous) return previous
            return {
              ...previous,
              members: previous.members.map((member) =>
                member.id === user.id ? { ...member, ...user } : member,
              ),
              dms: previous.dms.map((dm) =>
                dm.dmUser?.id === user.id
                  ? {
                      ...dm,
                      name: user.name,
                      description: user.title || 'Mensaje directo',
                      dmUser: { ...dm.dmUser, ...user },
                    }
                  : dm,
              ),
            }
          })
          setChannelCache((previous) => {
            let changed = false
            const next: Record<string, ChannelCacheEntry> = { ...previous }
            for (const [channelId, entry] of Object.entries(previous)) {
              const messages = updateAuthorInMessages(entry.messages, user)
              if (messages !== entry.messages) {
                changed = true
                next[channelId] = { ...entry, messages }
              }
            }
            return changed ? next : previous
          })
          const currentThread = threadRef.current
          if (currentThread) {
            const parent = {
              ...currentThread.parent,
              author:
                currentThread.parent.author.id === user.id
                  ? { ...currentThread.parent.author, ...user }
                  : currentThread.parent.author,
            }
            const replies = currentThread.replies.map((reply) =>
              reply.author.id === user.id
                ? { ...reply, author: { ...reply.author, ...user } }
                : reply,
            )
            commitThread({ ...currentThread, parent, replies })
          }
          if (meRef.current?.id === user.id) {
            setMe((previous) => (previous ? { ...previous, ...user } : previous))
          }
          break
        }
        case 'message.updated': {
          applyUpdatedMessage(event.message)
          bumpForumIfActive(event.message.channelId)
          break
        }
        case 'message.deleted': {
          applyDeletedLocal(event.messageId, event.channelId, event.parentId)
          bumpForumIfActive(event.channelId)
          break
        }
        case 'message.reactions': {
          applyReactionsLocal(event.messageId, event.channelId, event.parentId, event.reactions)
          bumpForumIfActive(event.channelId)
          break
        }
        case 'message.pinned': {
          applyPinnedLocal(event.messageId, event.channelId, event.pinned, event.pinnedCount)
          break
        }
        case 'message.saved': {
          applySavedLocal(event.messageId, event.saved, event.tag, event.note)
          break
        }
        case 'reminder.due': {
          const reminder = event.reminder
          const channelLabel =
            reminder.channel.kind === 'dm' ? reminder.channel.name : `#${reminder.channel.name}`
          const body = reminder.message
            ? `${reminder.message.authorName}: ${reminder.message.content.replace(/\s+/g, ' ').slice(0, 120)}`
            : 'Mensaje eliminado'
          toast(`Recordatorio en ${channelLabel} · ${body}`, 'info')
          break
        }
        case 'call.state': {
          setCallsByChannel((previous) => {
            if (event.call) {
              if (previous[event.channelId] === event.call) return previous
              return { ...previous, [event.channelId]: event.call }
            }
            if (!(event.channelId in previous)) return previous
            const next = { ...previous }
            delete next[event.channelId]
            return next
          })
          break
        }
        case 'call.error': {
          if (callSessionRef.current?.channelId !== event.channelId) {
            toast(event.message, 'error')
          }
          break
        }
        case 'call.joined':
        case 'call.signal':
        case 'scheduled.refresh':
        case 'lists.refresh':
        case 'note.sync':
        case 'note.op':
        case 'note.replaced':
        case 'note.presence':
        case 'note.version': {
          break
        }
        case 'message.created': {
          const viewerId = meRef.current?.id ?? ''
          const message = normalizeIncomingMessage(event.message, viewerId)
          bumpForumIfActive(message.channelId)
          const currentBoot = bootRef.current
          if (!currentBoot || message.workspaceId !== currentBoot.workspace.id) break
          const isReply = Boolean(message.parentId)
          const openThread = threadRef.current
          const threadMatchesParent = Boolean(
            isReply && openThread && openThread.parent.id === message.parentId,
          )
          const knownInThread =
            threadMatchesParent && openThread
              ? openThread.replies.some((reply) =>
                  matchesMessage(reply, message.id, message.clientMsgId),
                )
              : false
          const cacheEntry = channelCacheRef.current[message.channelId]
          const knownInChannel = !isReply
            ? Boolean(
                cacheEntry?.messages.some((existing) =>
                  matchesMessage(existing, message.id, message.clientMsgId),
                ),
              )
            : false
          const isNew = isReply ? (threadMatchesParent ? !knownInThread : true) : !knownInChannel

          let threadParentCount: number | null = null
          if (threadMatchesParent && openThread) {
            const replies = upsertMessage(openThread.replies, message)
            const updatedParent = {
              ...openThread.parent,
              replyCount: replies.length,
              lastReplyAt: replies[replies.length - 1]?.createdAt ?? openThread.parent.lastReplyAt,
            }
            commitThread({ ...openThread, parent: updatedParent, replies, loading: false })
            threadParentCount = replies.length
          }

          setChannelCache((previous) => {
            const current = previous[message.channelId]
            if (!current) return previous
            let messages: Message[]
            if (isReply) {
              messages = current.messages.map((existing) => {
                if (existing.id !== message.parentId) return existing
                if (threadParentCount !== null) {
                  return {
                    ...existing,
                    replyCount: threadParentCount,
                    lastReplyAt: threadRef.current?.parent.lastReplyAt ?? existing.lastReplyAt,
                  }
                }
                if (!isNew) return existing
                return {
                  ...existing,
                  replyCount: existing.replyCount + 1,
                  lastReplyAt:
                    !existing.lastReplyAt || message.createdAt > existing.lastReplyAt
                      ? message.createdAt
                      : existing.lastReplyAt,
                }
              })
            } else {
              messages = upsertMessage(current.messages, message)
            }
            return { ...previous, [message.channelId]: { ...current, messages } }
          })

          const self = message.author.id === viewerId
          const activeVisible =
            activeChannelRef.current === message.channelId && document.visibilityState === 'visible'
          const authorMuted = Boolean(
            notificationPrefsRef.current?.mutedAgentIds.includes(message.author.id),
          )
          const shouldAddUnread = isNew && !self && !authorMuted && !activeVisible
          const currentMode = effectiveNotificationMode(
            notificationPrefsRef.current?.mode ?? 'mentions',
            notificationOverridesRef.current,
            message.channelId,
          )
          const viewer = meRef.current
          const saysMention = Boolean(
            viewer &&
              currentMode !== 'none' &&
              messageMentionSignals(message.content, viewer.name).mention,
          )
          const preview =
            message.content.replace(/\s+/g, ' ').trim().slice(0, 120) || 'Archivo adjunto'
          setBoot((previous) => {
            if (!previous) return previous
            const patch = (channel: ChannelSummary): ChannelSummary => {
              if (channel.id !== message.channelId) return channel
              const newer = !channel.lastMessageAt || message.createdAt >= channel.lastMessageAt
              const counters = applyIncomingUnread(
                { unreadCount: channel.unreadCount, hasUnreadMentions: channel.hasUnreadMentions },
                {
                  isNew,
                  self,
                  mutedAgent: authorMuted,
                  activeVisible,
                  mention: saysMention,
                  mode: currentMode,
                },
              )
              return {
                ...channel,
                lastSeq: Math.max(channel.lastSeq, message.seq),
                lastMessagePreview: newer ? preview : channel.lastMessagePreview,
                lastMessageAt: newer ? message.createdAt : channel.lastMessageAt,
                lastMessageAuthorId: newer ? message.author.id : channel.lastMessageAuthorId,
                unreadCount: counters.unreadCount,
                hasUnreadMentions: counters.hasUnreadMentions,
                firstUnreadSeq: activeVisible
                  ? null
                  : shouldAddUnread && !message.parentId
                    ? (channel.firstUnreadSeq ?? message.seq)
                    : channel.firstUnreadSeq,
                lastReadSeq: activeVisible
                  ? Math.max(channel.lastReadSeq, message.seq)
                  : channel.lastReadSeq,
              }
            }
            return {
              ...previous,
              channels: previous.channels.map(patch),
              dms: previous.dms.map(patch),
            }
          })
          if (activeVisible && (isNew || self)) {
            void api.markRead(message.channelId, message.seq).catch(() => undefined)
          }
          if (!self) {
            setTypingMap((previous) => {
              const current = previous[message.channelId]
              if (!current || !(message.author.id in current)) return previous
              const nextChannel = { ...current }
              delete nextChannel[message.author.id]
              return { ...previous, [message.channelId]: nextChannel }
            })
          }
          markNotificationSeen(activeWorkspaceRef.current, meRef.current?.id ?? null)
          scheduleActivityRefresh()
          break
        }
      }
    },
    [
      activateChannel,
      applyDeletedLocal,
      applyPinnedLocal,
      applyReactionsLocal,
      applySavedLocal,
      applyUpdatedMessage,
      checkMissedSummary,
      commitThread,
      handleAccessRevoked,
      markNotificationSeen,
      refreshNotificationState,
      scheduleActivityRefresh,
      scheduleRefresh,
      toast,
    ],
  )

  const { status: connection, send: sendRealtime } = useRealtime({
    enabled: Boolean(me),
    onEvent: handleRealtimeEvent,
  })

  const refreshMe = useCallback(async (): Promise<MeResponse | null> => {
    try {
      const data = await api.me()
      setMe(data.user)
      setMyWorkspaces(data.workspaces)
      return data
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setMe(null)
        setMyWorkspaces([])
      }
      return null
    }
  }, [])

  const refreshWorkspace = useCallback(
    async (workspaceId?: string) => {
      const wsId = workspaceId ?? activeWorkspaceRef.current
      if (!wsId) return
      try {
        const data = await api.bootstrap(wsId)
        if (activeWorkspaceRef.current && activeWorkspaceRef.current !== wsId) return
        const sameWorkspace = bootRef.current?.workspace.id === wsId
        activeWorkspaceRef.current = wsId
        bootRef.current = data
        favoritesRef.current = data.favorites
        setFavorites(data.favorites)
        setBoot(data)
        setActiveWorkspaceId(wsId)
        setForumOpenTopic(null)
        void refreshActivity()
        void refreshNotificationState()
        try {
          localStorage.setItem('nexo.workspace', wsId)
        } catch {
          // Sin acceso al almacenamiento local.
        }
        const candidates = [...data.channels, ...data.dms]
        const current = sameWorkspace ? activeChannelRef.current : null
        if (!current || !candidates.some((channel) => channel.id === current)) {
          const urlChannel = new URLSearchParams(window.location.search).get('c')
          const stored = localStorage.getItem(`nexo.channel.${wsId}`)
          const wanted = [urlChannel, stored].find(
            (id): id is string => Boolean(id) && candidates.some((channel) => channel.id === id),
          )
          const fallback =
            data.channels.find((channel) => channel.name === 'general')?.id ??
            candidates[0]?.id ??
            null
          const next = wanted ?? fallback
          if (next) {
            await activateChannel(next, data)
          } else {
            activeChannelRef.current = null
            setActiveChannelId(null)
          }
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          setMe(null)
          setMyWorkspaces([])
          return
        }
        if (error instanceof ApiError && error.status === 404) {
          toast('Ya no tienes acceso a este espacio.', 'error')
          bootRef.current = null
          activeWorkspaceRef.current = null
          activeChannelRef.current = null
          setBoot(null)
          setActiveWorkspaceId(null)
          setActiveChannelId(null)
          await refreshMe()
          return
        }
        toast(
          error instanceof ApiError ? error.message : 'No se pudo actualizar el espacio.',
          'error',
        )
      }
    },
    [activateChannel, refreshActivity, refreshMe, refreshNotificationState, toast],
  )

  const openWorkspace = useCallback(
    async (workspaceId: string) => {
      setBootLoading(true)
      const switching = activeWorkspaceRef.current !== workspaceId
      if (switching) {
        notificationBatcherRef.current?.flushAll()
        threadRequestRef.current += 1
        commitThread(null)
        setPanel(null)
        panelRef.current = null
        favoritesRef.current = []
        setFavorites([])
        setHighlightMessageId(null)
        setUnreadMarker(null)
        setSearchSeed(null)
        setForumOpenTopic(null)
        setAgentTurns({})
        setApprovals({})
        setCallSession(null)
        setCallMinimized(false)
      }
      activeChannelRef.current = null
      try {
        const data = await api.bootstrap(workspaceId)
        activeWorkspaceRef.current = workspaceId
        bootRef.current = data
        favoritesRef.current = data.favorites
        setFavorites(data.favorites)
        setActiveWorkspaceId(workspaceId)
        setBoot(data)
        void refreshActivity()
        void refreshNotificationState()
        void checkMissedSummary(workspaceId, false)
        try {
          localStorage.setItem('nexo.workspace', workspaceId)
        } catch {
          // Sin acceso al almacenamiento local.
        }
        const candidates = [...data.channels, ...data.dms]
        const urlChannel = new URLSearchParams(window.location.search).get('c')
        const stored = localStorage.getItem(`nexo.channel.${workspaceId}`)
        const wanted = [urlChannel, stored].find(
          (id): id is string => Boolean(id) && candidates.some((channel) => channel.id === id),
        )
        const fallback =
          data.channels.find((channel) => channel.name === 'general')?.id ??
          candidates[0]?.id ??
          null
        const next = wanted ?? fallback
        if (next) {
          await activateChannel(next, data)
        } else {
          setActiveChannelId(null)
        }
        const target = initialTargetRef.current
        if (target) {
          initialTargetRef.current = null
          await openAppLink(target.type, target.id)
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          setMe(null)
          setMyWorkspaces([])
        } else if (error instanceof ApiError) {
          toast(error.message, 'error')
        }
      } finally {
        setBootLoading(false)
      }
    },
    [
      activateChannel,
      checkMissedSummary,
      commitThread,
      openAppLink,
      refreshActivity,
      refreshNotificationState,
      toast,
    ],
  )

  openWorkspaceRef.current = openWorkspace

  const refreshAll = useCallback(async () => {
    const wsId = activeWorkspaceRef.current
    if (!wsId) return
    await refreshWorkspace(wsId)
    await refreshMe()
    await refreshCalls()
  }, [refreshCalls, refreshMe, refreshWorkspace])

  refreshAllRef.current = refreshAll
  refreshWorkspaceRef.current = async () => {
    await refreshAllRef.current()
  }

  const meId = me?.id ?? null
  useEffect(() => {
    if (!meId) return
    return () => {
      notificationBatcherRef.current?.clear()
      notificationBatcherRef.current = null
    }
  }, [meId])
  // biome-ignore lint/correctness/useExhaustiveDependencies: al cambiar de espacio se recargan las llamadas activas.
  useEffect(() => {
    if (!meId) {
      setCallsByChannel({})
      return
    }
    void refreshCalls()
  }, [meId, activeWorkspaceId, refreshCalls])

  // Abrir el primer espacio cuando hay sesión y todavía no hay ninguno cargado.
  useEffect(() => {
    if (!sessionChecked || !me) return
    if (bootRef.current && activeWorkspaceRef.current) return
    if (myWorkspaces.length === 0) return
    let stored: string | null = null
    try {
      stored = localStorage.getItem('nexo.workspace')
    } catch {
      stored = null
    }
    const target =
      myWorkspaces.find((workspace) => workspace.id === stored)?.id ?? myWorkspaces[0]?.id
    if (target) void openWorkspace(target)
  }, [sessionChecked, me, myWorkspaces, openWorkspace])

  // Marcar como leído al volver a la pestaña.
  useEffect(() => {
    const markIfVisible = () => {
      if (document.visibilityState !== 'visible') return
      const channelId = activeChannelRef.current
      const currentBoot = bootRef.current
      if (!channelId || !currentBoot) return
      const channel = [...currentBoot.channels, ...currentBoot.dms].find(
        (item) => item.id === channelId,
      )
      if (!channel || channel.unreadCount === 0) return
      const seq = channel.lastSeq
      const patch = (item: ChannelSummary): ChannelSummary =>
        item.id === channelId
          ? {
              ...item,
              unreadCount: 0,
              hasUnreadMentions: false,
              lastReadSeq: Math.max(item.lastReadSeq, seq),
            }
          : item
      setBoot((previous) =>
        previous
          ? {
              ...previous,
              channels: previous.channels.map(patch),
              dms: previous.dms.map(patch),
            }
          : previous,
      )
      if (seq > 0) void api.markRead(channelId, seq).catch(() => undefined)
    }
    document.addEventListener('visibilitychange', markIfVisible)
    window.addEventListener('focus', markIfVisible)
    return () => {
      document.removeEventListener('visibilitychange', markIfVisible)
      window.removeEventListener('focus', markIfVisible)
    }
  }, [])

  // Aplicar invitación inválida a una sesión ya abierta.
  useEffect(() => {
    if (me && inviteCode && inviteError && !inviteInfo) {
      toast(inviteError, 'error')
      clearInviteState()
    }
  }, [me, inviteCode, inviteError, inviteInfo, toast, clearInviteState])

  const handleAuthed = useCallback((session: MeResponse) => {
    if (!window.location.pathname.startsWith('/invite/')) {
      setInviteCode(null)
      setInviteInfo(null)
      setInviteError(null)
    }
    bootRef.current = null
    activeWorkspaceRef.current = null
    activeChannelRef.current = null
    threadRef.current = null
    panelRef.current = null
    channelCacheRef.current = {}
    setBoot(null)
    setActiveWorkspaceId(null)
    setActiveChannelId(null)
    setChannelCache({})
    setThread(null)
    setPanel(null)
    setTypingMap({})
    setHighlightMessageId(null)
    setUnreadMarker(null)
    setActivityCounts({ mentions: 0, threads: 0, unread: 0 })
    setNotificationUnread(0)
    setNotificationPrefs(null)
    notificationPrefsRef.current = null
    setNotificationsVersion(0)
    hadHelloRef.current = false
    summaryBusyRef.current = false
    setForumOpenTopic(null)
    favoritesRef.current = []
    setFavorites([])
    setAgentTurns({})
    setApprovals({})
    setAgentsVersion(0)
    setRemindMessage(null)
    setCallsByChannel({})
    setCallSession(null)
    setCallMinimized(false)
    const serverAppearance = normalizeAppearance(session.user.appearance, readCachedAppearance())
    appearanceRef.current = serverAppearance
    appearanceVersionRef.current += 1
    setAppearance(serverAppearance)
    writeCachedAppearance(serverAppearance)
    applyAppearance(document.documentElement, serverAppearance, systemDarkRef.current, document)
    setAppearanceSaving(false)
    setAppearanceError(null)
    setMe(session.user)
    setMyWorkspaces(session.workspaces)
    setSessionChecked(true)
  }, [])

  const logout = useCallback(async () => {
    try {
      await api.logout()
    } catch {
      // Cerramos la sesión local igualmente.
    }
    try {
      localStorage.removeItem('nexo.workspace')
    } catch {
      // Sin acceso al almacenamiento local.
    }
    setMe(null)
    setMyWorkspaces([])
    setBoot(null)
    setActiveWorkspaceId(null)
    setActiveChannelId(null)
    setChannelCache({})
    setThread(null)
    setPanel(null)
    setModal(null)
    setConfirm(null)
    setPaletteOpen(false)
    setSidebarOpen(false)
    favoritesRef.current = []
    setFavorites([])
    setOnlineIds(new Set())
    setTypingMap({})
    setHighlightMessageId(null)
    setUnreadMarker(null)
    setSearchSeed(null)
    setActivityCounts({ mentions: 0, threads: 0, unread: 0 })
    setNotificationUnread(0)
    setNotificationPrefs(null)
    notificationPrefsRef.current = null
    hadHelloRef.current = false
    summaryBusyRef.current = false
    setForumOpenTopic(null)
    setAgentTurns({})
    setApprovals({})
    setAgentsVersion(0)
    setRemindMessage(null)
    setCallsByChannel({})
    setCallSession(null)
    setCallMinimized(false)
    initialTargetRef.current = null
    bootRef.current = null
    activeWorkspaceRef.current = null
    activeChannelRef.current = null
    threadRef.current = null
    panelRef.current = null
    clearInviteState()
    window.history.replaceState(null, '', '/')
    toast('Sesión cerrada. Hasta pronto.', 'info')
  }, [clearInviteState, toast])

  const sendTyping = useCallback(() => {
    const channelId = activeChannelRef.current
    if (channelId) sendRealtime({ type: 'typing', channelId })
  }, [sendRealtime])

  const stopTyping = useCallback(() => {
    const channelId = activeChannelRef.current
    if (channelId) sendRealtime({ type: 'typing.stop', channelId })
  }, [sendRealtime])

  const closePanel = useCallback(() => {
    threadRequestRef.current += 1
    panelRef.current = null
    setPanel(null)
    commitThread(null)
    setHighlightMessageId(null)
    setSearchSeed(null)
    if (
      window.location.pathname.startsWith('/notes/') ||
      window.location.pathname.startsWith('/lists/') ||
      window.location.pathname.startsWith('/forum/topics/') ||
      window.location.pathname.startsWith('/m/')
    ) {
      const channelId = activeChannelRef.current
      window.history.replaceState(
        null,
        '',
        channelId ? `/?c=${encodeURIComponent(channelId)}` : '/',
      )
    }
  }, [commitThread])

  const openMembers = useCallback(() => {
    const channelId = activeChannelRef.current
    if (!channelId) return
    threadRequestRef.current += 1
    commitThread(null)
    const current = bootRef.current
    const channel = current
      ? [...current.channels, ...current.dms].find((item) => item.id === channelId)
      : undefined
    const next: PanelState =
      channel?.kind === 'dm' && channel.dmGroup ? { type: 'group' } : { type: 'members' }
    panelRef.current = next
    setPanel(next)
  }, [commitThread])

  const openSearchPanel = useCallback(
    (options: { query?: string; channelId?: string | null } = {}) => {
      threadRequestRef.current += 1
      commitThread(null)
      searchNonceRef.current += 1
      setSearchSeed({
        query: options.query ?? '',
        channelId: options.channelId ?? null,
        nonce: searchNonceRef.current,
      })
      const next: PanelState = { type: 'search' }
      panelRef.current = next
      setPanel(next)
    },
    [commitThread],
  )

  const openThread = useCallback(
    async (messageId: string, options: { preserveHighlight?: boolean } = {}) => {
      const channelId = activeChannelRef.current
      if (!channelId) return
      threadRequestRef.current += 1
      const requestId = threadRequestRef.current
      if (!options.preserveHighlight) setHighlightMessageId(null)
      const nextPanel: PanelState = { type: 'thread', messageId }
      panelRef.current = nextPanel
      setPanel(nextPanel)
      const cachedParent =
        channelCacheRef.current[channelId]?.messages.find((message) => message.id === messageId) ??
        (threadRef.current?.parent.id === messageId ? threadRef.current.parent : null)
      commitThread(cachedParent ? { parent: cachedParent, replies: [], loading: true } : null)
      try {
        const data = await api.thread(messageId)
        if (
          requestId !== threadRequestRef.current ||
          panelRef.current?.type !== 'thread' ||
          activeChannelRef.current !== channelId
        ) {
          return
        }
        commitThread({ parent: data.parent, replies: data.replies, loading: false })
        setChannelCache((previous) => {
          const entry = previous[data.parent.channelId]
          if (!entry) return previous
          return {
            ...previous,
            [data.parent.channelId]: {
              ...entry,
              messages: entry.messages.map((message) =>
                message.id === data.parent.id
                  ? {
                      ...message,
                      replyCount: data.parent.replyCount,
                      lastReplyAt: data.parent.lastReplyAt,
                    }
                  : message,
              ),
            },
          }
        })
      } catch (error) {
        if (requestId !== threadRequestRef.current) return
        toast(error instanceof ApiError ? error.message : 'No se pudo abrir el hilo.', 'error')
        panelRef.current = null
        setPanel(null)
        commitThread(null)
      }
    },
    [commitThread, toast],
  )

  const openActivity = useCallback(() => {
    threadRequestRef.current += 1
    commitThread(null)
    const next: PanelState = { type: 'activity' }
    panelRef.current = next
    setPanel(next)
    setSidebarOpen(false)
    void refreshActivity()
  }, [commitThread, refreshActivity])

  const openSaved = useCallback(() => {
    threadRequestRef.current += 1
    commitThread(null)
    const next: PanelState = { type: 'saved' }
    panelRef.current = next
    setPanel(next)
    setSidebarOpen(false)
  }, [commitThread])

  const openPinned = useCallback(() => {
    if (!activeChannelRef.current) return
    threadRequestRef.current += 1
    commitThread(null)
    const next: PanelState = { type: 'pinned' }
    panelRef.current = next
    setPanel(next)
  }, [commitThread])

  const openAgents = useCallback(() => {
    threadRequestRef.current += 1
    commitThread(null)
    const next: PanelState = { type: 'agents' }
    panelRef.current = next
    setPanel(next)
    setSidebarOpen(false)
    setAgentsVersion((version) => version + 1)
  }, [commitThread])

  const openAutomations = useCallback(() => {
    threadRequestRef.current += 1
    commitThread(null)
    const next: PanelState = { type: 'automations' }
    panelRef.current = next
    setPanel(next)
    setSidebarOpen(false)
    setAutomationsVersion((version) => version + 1)
  }, [commitThread])

  const openInbox = useCallback(() => {
    threadRequestRef.current += 1
    commitThread(null)
    const next: PanelState = { type: 'inbox' }
    panelRef.current = next
    setPanel(next)
    setSidebarOpen(false)
    setNotificationsVersion((version) => version + 1)
    void refreshNotificationState()
  }, [commitThread, refreshNotificationState])
  openInboxRef.current = openInbox

  const openNotificationSettings = useCallback(() => {
    threadRequestRef.current += 1
    commitThread(null)
    const next: PanelState = { type: 'notification-settings' }
    panelRef.current = next
    setPanel(next)
    setSidebarOpen(false)
    setNotificationsVersion((version) => version + 1)
    void refreshNotificationState()
  }, [commitThread, refreshNotificationState])

  const changeWorkspaceNotificationMode = useCallback(
    async (mode: NotificationMode) => {
      const workspaceId = activeWorkspaceRef.current
      if (!workspaceId) return
      try {
        const overview = await api.updateNotificationPreferences(workspaceId, { mode })
        handleNotificationOverview(overview)
        setNotificationsVersion((version) => version + 1)
        toast(`Avisos del espacio: ${NOTIFICATION_LEVEL_LABEL[mode]}.`, 'success')
      } catch (error) {
        toast(
          error instanceof ApiError ? error.message : 'No se pudo guardar el nivel de avisos.',
          'error',
        )
      }
    },
    [handleNotificationOverview, toast],
  )

  const changeChannelNotificationMode = useCallback(
    async (channel: ChannelSummary, mode: NotificationMode) => {
      const workspaceMode = notificationPrefsRef.current?.mode ?? 'mentions'
      const override = mode === workspaceMode ? null : overrideModeForLevel(mode)
      try {
        const overview = await api.setNotificationOverride(channel.workspaceId, {
          scopeType: 'channel',
          scopeId: channel.id,
          mode: override,
        })
        handleNotificationOverview(overview)
        setNotificationsVersion((version) => version + 1)
        const label = channel.kind === 'dm' ? channel.name : `#${channel.name}`
        toast(`${label}: ${NOTIFICATION_LEVEL_LABEL[mode]}.`, 'success')
      } catch (error) {
        toast(
          error instanceof ApiError ? error.message : 'No se pudo guardar el nivel del canal.',
          'error',
        )
      }
    },
    [handleNotificationOverview, toast],
  )

  const openNote = useCallback(
    (options: {
      noteId?: string
      scopeType?: 'channel' | 'topic'
      scopeId?: string
      topicId?: string | null
    }) => {
      threadRequestRef.current += 1
      commitThread(null)
      const next: PanelState = { type: 'note', ...options }
      panelRef.current = next
      setPanel(next)
      setSidebarOpen(false)
    },
    [commitThread],
  )

  const openLists = useCallback(
    (listId?: string | null) => {
      if (!listId && !activeChannelRef.current) return
      threadRequestRef.current += 1
      commitThread(null)
      const next: PanelState = { type: 'lists', listId: listId ?? null }
      panelRef.current = next
      setPanel(next)
      setSidebarOpen(false)
    },
    [commitThread],
  )

  const openScheduled = useCallback(() => {
    threadRequestRef.current += 1
    commitThread(null)
    const next: PanelState = { type: 'scheduled' }
    panelRef.current = next
    setPanel(next)
    setSidebarOpen(false)
  }, [commitThread])

  const navigateChannel = useCallback(
    (direction: 1 | -1) => {
      const current = bootRef.current
      if (!current) return
      const list = [...current.channels, ...current.dms]
      if (list.length === 0) return
      const index = list.findIndex((channel) => channel.id === activeChannelRef.current)
      const next = list[(index + direction + list.length) % list.length]
      if (next) void activateChannel(next.id, current)
    },
    [activateChannel],
  )

  // Atajos de teclado globales.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!meRef.current) return
      const target = event.target as HTMLElement | null
      const typing =
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      const mod = event.metaKey || event.ctrlKey

      if (mod && event.shiftKey && event.key.toLowerCase() === 'f') {
        if (modal || confirm) return
        event.preventDefault()
        openSearchPanel({ query: '', channelId: null })
        return
      }
      if (mod && event.shiftKey && event.key.toLowerCase() === 'l') {
        event.preventDefault()
        toggleTheme()
        return
      }
      if (mod && event.shiftKey && event.key.toLowerCase() === 'd') {
        event.preventDefault()
        toggleDensity()
        return
      }
      if (event.altKey && event.shiftKey && event.key.toLowerCase() === 'a') {
        event.preventDefault()
        openActivity()
        return
      }
      if (event.altKey && event.shiftKey && event.key.toLowerCase() === 's') {
        event.preventDefault()
        openSaved()
        return
      }
      if (event.altKey && !mod && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault()
        navigateChannel(event.key === 'ArrowDown' ? 1 : -1)
        return
      }
      if (event.key === '?' && !typing && !mod) {
        event.preventDefault()
        setModal({ type: 'shortcuts' })
        return
      }
      if (event.key === 'Escape') {
        if (modal || confirm) return
        if (paletteOpen) {
          setPaletteOpen(false)
          return
        }
        if (panelRef.current) {
          closePanel()
          return
        }
        if (sidebarOpen) setSidebarOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    closePanel,
    confirm,
    modal,
    navigateChannel,
    openActivity,
    openSaved,
    openSearchPanel,
    paletteOpen,
    sidebarOpen,
    toggleDensity,
    toggleTheme,
  ])

  const sendMessage = useCallback(
    async (
      content: string,
      files: File[],
      parentId?: string,
      embed?: { type: 'note' | 'list'; id: string } | null,
    ): Promise<boolean> => {
      const currentBoot = bootRef.current
      const currentMe = meRef.current
      const channelId = activeChannelRef.current
      if (!currentBoot || !currentMe || !channelId) return false
      const channel = [...currentBoot.channels, ...currentBoot.dms].find(
        (item) => item.id === channelId,
      )
      if (!channel) return false

      const uploaded: Attachment[] = []
      try {
        for (const file of files) {
          uploaded.push(await api.uploadFile(currentBoot.workspace.id, file))
        }
      } catch (error) {
        toast(error instanceof ApiError ? error.message : 'No se pudo subir el archivo.', 'error')
        return false
      }

      const clientMsgId = makeClientId()
      const optimistic: Message = {
        id: `temp-${clientMsgId}`,
        channelId,
        workspaceId: currentBoot.workspace.id,
        author: summaryOf(currentMe),
        content,
        createdAt: new Date().toISOString(),
        editedAt: null,
        deletedAt: null,
        parentId: parentId ?? null,
        clientMsgId,
        seq: Number.MAX_SAFE_INTEGER - 1,
        attachments: uploaded,
        reactions: [],
        replyCount: 0,
        lastReplyAt: null,
        pinned: false,
        saved: false,
        linkPreviews: [],
        embed: null,
        status: 'sending',
      }

      const openThread = threadRef.current
      if (parentId && openThread && openThread.parent.id === parentId) {
        const replies = upsertMessage(openThread.replies, optimistic)
        commitThread({
          ...openThread,
          replies,
          parent: {
            ...openThread.parent,
            replyCount: replies.length,
            lastReplyAt: optimistic.createdAt,
          },
        })
      } else if (!parentId) {
        setChannelCache((previous) => {
          const entry = previous[channelId] ?? { ...EMPTY_CACHE_ENTRY, loaded: true }
          return {
            ...previous,
            [channelId]: { ...entry, messages: upsertMessage(entry.messages, optimistic) },
          }
        })
      }

      try {
        const echoStartedAt = performance.now()
        const saved = await api.sendMessage(channelId, {
          content: content || undefined,
          clientMsgId,
          parentId,
          fileIds: uploaded.map((file) => file.id),
          embed: embed ?? null,
        })
        recordPerf('send-ack', performance.now() - echoStartedAt)
        const normalized = normalizeIncomingMessage(saved, currentMe.id)

        if (parentId) {
          const latestThread = threadRef.current
          if (latestThread && latestThread.parent.id === parentId) {
            const replies = upsertMessage(latestThread.replies, normalized)
            const updatedParent = {
              ...latestThread.parent,
              replyCount: replies.length,
              lastReplyAt:
                replies[replies.length - 1]?.createdAt ?? latestThread.parent.lastReplyAt,
            }
            commitThread({ ...latestThread, parent: updatedParent, replies, loading: false })
            setChannelCache((previous) => {
              const entry = previous[channelId]
              if (!entry) return previous
              return {
                ...previous,
                [channelId]: {
                  ...entry,
                  messages: entry.messages.map((message) =>
                    message.id === updatedParent.id
                      ? {
                          ...message,
                          replyCount: updatedParent.replyCount,
                          lastReplyAt: updatedParent.lastReplyAt,
                        }
                      : message,
                  ),
                },
              }
            })
          }
        } else {
          setChannelCache((previous) => {
            const entry = previous[channelId]
            if (!entry) return previous
            return {
              ...previous,
              [channelId]: { ...entry, messages: upsertMessage(entry.messages, normalized) },
            }
          })
        }

        const preview =
          normalized.content.replace(/\s+/g, ' ').trim().slice(0, 120) || 'Archivo adjunto'
        const patch = (item: ChannelSummary): ChannelSummary =>
          item.id === channelId
            ? {
                ...item,
                lastSeq: Math.max(item.lastSeq, normalized.seq),
                lastReadSeq: Math.max(item.lastReadSeq, normalized.seq),
                unreadCount: 0,
                hasUnreadMentions: false,
                lastMessagePreview: preview,
                lastMessageAt: normalized.createdAt,
                lastMessageAuthorId: normalized.author.id,
              }
            : item
        setBoot((previous) =>
          previous
            ? {
                ...previous,
                channels: previous.channels.map(patch),
                dms: previous.dms.map(patch),
              }
            : previous,
        )
        return true
      } catch (error) {
        if (parentId) {
          const latestThread = threadRef.current
          if (latestThread) {
            const replies = latestThread.replies.filter(
              (reply) => !matchesMessage(reply, optimistic.id, clientMsgId),
            )
            commitThread({
              ...latestThread,
              replies,
              parent: {
                ...latestThread.parent,
                replyCount: replies.length,
                lastReplyAt: replies[replies.length - 1]?.createdAt ?? null,
              },
            })
          }
        } else {
          setChannelCache((previous) => {
            const entry = previous[channelId]
            if (!entry) return previous
            return {
              ...previous,
              [channelId]: {
                ...entry,
                messages: entry.messages.filter(
                  (message) => !matchesMessage(message, optimistic.id, clientMsgId),
                ),
              },
            }
          })
        }
        toast(error instanceof ApiError ? error.message : 'No se pudo enviar el mensaje.', 'error')
        return false
      }
    },
    [commitThread, toast],
  )

  const scheduleMessage = useCallback(
    async (
      content: string,
      scheduledFor: string,
      embed?: { type: 'note' | 'list'; id: string } | null,
      parentId?: string | null,
    ): Promise<boolean> => {
      const channelId = activeChannelRef.current
      if (!channelId) return false
      try {
        await api.createScheduledMessage({
          channelId,
          content: content || undefined,
          parentId: parentId ?? null,
          scheduledFor,
          embed: embed ?? null,
        })
        toast(`Mensaje programado para ${formatScheduleDate(scheduledFor)}.`, 'success')
        return true
      } catch (error) {
        toast(
          error instanceof ApiError ? error.message : 'No se pudo programar el mensaje.',
          'error',
        )
        return false
      }
    },
    [toast],
  )

  const loadOlder = useCallback(async () => {
    const channelId = activeChannelRef.current
    if (!channelId) return
    const entry = channelCacheRef.current[channelId]
    if (!entry || entry.loadingOlder || !entry.hasMore) return
    const oldestSeq = entry.messages[0]?.seq
    if (!oldestSeq) return
    setChannelCache((previous) => ({
      ...previous,
      [channelId]: { ...(previous[channelId] ?? EMPTY_CACHE_ENTRY), loadingOlder: true },
    }))
    try {
      const result = await api.messages(channelId, { beforeSeq: oldestSeq })
      setChannelCache((previous) => {
        const current = previous[channelId]
        if (!current) return previous
        const existingIds = new Set(current.messages.map((message) => message.id))
        const merged = [
          ...result.messages.filter((message) => !existingIds.has(message.id)),
          ...current.messages,
        ]
        return {
          ...previous,
          [channelId]: {
            ...current,
            messages: merged,
            hasMore: result.hasMore,
            loadingOlder: false,
            loaded: true,
          },
        }
      })
    } catch (error) {
      setChannelCache((previous) => {
        const current = previous[channelId]
        if (!current) return previous
        return { ...previous, [channelId]: { ...current, loadingOlder: false } }
      })
      toast(
        error instanceof ApiError
          ? error.message
          : 'No se pudieron cargar los mensajes anteriores.',
        'error',
      )
    }
  }, [toast])

  const loadUnreadAround = useCallback(
    async (seq: number) => {
      const channelId = activeChannelRef.current
      if (!channelId) return
      try {
        const result = await api.messages(channelId, { limit: 60, aroundSeq: seq })
        if (activeChannelRef.current !== channelId) return
        setChannelCache((previous) => ({
          ...previous,
          [channelId]: {
            messages: result.messages,
            hasMore: result.hasMore,
            loaded: true,
            loading: false,
            loadingOlder: false,
          },
        }))
      } catch (error) {
        toast(
          error instanceof ApiError ? error.message : 'No se pudieron cargar los mensajes nuevos.',
          'error',
        )
      }
    },
    [toast],
  )

  const editMessage = useCallback(
    async (messageId: string, content: string): Promise<boolean> => {
      try {
        const saved = await api.editMessage(messageId, content)
        applyUpdatedMessage(saved)
        return true
      } catch (error) {
        toast(error instanceof ApiError ? error.message : 'No se pudo editar el mensaje.', 'error')
        return false
      }
    },
    [applyUpdatedMessage, toast],
  )

  const toggleReaction = useCallback(
    async (messageId: string, emoji: string) => {
      const channelId = activeChannelRef.current
      if (!channelId) return
      try {
        const result = await api.toggleReaction(messageId, emoji)
        // El hilo se actualiza por id; el canal solo cambia si es un mensaje raíz.
        applyReactionsLocal(messageId, channelId, null, result.reactions)
      } catch (error) {
        toast(
          error instanceof ApiError ? error.message : 'No se pudo guardar la reacción.',
          'error',
        )
      }
    },
    [applyReactionsLocal, toast],
  )

  const togglePin = useCallback(
    async (message: Message) => {
      try {
        const result = await api.pinMessage(message.id, !message.pinned)
        applyPinnedLocal(message.id, message.channelId, result.pinned, result.pinnedCount)
        toast(
          result.pinned ? 'Mensaje fijado en el canal.' : 'Mensaje quitado de fijados.',
          'success',
        )
      } catch (error) {
        toast(error instanceof ApiError ? error.message : 'No se pudo cambiar el fijado.', 'error')
      }
    },
    [applyPinnedLocal, toast],
  )

  const openBookmark = useCallback((message: Message) => {
    setBookmarkMessage(message)
  }, [])

  const requestDelete = useCallback(
    (message: Message) => {
      setConfirm({
        title: 'Eliminar mensaje',
        body:
          message.replyCount > 0
            ? 'Las respuestas del hilo se conservarán, pero el mensaje original dejará de verse.'
            : 'Esta acción no se puede deshacer. El mensaje desaparecerá para todo el mundo.',
        confirmLabel: 'Eliminar',
        danger: true,
        onConfirm: async () => {
          try {
            await api.deleteMessage(message.id)
            applyDeletedLocal(message.id, message.channelId, message.parentId)
            toast('Mensaje eliminado.', 'info')
          } catch (error) {
            toast(
              error instanceof ApiError ? error.message : 'No se pudo eliminar el mensaje.',
              'error',
            )
            throw error
          }
        },
      })
    },
    [applyDeletedLocal, toast],
  )

  const decideApproval = useCallback(
    async (approvalId: string, optionId: string) => {
      try {
        const result = await api.decideApproval(approvalId, optionId)
        setApprovals((previous) => ({ ...previous, [result.approval.id]: result.approval }))
        setAgentsVersion((version) => version + 1)
      } catch (error) {
        toast(
          error instanceof ApiError ? error.message : 'No se pudo registrar la aprobación.',
          'error',
        )
      }
    },
    [toast],
  )

  const cancelAgentTurn = useCallback(
    async (turnId: string) => {
      try {
        await api.cancelAgentTurn(turnId)
      } catch (error) {
        toast(error instanceof ApiError ? error.message : 'No se pudo detener el turno.', 'error')
      }
    },
    [toast],
  )

  const handleAgentCreated = useCallback(
    async (agent: AgentSummary) => {
      setAgentsVersion((version) => version + 1)
      const workspaceId = activeWorkspaceRef.current
      if (workspaceId) {
        try {
          const data = await api.bootstrap(workspaceId)
          if (activeWorkspaceRef.current === workspaceId) {
            bootRef.current = data
            setBoot(data)
          }
        } catch {
          // El refresco en directo llegará igualmente.
        }
      }
      toast(`Agente ${agent.name} creado.`, 'success')
    },
    [toast],
  )

  const handleAgentUpdated = useCallback(
    async (agent: AgentSummary) => {
      setModal(null)
      setAgentsVersion((version) => version + 1)
      toast(`Configuración de ${agent.name} guardada.`, 'success')
    },
    [toast],
  )

  const handleOpenDm = useCallback(
    async (userId: string) => {
      const workspaceId = activeWorkspaceRef.current
      if (!workspaceId) return
      try {
        const { channelId } = await api.openDm(workspaceId, userId)
        const data = await api.bootstrap(workspaceId)
        if (activeWorkspaceRef.current !== workspaceId) return
        bootRef.current = data
        setBoot(data)
        await activateChannel(channelId, data)
      } catch (error) {
        toast(
          error instanceof ApiError ? error.message : 'No se pudo abrir el mensaje directo.',
          'error',
        )
      }
    },
    [activateChannel, toast],
  )

  const handleCreateGroupDm = useCallback(
    async (userIds: string[]) => {
      const workspaceId = activeWorkspaceRef.current
      if (!workspaceId) return
      try {
        const { channelId } = await api.createGroupDm(workspaceId, { userIds })
        const data = await api.bootstrap(workspaceId)
        if (activeWorkspaceRef.current !== workspaceId) return
        bootRef.current = data
        setBoot(data)
        await activateChannel(channelId, data)
        toast('Grupo creado.', 'success')
      } catch (error) {
        toast(error instanceof ApiError ? error.message : 'No se pudo crear el grupo.', 'error')
      }
    },
    [activateChannel, toast],
  )

  const handleDraftStateChange = useCallback(
    (channelId: string, threadId: string | null, draft: DraftSummary | null) => {
      const previous = bootRef.current
      if (!previous) return
      const drafts = previous.drafts ?? []
      const nextDrafts = draft
        ? upsertDraftSummary(drafts, draft)
        : removeDraftSummary(drafts, channelId, threadId)
      const next = { ...previous, drafts: nextDrafts }
      bootRef.current = next
      setBoot(next)
    },
    [],
  )

  const jumpToMessage = useCallback(
    async (channelId: string, messageId: string, parentId: string | null, seq: number) => {
      try {
        const current = bootRef.current
        const summary = current
          ? [...current.channels, ...current.dms].find((channel) => channel.id === channelId)
          : undefined
        await activateChannel(channelId, bootRef.current, { closePanels: true })
        if (summary && isForumChannel(summary)) {
          const { topicId } = await api.forumTopicForMessage(messageId)
          forumNonceRef.current += 1
          setForumOpenTopic({ topicId, nonce: forumNonceRef.current })
          setHighlightMessageId(messageId)
          return
        }
        const around = await api.messages(channelId, { limit: 60, aroundSeq: seq })
        setChannelCache((previous) => ({
          ...previous,
          [channelId]: {
            messages: around.messages,
            hasMore: around.hasMore,
            loaded: true,
            loading: false,
            loadingOlder: false,
          },
        }))
        setHighlightMessageId(messageId)
        if (parentId) {
          await openThread(parentId, { preserveHighlight: true })
        } else {
          panelRef.current = null
          setPanel(null)
        }
        window.setTimeout(() => {
          document
            .getElementById(`message-${messageId}`)
            ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
        }, 120)
      } catch (error) {
        toast(error instanceof ApiError ? error.message : 'No se pudo abrir el mensaje.', 'error')
      }
    },
    [activateChannel, openThread, toast],
  )
  jumpToMessageRef.current = jumpToMessage

  const openSearchResult = useCallback(
    (result: SearchResult) => {
      if (result.type === 'message') {
        void jumpToMessage(result.channel.id, result.messageId, result.parentId, result.seq)
        return
      }
      if (result.type === 'topic') {
        void openAppLink('topic', result.topicId)
        return
      }
      if (result.type === 'note') {
        void openAppLink('note', result.noteId)
        return
      }
      if (result.type === 'list') {
        void openAppLink('list', result.listId)
        return
      }
      if (result.userId === me?.id) {
        toast('Esa persona eres tú.', 'info')
        return
      }
      void handleOpenDm(result.userId)
    },
    [handleOpenDm, jumpToMessage, me?.id, openAppLink, toast],
  )

  const openActivityItem = useCallback(
    (item: ActivityItem) => {
      void jumpToMessage(
        item.channel.id,
        item.message.id,
        item.message.parentId ?? item.parent?.id ?? null,
        item.message.seq,
      )
    },
    [jumpToMessage],
  )

  const openSavedItem = useCallback(
    (item: SavedMessage) => {
      void jumpToMessage(item.channel.id, item.message.id, item.message.parentId, item.message.seq)
    },
    [jumpToMessage],
  )

  const openNotificationItem = useCallback(
    (item: NotificationItem) => {
      if (item.channel && item.messageId && item.seq !== null) {
        void jumpToMessage(item.channel.id, item.messageId, item.parentId, item.seq)
        return
      }
      if (item.channel) {
        void activateChannel(item.channel.id, bootRef.current)
        return
      }
      toast('El mensaje de este aviso ya no está disponible.', 'info')
    },
    [activateChannel, jumpToMessage, toast],
  )

  const handleNotificationBatch = useCallback(
    (items: NotificationItem[]) => {
      const payload = systemNotificationForGroup(items)
      if (!payload) return
      if (!systemNotificationsAllowed(notificationPrefsRef.current, new Date())) return
      const latest = payload.latest
      const workspaceId =
        notificationWorkspaceMapRef.current.get(latest) ?? activeWorkspaceRef.current
      const unreadIds = items.filter((item) => !item.read).map((item) => item.id)
      const markRead = () => {
        if (!workspaceId) return
        for (const id of unreadIds) {
          void api.markNotificationRead(workspaceId, id, true).catch(() => undefined)
        }
        void refreshNotificationState()
      }
      const openLatest = () => {
        markRead()
        void (async () => {
          if (workspaceId && workspaceId !== activeWorkspaceRef.current) {
            await openWorkspaceRef.current(workspaceId)
          }
          if (latest.channel && latest.messageId && latest.seq !== null) {
            await jumpToMessageRef.current(
              latest.channel.id,
              latest.messageId,
              latest.parentId,
              latest.seq,
            )
          } else if (latest.channel) {
            await activateChannel(latest.channel.id, bootRef.current)
          }
        })()
      }
      playNotificationSound(groupSoundKind(items), {
        enabled: notificationPrefsRef.current?.soundEnabled !== false,
      })
      if (!notifyEnabledRef.current) return
      void showDesktopNotification({
        title: payload.title,
        body: payload.body,
        tag: payload.tag,
        actionTypeId: DESKTOP_NOTIFICATION_ACTION_TYPE,
        onClick: openLatest,
        onMarkRead: markRead,
      })
    },
    [activateChannel, refreshNotificationState],
  )
  notificationBatchFlushRef.current = handleNotificationBatch

  const handleChannelCreated = useCallback(
    async (channel: ChannelSummary) => {
      setModal(null)
      const workspaceId = activeWorkspaceRef.current
      if (!workspaceId) return
      const data = await api.bootstrap(workspaceId)
      if (activeWorkspaceRef.current !== workspaceId) return
      bootRef.current = data
      favoritesRef.current = data.favorites
      setFavorites(data.favorites)
      setBoot(data)
      await activateChannel(channel.id, data)
      toast(`Canal #${channel.name} creado.`, 'success')
    },
    [activateChannel, toast],
  )

  const handleWorkspaceCreated = useCallback(
    async (result: CreateWorkspaceResponse, templateName: string | null) => {
      setModal(null)
      const data = await refreshMe()
      if (!data) return
      await openWorkspace(result.workspaceId)
      if (templateName && result.applied) {
        const { createdChannels, skippedChannels, notesCreated, listsCreated } = result.applied
        const parts = [`Espacio creado con la plantilla «${templateName}»`]
        const details: string[] = []
        if (createdChannels.length > 0) {
          details.push(
            `${createdChannels.length} ${createdChannels.length === 1 ? 'canal' : 'canales'}`,
          )
        }
        if (notesCreated > 0)
          details.push(`${notesCreated} ${notesCreated === 1 ? 'nota' : 'notas'}`)
        if (listsCreated > 0)
          details.push(`${listsCreated} ${listsCreated === 1 ? 'lista' : 'listas'}`)
        let message = parts[0]
        if (details.length > 0) message += `: ${details.join(', ')}`
        if (skippedChannels.length > 0) {
          message += `. Se omitieron por nombre repetido: ${skippedChannels.map((name) => `#${name}`).join(', ')}`
        }
        toast(`${message}.`, skippedChannels.length > 0 ? 'info' : 'success')
        return
      }
      toast('Nuevo espacio creado.', 'success')
    },
    [openWorkspace, refreshMe, toast],
  )

  const handleJoinedPublicChannel = useCallback(
    async (channel: ChannelSummary) => {
      const workspaceId = activeWorkspaceRef.current
      if (!workspaceId) return
      setModal(null)
      const data = await api.bootstrap(workspaceId)
      if (activeWorkspaceRef.current !== workspaceId) return
      bootRef.current = data
      favoritesRef.current = data.favorites
      setFavorites(data.favorites)
      setBoot(data)
      await activateChannel(channel.id, data)
    },
    [activateChannel],
  )

  const toggleArchive = useCallback(
    async (channel: ChannelSummary) => {
      const workspaceId = activeWorkspaceRef.current
      if (!workspaceId) return
      if (
        !channel.archived &&
        !window.confirm(
          `¿Archivar #${channel.name}? El canal quedará en solo lectura hasta que lo desarchives.`,
        )
      ) {
        return
      }
      try {
        if (channel.archived) await api.unarchiveChannel(channel.id)
        else await api.archiveChannel(channel.id)
        toast(
          channel.archived ? `#${channel.name} se desarchivó.` : `#${channel.name} se archivó.`,
          'success',
        )
        await refreshWorkspace(workspaceId)
      } catch (error) {
        toast(
          error instanceof ApiError ? error.message : 'No se pudo cambiar el estado del canal.',
          'error',
        )
      }
    },
    [refreshWorkspace, toast],
  )

  const handleAddedMembers = useCallback(async () => {
    const workspaceId = activeWorkspaceRef.current
    if (workspaceId) await refreshWorkspace(workspaceId)
  }, [refreshWorkspace])

  const acceptInvite = useCallback(async () => {
    if (!inviteCode || inviteJoining) return
    setInviteJoining(true)
    try {
      const result = await api.acceptInvite(inviteCode)
      const data = await refreshMe()
      if (!data) return
      clearInviteState()
      await openWorkspace(result.workspaceId)
      toast('Ya estás dentro del espacio. ¡A conversar!', 'success')
    } catch (error) {
      toast(
        error instanceof ApiError ? error.message : 'No se pudo aceptar la invitación.',
        'error',
      )
    } finally {
      setInviteJoining(false)
    }
  }, [clearInviteState, inviteCode, inviteJoining, openWorkspace, refreshMe, toast])

  const openExistingInvitedWorkspace = useCallback(async () => {
    if (!inviteInfo) return
    const workspaceId = inviteInfo.workspaceId
    clearInviteState()
    await refreshMe()
    await openWorkspace(workspaceId)
  }, [clearInviteState, inviteInfo, openWorkspace, refreshMe])

  const runConfirm = useCallback(async () => {
    if (!confirm || confirmBusy) return
    setConfirmBusy(true)
    try {
      await confirm.onConfirm()
      setConfirm(null)
    } catch {
      // El diálogo sigue abierto para reintentar.
    } finally {
      setConfirmBusy(false)
    }
  }, [confirm, confirmBusy])

  const startCall = useCallback(
    (channel: ChannelSummary) => {
      const currentSession = callSessionRef.current
      if (currentSession?.channelId === channel.id) {
        setCallMinimized(false)
        return
      }
      const viewer = meRef.current
      const other = viewer
        ? findOtherCallForUser(Object.values(callsByChannelRef.current), viewer.id, channel.id)
        : undefined
      const enter = () => {
        setCallSession({ channelId: channel.id, channelName: channel.name, kind: channel.kind })
        setCallMinimized(false)
      }
      if (other) {
        const currentBoot = bootRef.current
        const otherChannel = currentBoot
          ? [...currentBoot.channels, ...currentBoot.dms].find(
              (item) => item.id === other.channelId,
            )
          : undefined
        const otherName = otherChannel
          ? otherChannel.kind === 'dm'
            ? otherChannel.name
            : `#${otherChannel.name}`
          : 'otra conversación'
        const targetName = channel.kind === 'dm' ? channel.name : `#${channel.name}`
        setConfirm({
          title: 'Ya estás en otra llamada',
          body: `Estás en una llamada en ${otherName}. Si te unes a la llamada de ${targetName}, saldrás de la anterior.`,
          confirmLabel: 'Salir y unirme aquí',
          onConfirm: async () => {
            const session = callSessionRef.current
            const channelsToLeave = new Set<string>()
            if (session) channelsToLeave.add(session.channelId)
            channelsToLeave.add(other.channelId)
            for (const channelId of channelsToLeave) {
              if (channelId !== channel.id) sendRealtime({ type: 'call.leave', channelId })
            }
            enter()
          },
        })
        return
      }
      enter()
    },
    [sendRealtime],
  )

  const activeChannel = useMemo(() => {
    if (!boot || !activeChannelId) return null
    return [...boot.channels, ...boot.dms].find((channel) => channel.id === activeChannelId) ?? null
  }, [boot, activeChannelId])

  const activeCache = activeChannelId
    ? (channelCache[activeChannelId] ?? EMPTY_CACHE_ENTRY)
    : EMPTY_CACHE_ENTRY

  const typingUsers = useMemo<UserSummary[]>(() => {
    if (!boot || !activeChannelId) return []
    const entries = typingMap[activeChannelId] ?? {}
    return Object.keys(entries)
      .map((userId) => boot.members.find((member) => member.id === userId))
      .filter((member): member is NonNullable<typeof member> => Boolean(member))
  }, [boot, activeChannelId, typingMap])

  const channelAgentTurns = useMemo(
    () =>
      Object.values(agentTurns)
        .filter((turn) => turn.channelId === activeChannelId)
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt)),
    [agentTurns, activeChannelId],
  )

  const pendingApprovals = useMemo(
    () => Object.values(approvals).filter((approval) => approval.status === 'pending'),
    [approvals],
  )

  const myWorkspacePermissions = useMemo(() => boot?.myPermissions ?? [], [boot])
  const isWorkspaceAdmin = useMemo(() => {
    if (!boot || !me) return false
    const role = boot.members.find((member) => member.id === me.id)?.role
    return role === 'owner' || role === 'admin'
  }, [boot, me])

  const canManageAgents = isWorkspaceAdmin || myWorkspacePermissions.includes('manageAgents')
  const canManageWorkspace = isWorkspaceAdmin
  const canOpenAdmin =
    isWorkspaceAdmin ||
    (
      ['manageChannels', 'manageMembers', 'removeMembers', 'createInvites', 'viewAudit'] as const
    ).some((permission) => myWorkspacePermissions.includes(permission))
  const canInvite = isWorkspaceAdmin || myWorkspacePermissions.includes('createInvites')
  const canCreateChannel =
    isWorkspaceAdmin ||
    myWorkspacePermissions.includes('manageChannels') ||
    Boolean(boot?.workspace.allowMemberChannelCreation)
  const canManageActiveChannel = activeChannel?.myPermissions?.manageChannel ?? canManageWorkspace
  const permissionModalChannel =
    modal?.type === 'channel-permissions' && boot
      ? (boot.channels.find((channel) => channel.id === modal.channelId) ?? null)
      : null
  const handleAdminChanged = useCallback(async () => {
    await refreshAll()
  }, [refreshAll])

  const liveUnreadByWorkspace = useMemo(() => {
    const map: Record<string, number> = {}
    for (const workspace of myWorkspaces) map[workspace.id] = workspace.unreadCount
    if (boot && activeWorkspaceId) {
      map[activeWorkspaceId] = [...boot.channels, ...boot.dms].reduce(
        (total, channel) => total + channel.unreadCount,
        0,
      )
    }
    return map
  }, [myWorkspaces, boot, activeWorkspaceId])

  const liveMentionByWorkspace = useMemo(() => {
    const map: Record<string, boolean> = {}
    for (const workspace of myWorkspaces) map[workspace.id] = workspace.hasUnreadMentions
    if (boot && activeWorkspaceId) {
      map[activeWorkspaceId] = [...boot.channels, ...boot.dms].some(
        (channel) => channel.hasUnreadMentions,
      )
    }
    return map
  }, [myWorkspaces, boot, activeWorkspaceId])

  const totalUnread = boot
    ? [...boot.channels, ...boot.dms].reduce((total, channel) => total + channel.unreadCount, 0)
    : 0
  const activeWorkspaceHasUnreadMentions = boot
    ? [...boot.channels, ...boot.dms].some((channel) => channel.hasUnreadMentions)
    : false
  const globalUnread = Object.values(liveUnreadByWorkspace).reduce(
    (total, count) => total + count,
    0,
  )

  useEffect(() => {
    const prefix = globalUnread > 0 ? `(${globalUnread}) ` : ''
    document.title = `${prefix}Nexo${desktopInfo ? ` ${desktopInfo.version}` : ''}`
    void updateAppBadge(globalUnread)
  }, [globalUnread, desktopInfo])

  useEffect(() => {
    if (!boot || initialLoadRecordedRef.current) return
    initialLoadRecordedRef.current = true
    recordPerf('initial-load', performance.now())
  }, [boot])

  const handlers = useMemo(
    () => ({
      onOpenChannel: (channelId: string) => {
        void activateChannel(channelId, bootRef.current)
      },
      onOpenDm: (userId: string) => {
        void handleOpenDm(userId)
      },
      onCreateChannel: () => setModal({ type: 'create-channel' }),
      onInvite: () => setModal(canInvite ? { type: 'admin', tab: 'invites' } : { type: 'invite' }),
      onOpenAdmin: () => setModal({ type: 'admin' }),
      onExplore: () => setModal({ type: 'explore' }),
      onProfile: () => setModal({ type: 'profile' }),
      onOpenAppearance: openAppearance,
      onToggleTheme: toggleTheme,
      onToggleDensity: toggleDensity,
      onSearchMessages: (query: string) => openSearchPanel({ query, channelId: null }),
      onCreateWorkspace: () => setModal({ type: 'create-workspace' }),
      onOpenMembers: openMembers,
      onOpenActivity: openActivity,
      onOpenInbox: openInbox,
      onOpenNotificationSettings: openNotificationSettings,
      onOpenSaved: openSaved,
      onOpenAgents: openAgents,
      onOpenAutomations: openAutomations,
      onCreateAgent: () => setModal({ type: 'create-agent' }),
      onOpenShortcuts: () => setModal({ type: 'shortcuts' }),
      onLogout: () => {
        void logout()
      },
    }),
    [
      activateChannel,
      canInvite,
      handleOpenDm,
      logout,
      openActivity,
      openAgents,
      openAppearance,
      openAutomations,
      openInbox,
      openMembers,
      openNotificationSettings,
      openSaved,
      openSearchPanel,
      toggleDensity,
      toggleTheme,
    ],
  )

  const paletteActions: PaletteActions = useMemo(
    () => ({
      onOpenChannel: (channelId) => {
        void activateChannel(channelId, bootRef.current)
      },
      onOpenDm: (userId) => {
        void handleOpenDm(userId)
      },
      onCreateChannel: () => setModal({ type: 'create-channel' }),
      onInvite: () => setModal(canInvite ? { type: 'admin', tab: 'invites' } : { type: 'invite' }),
      onOpenAdmin: () => setModal({ type: 'admin' }),
      onExplore: () => setModal({ type: 'explore' }),
      onProfile: () => setModal({ type: 'profile' }),
      onOpenAppearance: openAppearance,
      onCheckUpdates: openUpdateCheck,
      onToggleTheme: toggleTheme,
      onToggleDensity: toggleDensity,
      onSearchMessages: (query) => openSearchPanel({ query, channelId: null }),
      onOpenSearch: () => openSearchPanel({ query: '', channelId: null }),
      onCreateWorkspace: () => setModal({ type: 'create-workspace' }),
      onOpenMembers: openMembers,
      onOpenActivity: openActivity,
      onOpenInbox: openInbox,
      onOpenNotificationSettings: openNotificationSettings,
      onOpenSaved: openSaved,
      onOpenAgents: openAgents,
      onOpenAutomations: openAutomations,
      onCreateAgent: () => setModal({ type: 'create-agent' }),
      onOpenPinned: openPinned,
      onOpenShortcuts: () => setModal({ type: 'shortcuts' }),
      onToggleNotifications: () => {
        void toggleNotifications()
      },
      onLogout: () => {
        void logout()
      },
    }),
    [
      activateChannel,
      canInvite,
      handleOpenDm,
      logout,
      openActivity,
      openAgents,
      openAppearance,
      openAutomations,
      openInbox,
      openMembers,
      openNotificationSettings,
      openPinned,
      openSaved,
      openSearchPanel,
      openUpdateCheck,
      toggleDensity,
      toggleNotifications,
      toggleTheme,
    ],
  )

  // Menú nativo, enlaces y atajos del escritorio (solo dentro de Tauri).
  useEffect(() => {
    let cancelled = false
    void getDesktopInfo().then((info) => {
      if (!cancelled) setDesktopInfo(info)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let dispose: (() => void) | undefined
    let cancelLinks: (() => void) | undefined
    let cancelled = false
    void installDesktopLinks({
      onError: (message) => toast(message, 'error'),
      onSaved: (name) => toast(`Archivo guardado: ${name}`, 'success'),
    }).then((cleanup) => {
      if (cancelled) cleanup()
      else cancelLinks = cleanup
    })
    void initDesktopBridge({
      onOpenPalette: () => setPaletteOpen(true),
      onOpenActivity: openActivity,
      onOpenSaved: openSaved,
      onOpenSearch: () => openSearchPanel({ query: '', channelId: null }),
      onOpenShortcuts: () => setModal({ type: 'shortcuts' }),
      onToggleTheme: toggleTheme,
      onToggleDensity: toggleDensity,
      onCheckUpdates: openUpdateCheck,
    }).then((cleanup) => {
      if (cancelled) cleanup()
      else dispose = cleanup
    })
    return () => {
      cancelled = true
      dispose?.()
      cancelLinks?.()
    }
  }, [openActivity, openSaved, openSearchPanel, openUpdateCheck, toggleDensity, toggleTheme, toast])

  const authed = Boolean(me)
  useEffect(() => {
    if (!desktopInfo || !authed) return
    let cancelled = false
    const runSilentCheck = () => {
      void checkDesktopUpdate()
        .then((info) => {
          if (cancelled || !info) return
          if (!shouldPromptUpdate(info, readDismissedUpdateVersion(), false)) return
          setModal((current) =>
            current?.type === 'update' ? current : { type: 'update', manual: false, info },
          )
        })
        .catch(() => undefined)
    }
    const firstCheck = window.setTimeout(runSilentCheck, 5000)
    const interval = window.setInterval(runSilentCheck, 4 * 60 * 60 * 1000)
    return () => {
      cancelled = true
      window.clearTimeout(firstCheck)
      window.clearInterval(interval)
    }
  }, [authed, desktopInfo])

  const isInvitePath = inviteCode !== null
  const alreadyInInvitedWorkspace = Boolean(
    inviteInfo && myWorkspaces.some((workspace) => workspace.id === inviteInfo.workspaceId),
  )

  if (!sessionChecked) {
    return (
      <div className="boot-screen">
        <Brand size={42} />
        <span className="boot-loader">
          <LoaderCircle size={20} className="spin" aria-hidden="true" />
          Abriendo Nexo…
        </span>
      </div>
    )
  }

  if (!me) {
    return (
      <AuthScreen
        inviteCode={isInvitePath ? inviteCode : null}
        inviteInfo={inviteInfo}
        inviteError={inviteError}
        desktop={desktopInfo}
        onAuthed={handleAuthed}
      />
    )
  }

  return (
    <EmojiProvider value={boot?.emojis ?? EMPTY_EMOJIS}>
      <div className="app-frame">
        <WorkspaceRail
          workspaces={myWorkspaces}
          activeWorkspaceId={activeWorkspaceId}
          unreadByWorkspace={liveUnreadByWorkspace}
          mentionByWorkspace={liveMentionByWorkspace}
          onSelect={(workspaceId) => {
            if (workspaceId !== activeWorkspaceId || !boot) void openWorkspace(workspaceId)
          }}
          onCreate={() => setModal({ type: 'create-workspace' })}
          theme={resolvedTheme}
          onToggleTheme={toggleTheme}
        />

        {boot ? (
          <Sidebar
            boot={boot}
            me={me}
            onlineIds={onlineIds}
            activeChannelId={activeChannelId}
            connection={connection}
            desktop={desktopInfo}
            mobileOpen={sidebarOpen}
            onCloseMobile={() => setSidebarOpen(false)}
            onOpenChannel={handlers.onOpenChannel}
            onCreateChannel={handlers.onCreateChannel}
            onExplore={handlers.onExplore}
            onInvite={handlers.onInvite}
            onOpenProfile={handlers.onProfile}
            onLogout={handlers.onLogout}
            onOpenDm={handlers.onOpenDm}
            onCreateGroupDm={(userIds) => {
              void handleCreateGroupDm(userIds)
            }}
            onOpenPalette={() => setPaletteOpen(true)}
            onOpenActivity={handlers.onOpenActivity}
            onOpenSaved={handlers.onOpenSaved}
            onOpenScheduled={openScheduled}
            onOpenAgents={handlers.onOpenAgents}
            onOpenAutomations={openAutomations}
            onOpenInbox={openInbox}
            onOpenNotificationSettings={openNotificationSettings}
            notificationUnread={notificationUnread}
            notificationMode={notificationPrefs?.mode ?? 'mentions'}
            workspaceUnread={totalUnread}
            workspaceHasUnreadMentions={activeWorkspaceHasUnreadMentions}
            onSetNotificationMode={(mode) => {
              void changeWorkspaceNotificationMode(mode)
            }}
            onCreateAgent={handlers.onCreateAgent}
            canManageAgents={canManageAgents}
            canManageWorkspace={canOpenAdmin}
            canCreateChannel={canCreateChannel}
            onOpenTemplates={() => setModal({ type: 'templates', kind: 'workspace' })}
            onOpenAdmin={handlers.onOpenAdmin}
            onOpenShortcuts={handlers.onOpenShortcuts}
            activityCounts={activityCounts}
            density={appearance.density}
            onToggleDensity={toggleDensity}
            theme={resolvedTheme}
            onToggleTheme={toggleTheme}
            onOpenAppearance={openAppearance}
            favoriteIds={favoriteIds}
            favoriteOrder={favorites}
            onToggleFavorite={toggleFavorite}
            onReorderFavorites={(channelIds) => {
              void reorderFavorites(channelIds)
            }}
            notificationsEnabled={notifyEnabled}
            onToggleNotifications={() => {
              void toggleNotifications()
            }}
            inCallIds={inCallIds}
          />
        ) : myWorkspaces.length === 0 && !bootLoading ? (
          <aside className="sidebar sidebar-ghost sidebar-empty-state" aria-label="Sin espacios">
            <div className="no-workspaces-side">
              <Brand size={30} />
              <strong>Sin espacios</strong>
              <p>No tienes acceso a ningún espacio ahora mismo.</p>
            </div>
          </aside>
        ) : (
          <aside className="sidebar sidebar-ghost" aria-hidden="true">
            <div className="sidebar-skeleton">
              <span className="skeleton skeleton-line skeleton-line-medium skeleton-title" />
              <span className="skeleton skeleton-search" />
              <span className="skeleton skeleton-line skeleton-line-short skeleton-section-label" />
              {[0, 1, 2, 3, 4].map((item) => (
                <span className="skeleton skeleton-nav-row" key={item} />
              ))}
              <span className="skeleton skeleton-line skeleton-line-short skeleton-section-label" />
              {[0, 1, 2].map((item) => (
                <span className="skeleton skeleton-nav-row" key={`second-${item}`} />
              ))}
            </div>
          </aside>
        )}

        <div className={`workspace-area ${panel ? 'has-panel' : ''}`}>
          {bootLoading || !boot ? (
            myWorkspaces.length === 0 && !bootLoading ? (
              <section className="chat-column no-workspaces-view" aria-label="Sin espacios">
                <div className="no-workspaces-card">
                  <Brand size={36} />
                  <h1>No tienes acceso a ningún espacio</h1>
                  <p>
                    Te quitaron el acceso, tu cuenta quedó suspendida o aún no te han invitado.
                    Puedes crear un espacio propio o pedir un enlace de invitación nuevo.
                  </p>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => setModal({ type: 'create-workspace' })}
                  >
                    Crear un espacio
                  </button>
                </div>
              </section>
            ) : (
              <ChatSkeleton />
            )
          ) : (
            <>
              {activeChannel && isForumChannel(activeChannel) ? (
                <Suspense fallback={<ChatSkeleton />}>
                  <ForumView
                    key={activeChannel.id}
                    channel={activeChannel}
                    me={me}
                    boot={boot}
                    refreshKey={forumVersion}
                    openTopicRequest={forumOpenTopic}
                    highlightMessageId={highlightMessageId}
                    agentTurns={channelAgentTurns}
                    approvals={pendingApprovals}
                    onDecideApproval={decideApproval}
                    onCancelTurn={cancelAgentTurn}
                    isFavorite={favoriteIds.has(activeChannel.id)}
                    onToggleFavorite={() => toggleFavorite(activeChannel.id)}
                    onOpenSidebar={() => setSidebarOpen(true)}
                    canManageChannel={canManageActiveChannel}
                    onOpenChannelPermissions={() => {
                      if (activeChannel.kind !== 'dm') {
                        setModal({ type: 'channel-permissions', channelId: activeChannel.id })
                      }
                    }}
                    onToggleArchive={() => {
                      void toggleArchive(activeChannel)
                    }}
                    onOpenMembers={openMembers}
                    onOpenNote={() => openNote({ scopeType: 'channel', scopeId: activeChannel.id })}
                    onOpenTopicNote={(topicId) =>
                      openNote({ scopeType: 'topic', scopeId: topicId, topicId })
                    }
                    onOpenLists={() => openLists()}
                    onOpenScheduled={openScheduled}
                    onRemind={setRemindMessage}
                    onOpenAppLink={openAppLink}
                    onScheduleMessage={scheduleMessage}
                    onToast={toast}
                    onConfirm={(request) => setConfirm(request)}
                  />
                </Suspense>
              ) : (
                <ChatView
                  channel={activeChannel}
                  me={me}
                  boot={boot}
                  messages={activeCache.messages}
                  hasMore={activeCache.hasMore}
                  loading={activeCache.loading && !activeCache.loaded}
                  loadingOlder={activeCache.loadingOlder}
                  onlineIds={onlineIds}
                  typingUsers={typingUsers}
                  agentTurns={channelAgentTurns}
                  approvals={pendingApprovals}
                  onDecideApproval={decideApproval}
                  onCancelTurn={cancelAgentTurn}
                  highlightMessageId={highlightMessageId}
                  onDraftStateChange={handleDraftStateChange}
                  unreadMarkerSeq={
                    unreadMarker && unreadMarker.channelId === activeChannelId
                      ? unreadMarker.seq
                      : null
                  }
                  unreadCount={
                    unreadMarker && unreadMarker.channelId === activeChannelId
                      ? unreadMarker.count
                      : 0
                  }
                  onLoadUnread={loadUnreadAround}
                  isFavorite={activeChannelId ? favoriteIds.has(activeChannelId) : false}
                  onToggleFavorite={() => {
                    if (activeChannelId) toggleFavorite(activeChannelId)
                  }}
                  onOpenSidebar={() => setSidebarOpen(true)}
                  canManageChannel={canManageActiveChannel}
                  onOpenChannelPermissions={() => {
                    if (activeChannel && activeChannel.kind !== 'dm') {
                      setModal({ type: 'channel-permissions', channelId: activeChannel.id })
                    }
                  }}
                  onToggleArchive={() => {
                    if (activeChannel) void toggleArchive(activeChannel)
                  }}
                  onOpenMembers={openMembers}
                  onOpenPinned={openPinned}
                  inCallIds={inCallIds}
                  activeCall={activeChannelId ? (callsByChannel[activeChannelId] ?? null) : null}
                  inCall={Boolean(
                    activeChannelId &&
                      me &&
                      callsByChannel[activeChannelId]?.participants.some(
                        (participant) => participant.userId === me.id,
                      ),
                  )}
                  onCall={() => {
                    if (activeChannel) startCall(activeChannel)
                  }}
                  onOpenNote={() =>
                    openNote({ scopeType: 'channel', scopeId: activeChannelId ?? undefined })
                  }
                  onOpenLists={() => openLists()}
                  onOpenScheduled={openScheduled}
                  onSearchInChannel={() =>
                    openSearchPanel({ query: '', channelId: activeChannelId })
                  }
                  notificationMode={effectiveNotificationMode(
                    notificationPrefs?.mode ?? 'mentions',
                    notificationOverrides,
                    activeChannelId,
                  )}
                  onSetNotificationMode={(mode) => {
                    if (activeChannel) void changeChannelNotificationMode(activeChannel, mode)
                  }}
                  onSend={(content, files, embed) => sendMessage(content, files, undefined, embed)}
                  onScheduleMessage={scheduleMessage}
                  onRemind={setRemindMessage}
                  onOpenAppLink={openAppLink}
                  onLoadOlder={() => {
                    void loadOlder()
                  }}
                  onReact={(messageId, emoji) => {
                    void toggleReaction(messageId, emoji)
                  }}
                  onOpenThread={(messageId) => {
                    void openThread(messageId)
                  }}
                  onEdit={editMessage}
                  onDelete={requestDelete}
                  onPin={(message) => {
                    void togglePin(message)
                  }}
                  onSave={openBookmark}
                  onToast={toast}
                  onTyping={sendTyping}
                  onStopTyping={stopTyping}
                />
              )}

              {panel?.type === 'thread' && (
                <ThreadPanel
                  thread={thread}
                  channel={activeChannel}
                  me={me}
                  boot={boot}
                  highlightMessageId={highlightMessageId}
                  hasDraft={Boolean(
                    activeChannelId &&
                      panel.messageId &&
                      hasThreadDraft(boot.drafts, activeChannelId, panel.messageId),
                  )}
                  onDraftStateChange={handleDraftStateChange}
                  agentTurns={channelAgentTurns}
                  approvals={pendingApprovals}
                  onDecideApproval={decideApproval}
                  onCancelTurn={cancelAgentTurn}
                  onClose={closePanel}
                  onSend={(content, files, embed) =>
                    thread
                      ? sendMessage(content, files, thread.parent.id, embed)
                      : Promise.resolve(false)
                  }
                  onScheduleMessage={scheduleMessage}
                  onRemind={setRemindMessage}
                  onOpenAppLink={openAppLink}
                  onTyping={sendTyping}
                  onStopTyping={stopTyping}
                  onReact={(messageId, emoji) => {
                    void toggleReaction(messageId, emoji)
                  }}
                  onEdit={editMessage}
                  onDelete={requestDelete}
                  onPin={(message) => {
                    void togglePin(message)
                  }}
                  onSave={openBookmark}
                  onToast={toast}
                />
              )}

              {panel?.type === 'members' && (
                <MembersPanel
                  boot={boot}
                  me={me}
                  onlineIds={onlineIds}
                  channel={activeChannel}
                  inCallIds={inCallIds}
                  onClose={closePanel}
                  onAddMembers={() => setModal({ type: 'add-members' })}
                  onOpenDm={handlers.onOpenDm}
                />
              )}

              {panel?.type === 'group' &&
                activeChannel &&
                activeChannel.kind === 'dm' &&
                activeChannel.dmGroup && (
                  <Suspense fallback={<PanelFallback label="Abriendo grupo" />}>
                    <GroupPanel
                      boot={boot}
                      me={me}
                      onlineIds={onlineIds}
                      channel={activeChannel}
                      inCallIds={inCallIds}
                      onClose={closePanel}
                      onAddMembers={() => setModal({ type: 'add-members' })}
                      onChanged={async () => {
                        await refreshWorkspace(activeWorkspaceRef.current ?? undefined)
                      }}
                      onLeft={async () => {
                        closePanel()
                        await refreshWorkspace(activeWorkspaceRef.current ?? undefined)
                      }}
                      onConfirm={(request) => setConfirm(request)}
                      onToast={toast}
                    />
                  </Suspense>
                )}

              {panel?.type === 'search' && (
                <Suspense fallback={<PanelFallback label="Abriendo búsqueda" />}>
                  <SearchPanel
                    boot={boot}
                    channel={activeChannel}
                    seed={searchSeed}
                    onClose={closePanel}
                    onOpenResult={openSearchResult}
                  />
                </Suspense>
              )}

              {panel?.type === 'activity' && (
                <Suspense fallback={<PanelFallback label="Abriendo actividad" />}>
                  <ActivityPanel
                    boot={boot}
                    refreshKey={activityVersion}
                    onClose={closePanel}
                    onOpenItem={openActivityItem}
                  />
                </Suspense>
              )}

              {panel?.type === 'inbox' && (
                <Suspense fallback={<PanelFallback label="Abriendo notificaciones" />}>
                  <NotificationInbox
                    boot={boot}
                    me={me}
                    refreshKey={notificationsVersion}
                    onClose={closePanel}
                    onOpenItem={openNotificationItem}
                    onOpenSettings={openNotificationSettings}
                    onToast={toast}
                    onChanged={handleNotificationUnread}
                  />
                </Suspense>
              )}

              {panel?.type === 'notification-settings' && (
                <Suspense fallback={<PanelFallback label="Abriendo preferencias" />}>
                  <NotificationsPanel
                    boot={boot}
                    me={me}
                    refreshKey={notificationsVersion}
                    onClose={closePanel}
                    onOpenInbox={openInbox}
                    onToast={toast}
                    onChanged={handleNotificationOverview}
                    onDndChanged={handleDndChanged}
                  />
                </Suspense>
              )}

              {panel?.type === 'saved' && (
                <Suspense fallback={<PanelFallback label="Abriendo guardados" />}>
                  <SavedPanel
                    boot={boot}
                    refreshKey={savedVersion}
                    onClose={closePanel}
                    onOpenItem={openSavedItem}
                    onToast={toast}
                  />
                </Suspense>
              )}

              {panel?.type === 'agents' && (
                <Suspense fallback={<PanelFallback label="Abriendo agentes" />}>
                  <AgentsPanel
                    boot={boot}
                    me={me}
                    refreshKey={agentsVersion}
                    onClose={closePanel}
                    onOpenDm={handlers.onOpenDm}
                    onCreateAgent={() => setModal({ type: 'create-agent' })}
                    onEditAgent={(agent) => setModal({ type: 'edit-agent', agent })}
                    onToast={toast}
                  />
                </Suspense>
              )}

              {panel?.type === 'pinned' && activeChannel && (
                <Suspense fallback={<PanelFallback label="Abriendo fijados" />}>
                  <PinnedPanel
                    channel={activeChannel}
                    me={me}
                    onClose={closePanel}
                    onOpenMessage={(message) => {
                      void jumpToMessage(
                        activeChannel.id,
                        message.id,
                        message.parentId,
                        message.seq,
                      )
                    }}
                    onToast={toast}
                  />
                </Suspense>
              )}

              {panel?.type === 'note' && (
                <Suspense fallback={<PanelFallback label="Abriendo nota" />}>
                  <NotePanel
                    key={panel.noteId ?? `${panel.scopeType ?? 'channel'}:${panel.scopeId ?? ''}`}
                    noteId={panel.noteId}
                    scopeType={panel.scopeType}
                    scopeId={panel.scopeId}
                    channel={activeChannel}
                    me={me}
                    boot={boot}
                    sendRealtime={sendRealtime}
                    onClose={closePanel}
                    onToast={toast}
                  />
                </Suspense>
              )}

              {panel?.type === 'lists' && (
                <Suspense fallback={<PanelFallback label="Abriendo listas" />}>
                  <ListsPanel
                    key={panel.listId ?? activeChannelId ?? 'lists'}
                    channel={activeChannel}
                    me={me}
                    boot={boot}
                    initialListId={panel.listId ?? null}
                    onClose={closePanel}
                    onToast={toast}
                  />
                </Suspense>
              )}

              {panel?.type === 'scheduled' && (
                <Suspense fallback={<PanelFallback label="Abriendo programados" />}>
                  <ScheduledPanel
                    boot={boot}
                    me={me}
                    onClose={closePanel}
                    onOpenChannel={(channelId) => {
                      void activateChannel(channelId, bootRef.current)
                    }}
                    onToast={toast}
                  />
                </Suspense>
              )}

              {panel?.type === 'automations' && (
                <Suspense fallback={<PanelFallback label="Abriendo automatizaciones" />}>
                  <AutomationsPanel
                    boot={boot}
                    me={me}
                    refreshKey={automationsVersion}
                    onClose={closePanel}
                    onToast={toast}
                  />
                </Suspense>
              )}
            </>
          )}
        </div>

        {modal?.type === 'create-channel' && boot && (
          <CreateChannelModal
            workspaceId={boot.workspace.id}
            existingChannels={boot.channels}
            onClose={() => setModal(null)}
            onCreated={handleChannelCreated}
            onManageTemplates={() => setModal({ type: 'templates', kind: 'channel' })}
          />
        )}
        {modal?.type === 'create-workspace' && (
          <CreateWorkspaceModal
            workspaceId={boot?.workspace.id ?? null}
            onClose={() => setModal(null)}
            onCreated={handleWorkspaceCreated}
            onManageTemplates={() => setModal({ type: 'templates', kind: 'workspace' })}
          />
        )}
        {modal?.type === 'templates' && boot && (
          <Suspense fallback={null}>
            <TemplatesModal
              workspaceId={boot.workspace.id}
              canManageWorkspace={canManageWorkspace}
              initialKind={modal.kind}
              onClose={() => setModal(null)}
              onToast={toast}
            />
          </Suspense>
        )}
        {modal?.type === 'invite' && boot && (
          <InviteModal workspace={boot.workspace} onClose={() => setModal(null)} onToast={toast} />
        )}
        {modal?.type === 'profile' && (
          <Suspense
            fallback={
              <div className="modal-layer" role="status">
                <div className="modal-card modal-md">
                  <div className="admin-loading">
                    <LoaderCircle size={18} className="spin" aria-hidden="true" />
                    Abriendo perfil…
                  </div>
                </div>
              </div>
            }
          >
            <ProfileModal
              me={me}
              onClose={() => setModal(null)}
              onSaved={(user, workspaces) => {
                setMe(user)
                setMyWorkspaces(workspaces)
                void refreshWorkspace(activeWorkspaceRef.current ?? undefined)
              }}
              onToast={toast}
            />
          </Suspense>
        )}
        {modal?.type === 'admin' && boot && (
          <Suspense
            fallback={
              <div className="modal-layer" role="status">
                <div className="modal-card modal-xl">
                  <div className="admin-loading">
                    <LoaderCircle size={18} className="spin" aria-hidden="true" />
                    Abriendo administración…
                  </div>
                </div>
              </div>
            }
          >
            <WorkspaceAdminPanel
              key={boot.workspace.id}
              workspaceId={boot.workspace.id}
              me={me}
              initialTab={modal.tab}
              onClose={() => setModal(null)}
              onToast={toast}
              onChanged={handleAdminChanged}
            />
          </Suspense>
        )}
        {modal?.type === 'channel-permissions' && boot && permissionModalChannel && (
          <Suspense fallback={null}>
            <ChannelPermissionsModal
              workspaceId={boot.workspace.id}
              channel={permissionModalChannel}
              roles={boot.roles}
              members={boot.members}
              currentUserId={me.id}
              onClose={() => setModal(null)}
              onToast={toast}
              onSaved={async () => {
                await refreshAll()
              }}
            />
          </Suspense>
        )}
        {modal?.type === 'explore' && boot && (
          <ExploreModal
            discover={boot.discover}
            onClose={() => setModal(null)}
            onJoined={handleJoinedPublicChannel}
            onToast={toast}
          />
        )}
        {modal?.type === 'create-agent' && boot && (
          <AgentModal
            boot={boot}
            me={me}
            initialChannelId={
              activeChannel && activeChannel.kind !== 'dm' ? activeChannel.id : null
            }
            onClose={() => setModal(null)}
            onCreated={handleAgentCreated}
            onOpenDm={(userId) => {
              setModal(null)
              void handleOpenDm(userId)
            }}
            onToast={toast}
          />
        )}
        {modal?.type === 'edit-agent' && boot && (
          <Suspense fallback={null}>
            <AgentSettingsModal
              boot={boot}
              agent={modal.agent}
              onClose={() => setModal(null)}
              onSaved={handleAgentUpdated}
            />
          </Suspense>
        )}
        {modal?.type === 'shortcuts' && <ShortcutsModal onClose={() => setModal(null)} />}
        {modal?.type === 'appearance' && (
          <Suspense
            fallback={
              <div className="modal-layer" role="status">
                <div className="modal-card modal-lg">
                  <div className="admin-loading">
                    <LoaderCircle size={18} className="spin" aria-hidden="true" />
                    Abriendo apariencia…
                  </div>
                </div>
              </div>
            }
          >
            <AppearanceModal
              appearance={appearance}
              resolvedTheme={resolvedTheme}
              saving={appearanceSaving}
              error={appearanceError}
              version={desktopInfo?.version ?? NEXO_VERSION}
              desktop={Boolean(desktopInfo)}
              onCheckUpdates={openUpdateCheck}
              onChange={saveAppearance}
              onClose={() => setModal(null)}
            />
          </Suspense>
        )}
        {modal?.type === 'update' && (
          <Suspense fallback={null}>
            <UpdateModal
              manual={modal.manual}
              initialInfo={modal.info}
              currentVersion={desktopInfo?.version ?? NEXO_VERSION}
              onClose={() => setModal(null)}
              onDismiss={dismissUpdate}
            />
          </Suspense>
        )}
        {bookmarkMessage && (
          <Suspense fallback={null}>
            <BookmarkModal
              message={bookmarkMessage}
              onClose={() => setBookmarkMessage(null)}
              onSaved={(result) => {
                applySavedLocal(bookmarkMessage.id, result.saved, result.tag, result.note)
              }}
              onToast={toast}
            />
          </Suspense>
        )}
        {remindMessage && (
          <Suspense fallback={null}>
            <RemindModal
              message={remindMessage}
              onClose={() => setRemindMessage(null)}
              onCreated={(reminder) => {
                setRemindMessage(null)
                toast(
                  `Recordatorio creado para ${formatScheduleDate(reminder.remindAt)}.`,
                  'success',
                )
              }}
              onToast={toast}
            />
          </Suspense>
        )}
        {modal?.type === 'add-members' &&
          boot &&
          activeChannel &&
          (activeChannel.kind !== 'dm' || activeChannel.dmGroup) && (
            <AddMembersModal
              channel={activeChannel}
              members={boot.members}
              onClose={() => setModal(null)}
              onAdded={handleAddedMembers}
              onToast={toast}
            />
          )}

        {confirm && (
          <ConfirmDialog
            title={confirm.title}
            body={confirm.body}
            confirmLabel={confirm.confirmLabel}
            danger={confirm.danger}
            busy={confirmBusy}
            onCancel={() => {
              if (!confirmBusy) setConfirm(null)
            }}
            onConfirm={() => {
              void runConfirm()
            }}
          />
        )}

        {paletteOpen && boot && (
          <CommandPalette
            boot={boot}
            me={me}
            theme={resolvedTheme}
            density={appearance.density}
            notificationsEnabled={notifyEnabled}
            canManageAgents={canManageAgents}
            canManageWorkspace={canOpenAdmin}
            canCreateChannel={canCreateChannel}
            actions={paletteActions}
            onClose={() => setPaletteOpen(false)}
          />
        )}

        {me && inviteInfo && isInvitePath && (
          <JoinInviteModal
            info={inviteInfo}
            alreadyMember={alreadyInInvitedWorkspace}
            busy={inviteJoining}
            onClose={clearInviteState}
            onAccept={() => {
              void acceptInvite()
            }}
            onOpenExisting={() => {
              void openExistingInvitedWorkspace()
            }}
          />
        )}

        {callSession && me && (
          <Suspense
            fallback={
              <div className="call-lazy-fallback" role="status">
                <LoaderCircle size={16} className="spin" aria-hidden="true" />
                Abriendo llamada…
              </div>
            }
          >
            <CallRoom
              key={callSession.channelId}
              channelId={callSession.channelId}
              channelName={
                boot
                  ? ([...boot.channels, ...boot.dms].find(
                      (item) => item.id === callSession.channelId,
                    )?.name ?? callSession.channelName)
                  : callSession.channelName
              }
              channelKind={
                boot
                  ? ([...boot.channels, ...boot.dms].find(
                      (item) => item.id === callSession.channelId,
                    )?.kind ?? callSession.kind)
                  : callSession.kind
              }
              me={me}
              sendRealtime={sendRealtime}
              minimized={callMinimized}
              onMinimize={() => setCallMinimized(true)}
              onRestore={() => setCallMinimized(false)}
              onClose={() => {
                setCallSession(null)
                setCallMinimized(false)
              }}
            />
          </Suspense>
        )}

        <Toasts toasts={toasts} onDismiss={dismissToast} />
      </div>
    </EmojiProvider>
  )
}
