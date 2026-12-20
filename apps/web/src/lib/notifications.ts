import {
  detectBroadcastMention,
  type NotificationBroadcast,
  type NotificationItem,
  type NotificationKind,
  type NotificationMode,
  type NotificationOverride,
  type NotificationOverrideMode,
  type NotificationPreferences,
  type NotificationSummaryResponse,
} from '@nexo/shared'

export type NotificationFilter = 'all' | 'mention' | 'thread' | 'other'

export interface NotificationGroup {
  key: string
  channelId: string | null
  items: NotificationItem[]
  latest: NotificationItem
  count: number
  unread: number
}

export const NOTIFICATION_FILTERS: Array<{ id: NotificationFilter; label: string }> = [
  { id: 'all', label: 'Todo' },
  { id: 'mention', label: 'Menciones' },
  { id: 'thread', label: 'Hilos' },
  { id: 'other', label: 'Lo demás' },
]

export const NOTIFICATION_KIND_LABEL: Record<NotificationKind, string> = {
  mention: 'Mención',
  thread: 'Hilo',
  keyword: 'Palabra clave',
  channel: 'Canal',
  dm: 'Mensaje directo',
}

export const NOTIFICATION_LEVEL_LABEL: Record<NotificationMode, string> = {
  all: 'Todo',
  mentions: 'Solo menciones y palabras clave',
  none: 'Nada',
}

export const NOTIFICATION_LEVEL_HINTS: Record<NotificationMode, string> = {
  all: 'Cada mensaje de tus canales y mensajes directos, salvo los silenciados.',
  mentions:
    'Menciones personales, @aquí, @canal, palabras clave, respuestas en tus hilos y mensajes directos.',
  none: 'No avisa de nada en este ámbito, tampoco de menciones ni palabras clave.',
}

export function filterNotifications(
  items: NotificationItem[],
  filter: NotificationFilter,
): NotificationItem[] {
  if (filter === 'all') return items
  if (filter === 'mention' || filter === 'thread') {
    return items.filter((item) => item.kind === filter)
  }
  return items.filter((item) => item.kind !== 'mention' && item.kind !== 'thread')
}

/** Agrupa avisos consecutivos del mismo canal; un canal distinto corta el grupo. */
export function groupNotifications(items: NotificationItem[]): NotificationGroup[] {
  const groups: NotificationGroup[] = []
  for (const item of items) {
    const channelId = item.channel?.id ?? null
    const last = groups[groups.length - 1]
    if (last && last.channelId === channelId && channelId !== null) {
      last.items.push(item)
      last.count += 1
      if (!item.read) last.unread += 1
    } else {
      groups.push({
        key: `${channelId ?? 'none'}-${item.id}`,
        channelId,
        items: [item],
        latest: item,
        count: 1,
        unread: item.read ? 0 : 1,
      })
    }
  }
  return groups
}

export function overrideModeForLevel(mode: NotificationMode): NotificationOverrideMode {
  return mode === 'none' ? 'muted' : mode
}

export function notificationModeFromOverride(mode: NotificationOverrideMode): NotificationMode {
  return mode === 'muted' ? 'none' : mode
}

/** Nivel efectivo de un canal: su ajuste propio o el del espacio. */
export function effectiveNotificationMode(
  workspaceMode: NotificationMode,
  overrides: readonly NotificationOverride[],
  channelId: string | null | undefined,
): NotificationMode {
  if (!channelId) return workspaceMode
  const override = overrides.find(
    (entry) => entry.scopeType === 'channel' && entry.scopeId === channelId,
  )
  return override ? notificationModeFromOverride(override.mode) : workspaceMode
}

/** Señales de mención de un mensaje para una persona (personal o @aquí/@canal). */
export function messageMentionSignals(
  content: string,
  viewerName: string,
): { mention: boolean; broadcast: NotificationBroadcast | null } {
  const first = viewerName.trim().split(/\s+/)[0]
  let personal = false
  if (first) {
    const escaped = first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    personal = new RegExp(`(?:^|[^\\p{L}\\p{N}_@])@${escaped}(?![\\p{L}\\p{N}_])`, 'iu').test(
      content,
    )
  }
  const broadcast = detectBroadcastMention(content)
  return { mention: personal || broadcast !== null, broadcast }
}

/** Decide si un mensaje debe avisar (o encender el punto de menciones) en un canal. */
export function messageShouldNotify(
  mode: NotificationMode,
  signals: { mention: boolean; keyword?: boolean; directMessage?: boolean },
): boolean {
  if (mode === 'none') return false
  if (mode === 'mentions') return signals.mention || Boolean(signals.keyword)
  return true
}

export interface ChannelUnreadState {
  unreadCount: number
  hasUnreadMentions: boolean
}

/** Calcula el estado local de no leídos y menciones al llegar un mensaje. */
export function applyIncomingUnread(
  state: ChannelUnreadState,
  input: {
    isNew: boolean
    self: boolean
    mutedAgent: boolean
    activeVisible: boolean
    mention: boolean
    mode: NotificationMode
  },
): ChannelUnreadState {
  if (input.activeVisible) return { unreadCount: 0, hasUnreadMentions: false }
  if (!input.isNew || input.self || input.mutedAgent) return state
  return {
    unreadCount: state.unreadCount + 1,
    hasUnreadMentions: state.hasUnreadMentions || (input.mode !== 'none' && input.mention),
  }
}

const WEEKDAY_BY_NAME: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
}
const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7]

export function isDndActive(dndUntil: string | null | undefined, now = new Date()): boolean {
  if (!dndUntil) return false
  const ts = Date.parse(dndUntil)
  return Number.isFinite(ts) && ts > now.getTime()
}

export function isQuietWindow(
  start: string,
  end: string,
  timezone: string,
  now = new Date(),
  days: readonly number[] = ALL_DAYS,
): boolean {
  const parse = (value: string): number | null => {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
    if (!match?.[1] || !match[2]) return null
    return Number(match[1]) * 60 + Number(match[2])
  }
  const startMinutes = parse(start)
  const endMinutes = parse(end)
  if (startMinutes === null || endMinutes === null || startMinutes === endMinutes) return false
  if (days.length === 0) return false
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now)
    const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0')
    const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0')
    const weekday = WEEKDAY_BY_NAME[parts.find((part) => part.type === 'weekday')?.value ?? '']
    if (!weekday) return false
    const current = hour * 60 + minute
    if (startMinutes < endMinutes) {
      return days.includes(weekday) && current >= startMinutes && current < endMinutes
    }
    const startDay = current < endMinutes ? (weekday === 1 ? 7 : weekday - 1) : weekday
    return days.includes(startDay) && (current >= startMinutes || current < endMinutes)
  } catch {
    return false
  }
}

/** Decide si una notificación del sistema debe mostrarse ahora. */
export function systemNotificationsAllowed(
  preferences: NotificationPreferences | null | undefined,
  now = new Date(),
): boolean {
  if (!preferences) return true
  if (isDndActive(preferences.dndUntil, now)) return false
  if (
    preferences.quietEnabled &&
    isQuietWindow(
      preferences.quietStart,
      preferences.quietEnd,
      preferences.timezone,
      now,
      preferences.quietDays,
    )
  ) {
    return false
  }
  return true
}

export function formatDndUntil(dndUntil: string | null | undefined): string {
  if (!dndUntil) return ''
  const date = new Date(dndUntil)
  if (!Number.isFinite(date.getTime())) return ''
  if (date.getUTCFullYear() > 9000) return 'hasta que lo desactives'
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  const time = date.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })
  if (sameDay) return `hasta las ${time}`
  const day = date.toLocaleDateString('es', { day: 'numeric', month: 'short' })
  return `hasta el ${day}, ${time}`
}

export function channelLabel(item: NotificationItem): string {
  if (!item.channel) return 'Nexo'
  return item.channel.kind === 'dm' ? item.channel.name : `#${item.channel.name}`
}

export function notificationSystemTitle(item: NotificationItem): string {
  const channel = channelLabel(item)
  if (item.channel?.kind === 'dm') return `${item.authorName} · mensaje directo`
  if (item.kind === 'mention') {
    if (item.broadcast === 'channel') return `${item.authorName} mencionó a @canal en ${channel}`
    if (item.broadcast === 'here') return `${item.authorName} mencionó a @aquí en ${channel}`
    return `${item.authorName} te mencionó en ${channel}`
  }
  if (item.kind === 'thread') return `${item.authorName} respondió en tu hilo de ${channel}`
  if (item.kind === 'keyword') {
    return `${item.authorName} escribió «${item.keyword ?? 'tu palabra clave'}» en ${channel}`
  }
  return `${channel} · ${item.authorName}`
}

export function notificationSystemBody(item: NotificationItem): string {
  const clean = item.snippet.replace(/\s+/g, ' ').trim()
  return clean.length > 140 ? `${clean.slice(0, 137)}…` : clean || 'Nuevo aviso'
}

export interface SystemNotificationPayload {
  title: string
  body: string
  tag: string
  channelId: string | null
  latest: NotificationItem
  items: NotificationItem[]
}

/** Resume un grupo de avisos de una conversación en una sola notificación del sistema. */
export function systemNotificationForGroup(
  items: readonly NotificationItem[],
): SystemNotificationPayload | null {
  const first = items[0]
  if (!first) return null
  const latest = items[items.length - 1] ?? first
  const channelId = latest.channel?.id ?? first.channel?.id ?? null
  const tag = `nexo-channel-${channelId ?? 'none'}`
  if (items.length === 1) {
    return {
      title: notificationSystemTitle(latest),
      body: notificationSystemBody(latest),
      tag,
      channelId,
      latest,
      items: [...items],
    }
  }
  const channel = channelLabel(latest)
  const title =
    latest.channel?.kind === 'dm'
      ? `${items.length} mensajes nuevos de ${channel}`
      : `${items.length} mensajes nuevos en ${channel}`
  const authors = [...new Set(items.map((item) => item.authorName).filter(Boolean))]
  const others = authors.filter((name) => name !== latest.authorName).length
  const prefix =
    authors.length <= 1
      ? `${latest.authorName}: `
      : others > 0
        ? `${latest.authorName} y ${others} más: `
        : `${latest.authorName}: `
  const body = `${prefix}${notificationSystemBody(latest)}`
  return { title, body, tag, channelId, latest, items: [...items] }
}

/** Elige el sonido del grupo: la mención manda sobre el resto de avisos. */
export function groupSoundKind(items: readonly NotificationItem[]): NotificationKind {
  const kinds = new Set(items.map((item) => item.kind))
  if (kinds.has('mention')) return 'mention'
  if (items.some((item) => item.channel?.kind === 'dm') || kinds.has('dm')) return 'dm'
  if (kinds.has('keyword')) return 'keyword'
  if (kinds.has('thread')) return 'thread'
  return 'channel'
}

type TimerHandle = ReturnType<typeof setTimeout>

export interface NotificationBatcher {
  push: (item: NotificationItem) => boolean
  flush: (key: string) => void
  flushAll: () => void
  clear: () => void
  pendingKeys: () => string[]
}

/**
 * Agrupa avisos por conversación con un pequeño retardo: varios mensajes seguidos
 * del mismo canal producen una sola notificación del sistema.
 */
export function createNotificationBatcher(options: {
  delayMs: number
  onFlush: (items: NotificationItem[]) => void
  setTimeoutFn?: (callback: () => void, delay: number) => TimerHandle
  clearTimeoutFn?: (handle: TimerHandle) => void
}): NotificationBatcher {
  const schedule = options.setTimeoutFn ?? ((callback, delay) => setTimeout(callback, delay))
  const cancel = options.clearTimeoutFn ?? ((handle) => clearTimeout(handle))
  const pending = new Map<string, { items: NotificationItem[]; timer: TimerHandle }>()

  const flushKey = (key: string) => {
    const entry = pending.get(key)
    if (!entry) return
    cancel(entry.timer)
    pending.delete(key)
    options.onFlush(entry.items)
  }

  return {
    push(item) {
      const key = item.channel?.id ?? `none:${item.id}`
      const existing = pending.get(key)
      if (existing) {
        existing.items.push(item)
        cancel(existing.timer)
        existing.timer = schedule(() => flushKey(key), options.delayMs)
      } else {
        const entry = {
          items: [item],
          timer: schedule(() => flushKey(key), options.delayMs),
        }
        pending.set(key, entry)
      }
      return true
    },
    flush(key) {
      flushKey(key)
    },
    flushAll() {
      for (const key of [...pending.keys()]) flushKey(key)
    },
    clear() {
      for (const entry of pending.values()) cancel(entry.timer)
      pending.clear()
    },
    pendingKeys() {
      return [...pending.keys()]
    },
  }
}

export function missedSummaryText(summary: NotificationSummaryResponse): string {
  const parts = summary.channels.slice(0, 3).map((channel) => {
    return `${channel.count} en «${channel.channelName}»`
  })
  const rest = summary.channels.length > 3 ? ` y ${summary.channels.length - 3} canales más` : ''
  const label = summary.total === 1 ? '1 aviso' : `${summary.total} avisos`
  return `Mientras no estabas: ${label} · ${parts.join(', ')}${rest}.`
}
