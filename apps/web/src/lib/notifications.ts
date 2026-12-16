import type {
  NotificationItem,
  NotificationKind,
  NotificationPreferences,
  NotificationSummaryResponse,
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
): boolean {
  const parse = (value: string): number | null => {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
    if (!match?.[1] || !match[2]) return null
    return Number(match[1]) * 60 + Number(match[2])
  }
  const startMinutes = parse(start)
  const endMinutes = parse(end)
  if (startMinutes === null || endMinutes === null || startMinutes === endMinutes) return false
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now)
    const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0')
    const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0')
    const current = hour * 60 + minute
    if (startMinutes < endMinutes) return current >= startMinutes && current < endMinutes
    return current >= startMinutes || current < endMinutes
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
    isQuietWindow(preferences.quietStart, preferences.quietEnd, preferences.timezone, now)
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
  if (item.kind === 'mention') return `${item.authorName} te mencionó en ${channel}`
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

export function missedSummaryText(summary: NotificationSummaryResponse): string {
  const parts = summary.channels.slice(0, 3).map((channel) => {
    return `${channel.count} en «${channel.channelName}»`
  })
  const rest = summary.channels.length > 3 ? ` y ${summary.channels.length - 3} canales más` : ''
  const label = summary.total === 1 ? '1 aviso' : `${summary.total} avisos`
  return `Mientras no estabas: ${label} · ${parts.join(', ')}${rest}.`
}
