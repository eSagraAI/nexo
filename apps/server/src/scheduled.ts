import { randomUUID } from 'node:crypto'
import {
  type ChannelKind,
  type ChannelRef,
  type ChannelType,
  MESSAGE_MAX_LENGTH,
  type Reminder,
  type ScheduledMessage,
} from '@nexo/shared'
import type { AgentManager } from './agents/manager.js'
import type { AutomationEngine } from './automations.js'
import { all, type Db, get, run } from './db.js'
import { parseEmbedInput } from './embeds.js'
import { HttpError } from './errors.js'
import { createMessage } from './message-service.js'
import type { NotificationEngine } from './notifications.js'
import type { RealtimeHub } from './realtime.js'
import { getUserById, requireChannelMember, type UserRow } from './store.js'

export interface ScheduledRow {
  id: string
  workspace_id: string
  channel_id: string
  user_id: string
  parent_id: string | null
  content: string
  embed_type: string | null
  embed_id: string | null
  scheduled_for: string
  status: 'pending' | 'sent' | 'cancelled' | 'failed'
  error: string | null
  sent_message_id: string | null
  created_at: string
  sent_at: string | null
  cancelled_at: string | null
}

export interface ReminderRow {
  id: string
  workspace_id: string
  channel_id: string
  message_id: string
  user_id: string
  remind_at: string
  status: 'pending' | 'sent' | 'cancelled'
  created_at: string
  sent_at: string | null
  cancelled_at: string | null
}

interface ChannelRow {
  id: string
  workspace_id: string
  name: string
  kind: ChannelKind
  channel_type: ChannelType
}

export function channelRef(db: Db, channelId: string, viewerId: string): ChannelRef {
  const channel = get<ChannelRow>(
    db,
    'SELECT id, workspace_id, name, kind, channel_type FROM channels WHERE id = ?',
    channelId,
  )
  if (!channel) {
    return { id: channelId, name: 'Canal', kind: 'public', channelType: 'chat', dmUserId: null }
  }
  if (channel.kind === 'dm') {
    const others = all<{ id: string; name: string }>(
      db,
      `SELECT u.id AS id, u.name AS name
       FROM channel_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.channel_id = ? AND cm.user_id != ?`,
      channelId,
      viewerId,
    )
    const other = others[0]
    return {
      id: channel.id,
      name: other?.name ?? channel.name,
      kind: channel.kind,
      channelType: channel.channel_type,
      dmUserId: others.length === 1 && other ? other.id : null,
    }
  }
  return {
    id: channel.id,
    name: channel.name,
    kind: channel.kind,
    channelType: channel.channel_type,
    dmUserId: null,
  }
}

export function serializeScheduled(db: Db, row: ScheduledRow): ScheduledMessage {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    channelId: row.channel_id,
    parentId: row.parent_id,
    content: row.content,
    embedType: row.embed_type === 'note' || row.embed_type === 'list' ? row.embed_type : null,
    embedId: row.embed_id,
    scheduledFor: row.scheduled_for,
    status: row.status,
    error: row.error,
    sentMessageId: row.sent_message_id,
    createdAt: row.created_at,
    sentAt: row.sent_at,
    cancelledAt: row.cancelled_at,
    channel: channelRef(db, row.channel_id, row.user_id),
  }
}

export function serializeReminder(db: Db, row: ReminderRow): Reminder {
  const message = get<{
    id: string
    content: string
    user_id: string
    parent_id: string | null
    seq: number
    deleted_at: string | null
  }>(
    db,
    'SELECT id, content, user_id, parent_id, seq, deleted_at FROM messages WHERE id = ?',
    row.message_id,
  )
  const author = message ? getUserById(db, message.user_id) : undefined
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    channelId: row.channel_id,
    messageId: row.message_id,
    remindAt: row.remind_at,
    status: row.status,
    createdAt: row.created_at,
    sentAt: row.sent_at,
    cancelledAt: row.cancelled_at,
    channel: channelRef(db, row.channel_id, row.user_id),
    message: message
      ? {
          id: message.id,
          content: message.deleted_at ? 'Mensaje eliminado' : message.content,
          authorName: author?.name ?? 'Alguien',
          parentId: message.parent_id,
          seq: message.seq,
        }
      : null,
  }
}

function parseFutureDate(raw: unknown, label: string): string {
  const value = typeof raw === 'string' ? raw.trim() : ''
  const date = new Date(value)
  if (!value || Number.isNaN(date.getTime())) {
    throw new HttpError(400, `${label} no tiene una fecha válida.`)
  }
  if (date.getTime() <= Date.now()) {
    throw new HttpError(400, `${label} debe estar en el futuro.`)
  }
  return date.toISOString()
}

export function listScheduled(db: Db, userId: string, workspaceId?: string): ScheduledMessage[] {
  const rows = workspaceId
    ? all<ScheduledRow>(
        db,
        `SELECT * FROM scheduled_messages
         WHERE user_id = ? AND workspace_id = ?
         ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, scheduled_for ASC, created_at DESC
         LIMIT 100`,
        userId,
        workspaceId,
      )
    : all<ScheduledRow>(
        db,
        `SELECT * FROM scheduled_messages
         WHERE user_id = ?
         ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, scheduled_for ASC, created_at DESC
         LIMIT 100`,
        userId,
      )
  return rows.map((row) => serializeScheduled(db, row))
}

export function createScheduled(
  db: Db,
  hub: RealtimeHub,
  userId: string,
  input: {
    channelId: string
    content?: string
    parentId?: string | null
    scheduledFor?: string
    embed?: { type?: unknown; id?: unknown } | null
  },
): ScheduledMessage {
  const channel = requireChannelMember(db, input.channelId, userId)
  const content = (input.content ?? '').trim()
  if (content.length > MESSAGE_MAX_LENGTH) {
    throw new HttpError(400, `El mensaje no puede superar ${MESSAGE_MAX_LENGTH} caracteres.`)
  }
  const embed = parseEmbedInput(db, input.embed, userId)
  if (!content && !embed) {
    throw new HttpError(400, 'Escribe un mensaje para programarlo.')
  }
  const scheduledFor = parseFutureDate(input.scheduledFor, 'La hora de envío')
  let parentId: string | null = null
  if (input.parentId) {
    const parent = get<{
      id: string
      channel_id: string
      parent_id: string | null
      deleted_at: string | null
    }>(
      db,
      'SELECT id, channel_id, parent_id, deleted_at FROM messages WHERE id = ?',
      input.parentId,
    )
    if (!parent || parent.channel_id !== channel.id) {
      throw new HttpError(400, 'El mensaje original no está en este canal.')
    }
    if (parent.deleted_at) throw new HttpError(400, 'No puedes responder a un mensaje eliminado.')
    parentId = parent.parent_id ?? parent.id
  }
  if (channel.channel_type === 'forum' && !parentId) {
    throw new HttpError(400, 'Para programar en un foro, abre un tema y prográmalo desde ahí.')
  }
  const id = randomUUID()
  const now = new Date().toISOString()
  run(
    db,
    `INSERT INTO scheduled_messages
       (id, workspace_id, channel_id, user_id, parent_id, content, embed_type, embed_id, scheduled_for, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    id,
    channel.workspace_id,
    channel.id,
    userId,
    parentId,
    content,
    embed?.embedType ?? null,
    embed?.embedId ?? null,
    scheduledFor,
    now,
  )
  const row = get<ScheduledRow>(db, 'SELECT * FROM scheduled_messages WHERE id = ?', id)
  if (!row) throw new HttpError(500, 'No se pudo programar el mensaje.')
  hub.emitToUsers([userId], { type: 'scheduled.refresh' })
  return serializeScheduled(db, row)
}

export function cancelScheduled(
  db: Db,
  hub: RealtimeHub,
  id: string,
  userId: string,
): ScheduledMessage {
  const row = get<ScheduledRow>(db, 'SELECT * FROM scheduled_messages WHERE id = ?', id)
  if (!row || row.user_id !== userId) throw new HttpError(404, 'Mensaje programado no encontrado.')
  if (row.status !== 'pending') {
    throw new HttpError(400, 'Solo se pueden cancelar mensajes programados pendientes.')
  }
  const now = new Date().toISOString()
  run(
    db,
    "UPDATE scheduled_messages SET status = 'cancelled', cancelled_at = ? WHERE id = ?",
    now,
    id,
  )
  const updated = get<ScheduledRow>(db, 'SELECT * FROM scheduled_messages WHERE id = ?', id)
  if (!updated) throw new HttpError(500, 'No se pudo cancelar el mensaje programado.')
  hub.emitToUsers([userId], { type: 'scheduled.refresh' })
  return serializeScheduled(db, updated)
}

export function listReminders(db: Db, userId: string, workspaceId?: string): Reminder[] {
  const rows = workspaceId
    ? all<ReminderRow>(
        db,
        `SELECT * FROM reminders
         WHERE user_id = ? AND workspace_id = ?
         ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, remind_at ASC, created_at DESC
         LIMIT 100`,
        userId,
        workspaceId,
      )
    : all<ReminderRow>(
        db,
        `SELECT * FROM reminders
         WHERE user_id = ?
         ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, remind_at ASC, created_at DESC
         LIMIT 100`,
        userId,
      )
  return rows.map((row) => serializeReminder(db, row))
}

export function createReminder(
  db: Db,
  hub: RealtimeHub,
  userId: string,
  input: { messageId: string; remindAt?: string },
): Reminder {
  const message = get<{
    id: string
    channel_id: string
    workspace_id: string
    deleted_at: string | null
  }>(
    db,
    'SELECT id, channel_id, workspace_id, deleted_at FROM messages WHERE id = ?',
    input.messageId,
  )
  if (!message) throw new HttpError(404, 'Mensaje no encontrado.')
  requireChannelMember(db, message.channel_id, userId)
  if (message.deleted_at) throw new HttpError(400, 'No puedes recordar un mensaje eliminado.')
  const remindAt = parseFutureDate(input.remindAt, 'El recordatorio')
  const id = randomUUID()
  const now = new Date().toISOString()
  run(
    db,
    `INSERT INTO reminders (id, workspace_id, channel_id, message_id, user_id, remind_at, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
    id,
    message.workspace_id,
    message.channel_id,
    message.id,
    userId,
    remindAt,
    now,
  )
  const row = get<ReminderRow>(db, 'SELECT * FROM reminders WHERE id = ?', id)
  if (!row) throw new HttpError(500, 'No se pudo crear el recordatorio.')
  hub.emitToUsers([userId], { type: 'scheduled.refresh' })
  return serializeReminder(db, row)
}

export function cancelReminder(db: Db, hub: RealtimeHub, id: string, userId: string): Reminder {
  const row = get<ReminderRow>(db, 'SELECT * FROM reminders WHERE id = ?', id)
  if (!row || row.user_id !== userId) throw new HttpError(404, 'Recordatorio no encontrado.')
  if (row.status !== 'pending') {
    throw new HttpError(400, 'Solo se pueden cancelar recordatorios pendientes.')
  }
  const now = new Date().toISOString()
  run(db, "UPDATE reminders SET status = 'cancelled', cancelled_at = ? WHERE id = ?", now, id)
  const updated = get<ReminderRow>(db, 'SELECT * FROM reminders WHERE id = ?', id)
  if (!updated) throw new HttpError(500, 'No se pudo cancelar el recordatorio.')
  hub.emitToUsers([userId], { type: 'scheduled.refresh' })
  return serializeReminder(db, updated)
}

export interface SchedulerResult {
  sentScheduled: number
  sentReminders: number
}

export function runSchedulerTick(
  db: Db,
  hub: RealtimeHub,
  agents: AgentManager,
  now: Date = new Date(),
  automations?: AutomationEngine,
  notifications?: NotificationEngine,
): SchedulerResult {
  const nowIso = now.toISOString()
  let sentScheduled = 0
  let sentReminders = 0

  const dueScheduled = all<ScheduledRow>(
    db,
    `SELECT * FROM scheduled_messages
     WHERE status = 'pending' AND scheduled_for <= ?
     ORDER BY scheduled_for ASC LIMIT 50`,
    nowIso,
  )
  for (const row of dueScheduled) {
    const user = getUserById(db, row.user_id)
    if (!user) {
      run(
        db,
        "UPDATE scheduled_messages SET status = 'failed', error = ?, sent_at = ? WHERE id = ?",
        'El autor ya no existe.',
        nowIso,
        row.id,
      )
      continue
    }
    try {
      const embed =
        row.embed_type && row.embed_id ? { type: row.embed_type, id: row.embed_id } : null
      const { message } = createMessage(
        db,
        hub,
        agents,
        {
          channelId: row.channel_id,
          user: user as UserRow,
          content: row.content,
          parentId: row.parent_id,
          embed,
        },
        automations,
        notifications,
      )
      run(
        db,
        "UPDATE scheduled_messages SET status = 'sent', sent_message_id = ?, sent_at = ?, error = NULL WHERE id = ?",
        message.id,
        nowIso,
        row.id,
      )
      sentScheduled += 1
    } catch (error) {
      const message = error instanceof HttpError ? error.message : 'No se pudo enviar el mensaje.'
      run(
        db,
        "UPDATE scheduled_messages SET status = 'failed', error = ?, sent_at = ? WHERE id = ?",
        message.slice(0, 300),
        nowIso,
        row.id,
      )
    }
    hub.emitToUsers([row.user_id], { type: 'scheduled.refresh' })
  }

  const dueReminders = all<ReminderRow>(
    db,
    `SELECT * FROM reminders
     WHERE status = 'pending' AND remind_at <= ?
     ORDER BY remind_at ASC LIMIT 50`,
    nowIso,
  )
  for (const row of dueReminders) {
    run(db, "UPDATE reminders SET status = 'sent', sent_at = ? WHERE id = ?", nowIso, row.id)
    const updated = get<ReminderRow>(db, 'SELECT * FROM reminders WHERE id = ?', row.id)
    if (!updated) continue
    hub.emitToUsers([row.user_id], {
      type: 'reminder.due',
      reminder: serializeReminder(db, updated),
    })
    hub.emitToUsers([row.user_id], { type: 'scheduled.refresh' })
    sentReminders += 1
  }

  return { sentScheduled, sentReminders }
}

export function startScheduler(
  db: Db,
  hub: RealtimeHub,
  agents: AgentManager,
  intervalMs: number,
  automations?: AutomationEngine,
  notifications?: NotificationEngine,
): () => void {
  let running = false
  const tick = () => {
    if (running) return
    running = true
    try {
      runSchedulerTick(db, hub, agents, new Date(), automations, notifications)
    } catch {
      // Un fallo puntual del planificador no debe tumbar el servidor.
    } finally {
      running = false
    }
  }
  const timer = setInterval(tick, Math.max(50, intervalMs))
  timer.unref?.()
  return () => clearInterval(timer)
}
