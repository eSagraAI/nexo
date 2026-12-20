import { randomUUID } from 'node:crypto'
import {
  type ActivityChannel,
  type DndResponse,
  detectBroadcastMention,
  NOTIFICATION_KEYWORD_MAX_LENGTH,
  NOTIFICATION_KEYWORDS_MAX,
  type NotificationBroadcast,
  type NotificationCounts,
  type NotificationItem,
  type NotificationKind,
  type NotificationMode,
  type NotificationOverrideMode,
  type NotificationPreferences,
  type NotificationScopeType,
  type NotificationSummaryChannel,
  type NotificationSummaryResponse,
  type NotificationsOverviewResponse,
  type QuietDay,
  type UserSummary,
} from '@nexo/shared'
import { all, type Db, get, run, tx } from './db.js'
import { HttpError } from './errors.js'
import type { RealtimeHub } from './realtime.js'
import {
  type ChannelRow,
  getChannelById,
  getUserById,
  isChannelMember,
  type MessageRow,
  messageMentionsUser,
  requireWorkspaceMember,
  serializeMessage,
  toActivityChannel,
  toUser,
  toUserSummary,
  type UserRow,
} from './store.js'

export const DND_INDEFINITE = '9999-12-31T23:59:59.999Z'
const SUMMARY_LIMIT = 200
const ALL_QUIET_DAYS: QuietDay[] = [1, 2, 3, 4, 5, 6, 7]
/** Hora local a la que termina el silencio «hasta mañana». */
export const DND_TOMORROW_HOUR = 8
const WEEKDAY_BY_NAME: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
}

interface PreferenceRow {
  workspace_id: string
  user_id: string
  mode: NotificationMode
  quiet_enabled: number
  quiet_start: string
  quiet_end: string
  quiet_days: string
  timezone: string
  sound_enabled: number
  muted_agents: string
  updated_at: string
}

interface NotificationRow {
  id: string
  workspace_id: string
  user_id: string
  channel_id: string | null
  message_id: string | null
  parent_id: string | null
  topic_id: string | null
  kind: NotificationKind
  author_id: string | null
  author_name: string
  channel_name: string
  snippet: string
  keyword: string | null
  broadcast: NotificationBroadcast | null
  seq: number
  created_at: string
  read_at: string | null
}

interface OverrideRow {
  scope_type: NotificationScopeType
  scope_id: string
  mode: NotificationOverrideMode
}

export interface NotificationEngineOptions {
  now?: () => Date
}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

export function normalizeNotificationText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/\s+/g, ' ')
    .trim()
}

export function keywordMatches(content: string, keyword: string): boolean {
  const needle = normalizeNotificationText(keyword)
  if (!needle) return false
  const haystack = normalizeNotificationText(content)
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')
  try {
    return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, 'u').test(haystack)
  } catch {
    return false
  }
}

export function decideNotificationKind(
  mode: NotificationMode | NotificationOverrideMode,
  signals: {
    mention: boolean
    threadReply: boolean
    keyword: boolean
    directMessage: boolean
  },
): NotificationKind | null {
  if (mode === 'none' || mode === 'muted') return null
  if (signals.mention) return 'mention'
  if (signals.threadReply) return 'thread'
  if (signals.keyword) return 'keyword'
  if (signals.directMessage) return signals.keyword ? 'keyword' : 'dm'
  if (mode === 'mentions') return null
  return 'channel'
}

function parseClock(value: string): number | null {
  const match = TIME_PATTERN.exec(value.trim())
  if (!match?.[1] || !match[2]) return null
  return Number(match[1]) * 60 + Number(match[2])
}

export function isQuietTimeAt(
  start: string,
  end: string,
  timezone: string,
  now: Date,
  days: readonly number[] = ALL_QUIET_DAYS,
): boolean {
  const startMinutes = parseClock(start)
  const endMinutes = parseClock(end)
  if (startMinutes === null || endMinutes === null || startMinutes === endMinutes) return false
  if (days.length === 0) return false
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now)
  } catch {
    return false
  }
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0')
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0')
  const weekday = WEEKDAY_BY_NAME[parts.find((part) => part.type === 'weekday')?.value ?? '']
  if (!weekday) return false
  const current = hour * 60 + minute
  if (startMinutes < endMinutes) {
    return days.includes(weekday) && current >= startMinutes && current < endMinutes
  }
  // Una ventana que cruza medianoche pertenece al día en que empezó.
  const startDay = current < endMinutes ? (weekday === 1 ? 7 : weekday - 1) : weekday
  return days.includes(startDay) && (current >= startMinutes || current < endMinutes)
}

export function isDndActive(until: string | null | undefined, now: Date): boolean {
  if (!until) return false
  const ts = Date.parse(until)
  if (!Number.isFinite(ts)) return false
  return ts > now.getTime()
}

function validTimezone(raw: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: raw }).format(new Date())
    return true
  } catch {
    return false
  }
}

export function normalizeQuietDays(raw: unknown): QuietDay[] {
  let values: unknown[]
  if (Array.isArray(raw)) values = raw
  else if (typeof raw === 'string') values = raw.split(',')
  else return [...ALL_QUIET_DAYS]
  const cleaned = new Set<QuietDay>()
  for (const value of values) {
    const day = typeof value === 'string' && value.trim() === '' ? Number.NaN : Number(value)
    if (Number.isInteger(day) && day >= 1 && day <= 7) cleaned.add(day as QuietDay)
  }
  return [...cleaned].sort((left, right) => left - right)
}

export function serializeQuietDays(days: readonly QuietDay[]): string {
  return normalizeQuietDays(days).join(',')
}

function parseMutedAgents(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return [...new Set(raw.filter((value): value is string => typeof value === 'string'))]
  }
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return [...new Set(parsed.filter((value): value is string => typeof value === 'string'))]
  } catch {
    return []
  }
}

function zonedParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? '0')
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour'),
    minute: pick('minute'),
    second: pick('second'),
  }
}

function zonedDateTimeToUtc(
  timezone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date {
  const target = Date.UTC(year, month - 1, day, hour, minute)
  let timestamp = target
  for (let index = 0; index < 3; index += 1) {
    const parts = zonedParts(new Date(timestamp), timezone)
    const asIfUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    )
    timestamp += target - asIfUtc
  }
  return new Date(timestamp)
}

/** Calcula las 08:00 locales del día siguiente en la zona horaria indicada. */
export function tomorrowMorning(now: Date, timezone: string): Date {
  const local = zonedParts(now, timezone)
  const next = new Date(Date.UTC(local.year, local.month - 1, local.day + 1))
  return zonedDateTimeToUtc(
    timezone,
    next.getUTCFullYear(),
    next.getUTCMonth() + 1,
    next.getUTCDate(),
    DND_TOMORROW_HOUR,
    0,
  )
}

function defaultPreferenceRow(workspaceId: string, userId: string): PreferenceRow {
  return {
    workspace_id: workspaceId,
    user_id: userId,
    mode: 'mentions',
    quiet_enabled: 0,
    quiet_start: '22:00',
    quiet_end: '08:00',
    quiet_days: serializeQuietDays(ALL_QUIET_DAYS),
    timezone: 'UTC',
    sound_enabled: 1,
    muted_agents: '[]',
    updated_at: new Date(0).toISOString(),
  }
}

function preferenceRow(db: Db, workspaceId: string, userId: string): PreferenceRow {
  return (
    get<PreferenceRow>(
      db,
      'SELECT * FROM notification_preferences WHERE workspace_id = ? AND user_id = ?',
      workspaceId,
      userId,
    ) ?? defaultPreferenceRow(workspaceId, userId)
  )
}

function preferencesFor(
  db: Db,
  workspaceId: string,
  user: UserRow,
  now: Date,
): NotificationPreferences {
  const row = preferenceRow(db, workspaceId, user.id)
  const dndUntil = isDndActive(user.dnd_until, now) ? user.dnd_until : null
  const quietDays = normalizeQuietDays(row.quiet_days)
  const quietActive =
    row.quiet_enabled === 1 &&
    isQuietTimeAt(row.quiet_start, row.quiet_end, row.timezone, now, quietDays)
  return {
    mode: row.mode,
    quietEnabled: row.quiet_enabled === 1,
    quietStart: row.quiet_start,
    quietEnd: row.quiet_end,
    quietDays,
    timezone: row.timezone,
    soundEnabled: row.sound_enabled !== 0,
    mutedAgentIds: parseMutedAgents(row.muted_agents),
    dndUntil,
    dndActive: dndUntil !== null,
    quietActive,
  }
}

function serializeNotification(db: Db, row: NotificationRow): NotificationItem {
  const channelRow = row.channel_id ? getChannelById(db, row.channel_id) : undefined
  let channel: ActivityChannel | null = null
  if (channelRow) {
    channel = toActivityChannel(db, channelRow, row.user_id)
  } else if (row.channel_id) {
    const author = row.author_id ? getUserById(db, row.author_id) : undefined
    channel = {
      id: row.channel_id,
      name: row.channel_name || (author?.name ?? 'Canal'),
      kind: 'public',
      channelType: 'chat',
      dmUserId: null,
    }
  }
  const messageRow = row.message_id
    ? get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', row.message_id)
    : undefined
  const message =
    messageRow && !messageRow.deleted_at ? serializeMessage(db, messageRow, row.user_id) : null
  return {
    id: row.id,
    kind: row.kind,
    channel,
    message,
    messageId: row.message_id,
    parentId: row.parent_id,
    seq: row.seq,
    authorName: row.author_name,
    snippet: row.snippet,
    keyword: row.keyword,
    broadcast: row.broadcast ?? null,
    createdAt: row.created_at,
    read: row.read_at !== null,
  }
}

function cleanSnippet(content: string): string {
  const clean = content.replace(/\s+/g, ' ').trim()
  return clean.length > 180 ? `${clean.slice(0, 177)}…` : clean
}

function notificationCounts(db: Db, workspaceId: string, userId: string): NotificationCounts {
  const row = get<{
    total: number
    mentions: number | null
    threads: number | null
    other: number | null
    unread: number | null
  }>(
    db,
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN kind = 'mention' THEN 1 ELSE 0 END) AS mentions,
            SUM(CASE WHEN kind = 'thread' THEN 1 ELSE 0 END) AS threads,
            SUM(CASE WHEN kind NOT IN ('mention', 'thread') THEN 1 ELSE 0 END) AS other,
            SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END) AS unread
     FROM notifications WHERE workspace_id = ? AND user_id = ?`,
    workspaceId,
    userId,
  )
  return {
    all: row?.total ?? 0,
    mentions: row?.mentions ?? 0,
    threads: row?.threads ?? 0,
    other: row?.other ?? 0,
    unread: row?.unread ?? 0,
  }
}

function threadParticipation(db: Db, message: MessageRow, userId: string): boolean {
  if (!message.parent_id) return false
  const root = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', message.parent_id)
  if (!root) return false
  if (root.user_id === userId) return true
  return Boolean(
    get<{ present: number }>(
      db,
      `SELECT 1 AS present FROM messages
       WHERE parent_id = ? AND user_id = ? AND deleted_at IS NULL AND id != ? LIMIT 1`,
      root.id,
      userId,
      message.id,
    ),
  )
}

function topicIdForMessage(db: Db, message: MessageRow): string | null {
  const direct = get<{ topic_id: string }>(
    db,
    'SELECT topic_id FROM forum_reply_meta WHERE message_id = ?',
    message.id,
  )
  if (direct?.topic_id) return direct.topic_id
  const root = message.parent_id ? message.parent_id : message.id
  const topic = get<{ id: string }>(db, 'SELECT id FROM forum_topics WHERE message_id = ?', root)
  return topic?.id ?? null
}

function overrideFor(
  db: Db,
  workspaceId: string,
  userId: string,
  channelId: string,
  topicId: string | null,
): OverrideRow | undefined {
  if (topicId) {
    const topic = get<OverrideRow>(
      db,
      `SELECT scope_type, scope_id, mode FROM notification_overrides
       WHERE workspace_id = ? AND user_id = ? AND scope_type = 'topic' AND scope_id = ?`,
      workspaceId,
      userId,
      topicId,
    )
    if (topic) return topic
  }
  return get<OverrideRow>(
    db,
    `SELECT scope_type, scope_id, mode FROM notification_overrides
     WHERE workspace_id = ? AND user_id = ? AND scope_type = 'channel' AND scope_id = ?`,
    workspaceId,
    userId,
    channelId,
  )
}

function keywordsOf(db: Db, workspaceId: string, userId: string): string[] {
  return all<{ text: string }>(
    db,
    `SELECT text FROM notification_keywords
     WHERE workspace_id = ? AND user_id = ? ORDER BY created_at ASC, rowid ASC`,
    workspaceId,
    userId,
  ).map((row) => row.text)
}

export class NotificationEngine {
  private readonly db: Db
  private readonly hub: RealtimeHub
  private readonly now: () => Date

  constructor(db: Db, hub: RealtimeHub, options: NotificationEngineOptions = {}) {
    this.db = db
    this.hub = hub
    this.now = options.now ?? (() => new Date())
  }

  /** Evalúa un mensaje recién creado y reparte avisos entre sus destinatarios. */
  onMessageCreated(input: {
    channel: ChannelRow
    message: MessageRow & { id: string; parent_id: string | null; content: string; seq: number }
    authorId: string
  }): void {
    const { channel, message, authorId } = input
    const now = this.now()
    const nowIso = now.toISOString()
    const author = getUserById(this.db, authorId)
    const authorName = author?.name ?? 'Alguien'
    const topicId = topicIdForMessage(this.db, message)
    const directMessage = channel.kind === 'dm'
    const recipients = all<UserRow>(
      this.db,
      `SELECT u.* FROM channel_members cm
       JOIN users u ON u.id = cm.user_id
       JOIN workspace_members wm ON wm.workspace_id = ? AND wm.user_id = u.id
       WHERE cm.channel_id = ? AND cm.user_id != ? AND u.is_agent = 0`,
      channel.workspace_id,
      channel.id,
      authorId,
    )
    const broadcast = detectBroadcastMention(message.content)
    for (const recipient of recipients) {
      const prefs = preferencesFor(this.db, channel.workspace_id, recipient, now)
      if (prefs.mutedAgentIds.includes(authorId)) continue
      const override = overrideFor(this.db, channel.workspace_id, recipient.id, channel.id, topicId)
      const mode = override?.mode ?? prefs.mode
      const keywords = keywordsOf(this.db, channel.workspace_id, recipient.id)
      const matchedKeyword =
        keywords.find((keyword) => keywordMatches(message.content, keyword)) ?? null
      const mention = broadcast !== null || messageMentionsUser(message.content, recipient.name)
      const threadReply = threadParticipation(this.db, message, recipient.id)
      const kind = decideNotificationKind(mode, {
        mention,
        threadReply,
        keyword: matchedKeyword !== null,
        directMessage,
      })
      if (!kind) continue
      const channelName = directMessage ? authorName : channel.name
      const snippet =
        cleanSnippet(message.content) ||
        (directMessage ? 'Nuevo mensaje directo' : 'Archivo adjunto')
      const id = randomUUID()
      run(
        this.db,
        `INSERT INTO notifications
           (id, workspace_id, user_id, channel_id, message_id, parent_id, topic_id, kind,
            author_id, author_name, channel_name, snippet, keyword, broadcast, seq, created_at, read_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        id,
        channel.workspace_id,
        recipient.id,
        channel.id,
        message.id,
        message.parent_id,
        topicId,
        kind,
        authorId,
        authorName,
        channelName,
        snippet,
        kind === 'keyword' ? matchedKeyword : null,
        kind === 'mention' ? broadcast : null,
        message.seq,
        nowIso,
      )
      const row = get<NotificationRow>(this.db, 'SELECT * FROM notifications WHERE id = ?', id)
      if (!row) continue
      const system = !prefs.dndActive && !prefs.quietActive
      this.hub.emitToUsers([recipient.id], {
        type: 'notification.created',
        notification: serializeNotification(this.db, row),
        system,
      })
    }
  }

  overview(workspaceId: string, userId: string): NotificationsOverviewResponse {
    requireWorkspaceMember(this.db, workspaceId, userId)
    const user = requireUserRow(this.db, userId)
    const now = this.now()
    const preferences = preferencesFor(this.db, workspaceId, user, now)
    const keywords = keywordsOf(this.db, workspaceId, userId)
    const overrides = all<OverrideRow>(
      this.db,
      `SELECT scope_type, scope_id, mode FROM notification_overrides
       WHERE workspace_id = ? AND user_id = ? ORDER BY scope_type, scope_id`,
      workspaceId,
      userId,
    ).map((row) => ({
      scopeType: row.scope_type,
      scopeId: row.scope_id,
      mode: row.mode,
    }))
    const rows = all<NotificationRow>(
      this.db,
      `SELECT * FROM notifications
       WHERE workspace_id = ? AND user_id = ?
       ORDER BY created_at DESC, rowid DESC LIMIT 100`,
      workspaceId,
      userId,
    )
    return {
      preferences,
      keywords,
      overrides,
      notifications: rows.map((row) => serializeNotification(this.db, row)),
      counts: notificationCounts(this.db, workspaceId, userId),
      serverTime: now.toISOString(),
    }
  }

  summary(workspaceId: string, userId: string, sinceRaw: string): NotificationSummaryResponse {
    requireWorkspaceMember(this.db, workspaceId, userId)
    const sinceMs = Date.parse(sinceRaw)
    if (!Number.isFinite(sinceMs)) throw new HttpError(400, 'La fecha de inicio no es válida.')
    const since = new Date(sinceMs).toISOString()
    const now = this.now()
    const user = requireUserRow(this.db, userId)
    const prefs = preferencesFor(this.db, workspaceId, user, now)
    const rows = all<NotificationRow>(
      this.db,
      `SELECT * FROM notifications
       WHERE workspace_id = ? AND user_id = ? AND created_at > ? AND read_at IS NULL
       ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      workspaceId,
      userId,
      since,
      SUMMARY_LIMIT,
    )
    const byChannel = new Map<string, NotificationSummaryChannel>()
    const kinds = { mentions: 0, threads: 0, other: 0 }
    for (const row of rows) {
      if (row.kind === 'mention') kinds.mentions += 1
      else if (row.kind === 'thread') kinds.threads += 1
      else kinds.other += 1
      const key = row.channel_id ?? row.channel_name
      const existing = byChannel.get(key)
      if (existing) {
        existing.count += 1
        existing.unread += 1
        if (row.created_at > existing.latestAt) {
          existing.latestAt = row.created_at
          existing.latestSnippet = row.snippet
        }
      } else {
        byChannel.set(key, {
          channelId: row.channel_id,
          channelName: row.channel_name || 'Canal',
          count: 1,
          unread: 1,
          latestSnippet: row.snippet,
          latestAt: row.created_at,
        })
      }
    }
    const channels = [...byChannel.values()]
      .sort((left, right) => right.latestAt.localeCompare(left.latestAt))
      .slice(0, 8)
    return {
      since,
      total: rows.length,
      unread: rows.length,
      kinds,
      channels,
      systemAllowed: !prefs.dndActive && !prefs.quietActive,
    }
  }

  updatePreferences(
    workspaceId: string,
    userId: string,
    input: {
      mode?: NotificationMode
      quietEnabled?: boolean
      quietStart?: string
      quietEnd?: string
      quietDays?: number[]
      timezone?: string
      soundEnabled?: boolean
      mutedAgentIds?: string[]
    },
  ): NotificationsOverviewResponse {
    requireWorkspaceMember(this.db, workspaceId, userId)
    const current = preferenceRow(this.db, workspaceId, userId)
    const mode = input.mode ?? current.mode
    if (mode !== 'all' && mode !== 'mentions' && mode !== 'none') {
      throw new HttpError(400, 'Elige un modo de notificaciones válido.')
    }
    const quietEnabled = input.quietEnabled ?? current.quiet_enabled === 1
    const quietStart = (input.quietStart ?? current.quiet_start).trim()
    const quietEnd = (input.quietEnd ?? current.quiet_end).trim()
    if (parseClock(quietStart) === null || parseClock(quietEnd) === null) {
      throw new HttpError(400, 'Escribe las horas de silencio con formato HH:MM.')
    }
    if (quietStart === quietEnd) {
      throw new HttpError(400, 'La hora de inicio y la de fin del silencio deben ser distintas.')
    }
    let quietDays: QuietDay[]
    if (input.quietDays === undefined) {
      quietDays = normalizeQuietDays(current.quiet_days)
    } else {
      if (
        !Array.isArray(input.quietDays) ||
        input.quietDays.some((day) => !Number.isInteger(day) || day < 1 || day > 7)
      ) {
        throw new HttpError(400, 'Los días de silencio deben estar entre el lunes y el domingo.')
      }
      quietDays = normalizeQuietDays(input.quietDays)
      if (quietDays.length === 0) {
        throw new HttpError(400, 'Elige al menos un día para el horario de silencio.')
      }
    }
    const timezone = (input.timezone ?? current.timezone).trim() || 'UTC'
    if (timezone.length > 80 || !validTimezone(timezone)) {
      throw new HttpError(400, 'La zona horaria no es válida.')
    }
    const soundEnabled = input.soundEnabled ?? current.sound_enabled !== 0
    let mutedAgentIds = parseMutedAgents(current.muted_agents)
    if (input.mutedAgentIds !== undefined) {
      if (!Array.isArray(input.mutedAgentIds)) {
        throw new HttpError(400, 'Envía una lista de agentes silenciados.')
      }
      if (input.mutedAgentIds.length > 100) {
        throw new HttpError(400, 'Puedes silenciar hasta 100 agentes.')
      }
      const cleaned: string[] = []
      for (const agentId of input.mutedAgentIds) {
        if (typeof agentId !== 'string' || !agentId.trim() || agentId.length > 100) {
          throw new HttpError(400, 'Cada agente silenciado debe ser un identificador válido.')
        }
        if (cleaned.includes(agentId)) continue
        const agent = get<{ id: string }>(
          this.db,
          `SELECT u.id FROM users u
           JOIN workspace_members wm ON wm.user_id = u.id AND wm.workspace_id = ?
           WHERE u.id = ? AND u.is_agent = 1`,
          workspaceId,
          agentId,
        )
        if (!agent) throw new HttpError(400, 'Ese agente no pertenece al espacio.')
        cleaned.push(agentId)
      }
      mutedAgentIds = cleaned
    }
    const nowIso = this.now().toISOString()
    run(
      this.db,
      `INSERT INTO notification_preferences
         (workspace_id, user_id, mode, quiet_enabled, quiet_start, quiet_end, quiet_days,
          timezone, sound_enabled, muted_agents, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, user_id) DO UPDATE SET
         mode = excluded.mode,
         quiet_enabled = excluded.quiet_enabled,
         quiet_start = excluded.quiet_start,
         quiet_end = excluded.quiet_end,
         quiet_days = excluded.quiet_days,
         timezone = excluded.timezone,
         sound_enabled = excluded.sound_enabled,
         muted_agents = excluded.muted_agents,
         updated_at = excluded.updated_at`,
      workspaceId,
      userId,
      mode,
      quietEnabled ? 1 : 0,
      quietStart,
      quietEnd,
      serializeQuietDays(quietDays),
      timezone,
      soundEnabled ? 1 : 0,
      JSON.stringify(mutedAgentIds),
      nowIso,
    )
    this.hub.emitToUsers([userId], { type: 'notifications.refresh' })
    return this.overview(workspaceId, userId)
  }

  setKeywords(
    workspaceId: string,
    userId: string,
    rawKeywords: string[],
  ): NotificationsOverviewResponse {
    requireWorkspaceMember(this.db, workspaceId, userId)
    if (!Array.isArray(rawKeywords)) throw new HttpError(400, 'Envía una lista de palabras clave.')
    const cleaned: Array<{ text: string; normalized: string }> = []
    const seen = new Set<string>()
    for (const raw of rawKeywords) {
      if (typeof raw !== 'string') throw new HttpError(400, 'Cada palabra clave debe ser texto.')
      const text = raw.trim().replace(/\s+/g, ' ')
      if (!text) continue
      if (text.length > NOTIFICATION_KEYWORD_MAX_LENGTH) {
        throw new HttpError(
          400,
          `Cada palabra clave puede tener hasta ${NOTIFICATION_KEYWORD_MAX_LENGTH} caracteres.`,
        )
      }
      const normalized = normalizeNotificationText(text)
      if (!normalized || seen.has(normalized)) continue
      seen.add(normalized)
      cleaned.push({ text, normalized })
    }
    if (cleaned.length > NOTIFICATION_KEYWORDS_MAX) {
      throw new HttpError(400, `Puedes guardar hasta ${NOTIFICATION_KEYWORDS_MAX} palabras clave.`)
    }
    const nowIso = this.now().toISOString()
    tx(this.db, () => {
      run(
        this.db,
        'DELETE FROM notification_keywords WHERE workspace_id = ? AND user_id = ?',
        workspaceId,
        userId,
      )
      for (const keyword of cleaned) {
        run(
          this.db,
          `INSERT INTO notification_keywords (id, workspace_id, user_id, text, normalized, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          randomUUID(),
          workspaceId,
          userId,
          keyword.text,
          keyword.normalized,
          nowIso,
        )
      }
    })
    this.hub.emitToUsers([userId], { type: 'notifications.refresh' })
    return this.overview(workspaceId, userId)
  }

  setOverride(
    workspaceId: string,
    userId: string,
    input: {
      scopeType: NotificationScopeType
      scopeId: string
      mode: NotificationOverrideMode | null
    },
  ): NotificationsOverviewResponse {
    requireWorkspaceMember(this.db, workspaceId, userId)
    const { scopeType, scopeId, mode } = input
    if (scopeType !== 'channel' && scopeType !== 'topic') {
      throw new HttpError(400, 'El ámbito de la regla no es válido.')
    }
    if (!scopeId || scopeId.length > 100) throw new HttpError(400, 'Falta el canal o el tema.')
    if (scopeType === 'channel') {
      const channel = getChannelById(this.db, scopeId)
      if (
        !channel ||
        channel.workspace_id !== workspaceId ||
        !isChannelMember(this.db, scopeId, userId)
      ) {
        throw new HttpError(404, 'Canal no encontrado o sin acceso.')
      }
    } else {
      const topic = get<{ id: string; workspace_id: string; channel_id: string }>(
        this.db,
        'SELECT id, workspace_id, channel_id FROM forum_topics WHERE id = ?',
        scopeId,
      )
      if (
        !topic ||
        topic.workspace_id !== workspaceId ||
        !isChannelMember(this.db, topic.channel_id, userId)
      ) {
        throw new HttpError(404, 'Tema no encontrado o sin acceso.')
      }
    }
    if (mode !== null && mode !== 'all' && mode !== 'mentions' && mode !== 'muted') {
      throw new HttpError(400, 'Elige un ajuste de notificaciones válido.')
    }
    if (mode === null) {
      run(
        this.db,
        `DELETE FROM notification_overrides
         WHERE workspace_id = ? AND user_id = ? AND scope_type = ? AND scope_id = ?`,
        workspaceId,
        userId,
        scopeType,
        scopeId,
      )
    } else {
      run(
        this.db,
        `INSERT INTO notification_overrides
           (workspace_id, user_id, scope_type, scope_id, mode, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id, user_id, scope_type, scope_id) DO UPDATE SET
           mode = excluded.mode, updated_at = excluded.updated_at`,
        workspaceId,
        userId,
        scopeType,
        scopeId,
        mode,
        this.now().toISOString(),
      )
    }
    this.hub.emitToUsers([userId], { type: 'notifications.refresh' })
    return this.overview(workspaceId, userId)
  }

  markRead(
    workspaceId: string,
    userId: string,
    notificationId: string,
    read: boolean,
  ): NotificationItem {
    requireWorkspaceMember(this.db, workspaceId, userId)
    const row = get<NotificationRow>(
      this.db,
      'SELECT * FROM notifications WHERE id = ? AND workspace_id = ? AND user_id = ?',
      notificationId,
      workspaceId,
      userId,
    )
    if (!row) throw new HttpError(404, 'Notificación no encontrada.')
    run(
      this.db,
      'UPDATE notifications SET read_at = ? WHERE id = ?',
      read ? this.now().toISOString() : null,
      notificationId,
    )
    this.hub.emitToUsers([userId], { type: 'notifications.refresh' })
    const updated = get<NotificationRow>(
      this.db,
      'SELECT * FROM notifications WHERE id = ?',
      notificationId,
    )
    if (!updated) throw new HttpError(404, 'Notificación no encontrada.')
    return serializeNotification(this.db, updated)
  }

  markAllRead(workspaceId: string, userId: string): { updated: number } {
    requireWorkspaceMember(this.db, workspaceId, userId)
    const nowIso = this.now().toISOString()
    const result = run(
      this.db,
      `UPDATE notifications SET read_at = ?
       WHERE workspace_id = ? AND user_id = ? AND read_at IS NULL`,
      nowIso,
      workspaceId,
      userId,
    )
    this.hub.emitToUsers([userId], { type: 'notifications.refresh' })
    return { updated: Number(result.changes ?? 0) }
  }

  setDnd(
    userId: string,
    input: {
      enabled: boolean
      minutes?: number | null
      until?: 'tomorrow' | null
      timezone?: string
    },
  ): DndResponse {
    requireUserRow(this.db, userId)
    const now = this.now()
    let until: string | null = null
    if (input.enabled) {
      if (input.until === 'tomorrow') {
        const preferred = get<{ timezone: string }>(
          this.db,
          'SELECT timezone FROM notification_preferences WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1',
          userId,
        )?.timezone
        const timezone = (input.timezone ?? preferred ?? 'UTC').trim() || 'UTC'
        if (timezone.length > 80 || !validTimezone(timezone)) {
          throw new HttpError(400, 'La zona horaria no es válida.')
        }
        until = tomorrowMorning(now, timezone).toISOString()
      } else if (input.minutes !== undefined && input.minutes !== null) {
        if (!Number.isFinite(input.minutes) || input.minutes < 1 || input.minutes > 10080) {
          throw new HttpError(400, 'La duración de No molestar debe estar entre 1 minuto y 7 días.')
        }
        until = new Date(now.getTime() + Math.round(input.minutes) * 60_000).toISOString()
      } else {
        until = DND_INDEFINITE
      }
    }
    run(this.db, 'UPDATE users SET dnd_until = ? WHERE id = ?', until, userId)
    const updated = getUserById(this.db, userId)
    if (!updated) throw new HttpError(404, 'Usuario no encontrado.')
    const summary: UserSummary = toUserSummary(updated)
    const workspaceRows = all<{ workspace_id: string }>(
      this.db,
      'SELECT workspace_id FROM workspace_members WHERE user_id = ?',
      userId,
    )
    for (const row of workspaceRows) {
      this.hub.emitToWorkspace(row.workspace_id, { type: 'member.updated', user: summary })
    }
    this.hub.emitToUsers([userId], { type: 'notifications.refresh' })
    return { user: toUser(updated), dndUntil: isDndActive(until, now) ? until : null }
  }
}

function requireUserRow(db: Db, userId: string): UserRow {
  const user = getUserById(db, userId)
  if (!user) throw new HttpError(404, 'Usuario no encontrado.')
  return user
}
