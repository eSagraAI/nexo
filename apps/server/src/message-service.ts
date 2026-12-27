import { randomUUID } from 'node:crypto'
import { MESSAGE_MAX_LENGTH, type Message } from '@nexo/shared'
import type { AgentManager } from './agents/manager.js'
import type { AutomationEngine } from './automations.js'
import { type Db, get, run, tx } from './db.js'
import { parseEmbedInput } from './embeds.js'
import { HttpError } from './errors.js'
import {
  canPostInForum,
  type ForumTopicRow,
  getTopicRowByMessageId,
  isForumModerator,
} from './forums.js'
import type { NotificationEngine } from './notifications.js'
import { requireChannelPermission } from './permissions.js'
import type { RealtimeHub } from './realtime.js'
import {
  type ChannelRow,
  type FileRow,
  type MessageRow,
  requireChannelMember,
  serializeMessage,
  type UserRow,
} from './store.js'

export interface CreateMessageInput {
  channelId: string
  user: UserRow
  content?: string
  clientMsgId?: string | null
  parentId?: string | null
  fileIds?: string[]
  quoteMessageId?: string | null
  embed?: { type?: unknown; id?: unknown } | null
  automation?: { ruleId: string; chain: string[] }
}

export interface CreateMessageResult {
  message: Message
  channel: ChannelRow
  forumTopic: ForumTopicRow | null
}

export function createMessage(
  db: Db,
  hub: RealtimeHub,
  agents: AgentManager,
  input: CreateMessageInput,
  automations?: AutomationEngine,
  notifications?: NotificationEngine,
): CreateMessageResult {
  const { channelId, user } = input
  const channel = requireChannelMember(db, channelId, user.id)
  if (channel.archived_at) {
    throw new HttpError(400, 'Este canal está archivado. Desarchívalo para escribir.')
  }
  if (channel.kind !== 'dm') {
    requireChannelPermission(
      db,
      channel,
      user.id,
      'write',
      'No tienes permiso para escribir en este canal.',
    )
    if (input.parentId) {
      requireChannelPermission(
        db,
        channel,
        user.id,
        'openThreads',
        'No tienes permiso para abrir hilos en este canal.',
      )
    }
  }
  const content = (input.content ?? '').trim()
  const fileIds = [...new Set(input.fileIds ?? [])]
  if (content.length > MESSAGE_MAX_LENGTH) {
    throw new HttpError(400, `El mensaje no puede superar ${MESSAGE_MAX_LENGTH} caracteres.`)
  }
  const embed = parseEmbedInput(db, input.embed, user.id)
  if (!content && fileIds.length === 0 && !embed) {
    throw new HttpError(400, 'Escribe un mensaje o adjunta un archivo.')
  }
  if (fileIds.length > 5) {
    throw new HttpError(400, 'Puedes adjuntar hasta 5 archivos por mensaje.')
  }
  const isForum = channel.channel_type === 'forum'
  if (isForum) {
    if (!input.parentId) {
      throw new HttpError(400, 'Para publicar en un foro, crea un tema nuevo.')
    }
    if (!canPostInForum(db, channel, user.id)) {
      throw new HttpError(403, 'Solo los moderadores pueden publicar en este foro.')
    }
  } else if (channel.post_permission === 'moderators' && !isForumModerator(db, channel, user.id)) {
    throw new HttpError(403, 'Solo los administradores del canal pueden escribir aquí.')
  }
  const clientMsgId = input.clientMsgId?.trim() || null
  if (clientMsgId) {
    const existing = get<MessageRow>(
      db,
      'SELECT * FROM messages WHERE channel_id = ? AND user_id = ? AND client_msg_id = ?',
      channelId,
      user.id,
      clientMsgId,
    )
    if (existing) {
      return { message: serializeMessage(db, existing, user.id), channel, forumTopic: null }
    }
  }

  const files: FileRow[] = []
  for (const fileId of fileIds) {
    const file = get<FileRow>(db, 'SELECT * FROM files WHERE id = ?', fileId)
    if (
      !file ||
      file.workspace_id !== channel.workspace_id ||
      file.uploader_id !== user.id ||
      file.message_id !== null
    ) {
      throw new HttpError(400, 'Algún archivo adjunto no está disponible.')
    }
    files.push(file)
  }

  let parentId: string | null = null
  if (input.parentId) {
    const parent = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', input.parentId)
    if (!parent || parent.channel_id !== channelId) {
      throw new HttpError(400, 'El mensaje original no está en este canal.')
    }
    if (parent.deleted_at) throw new HttpError(400, 'No puedes responder a un mensaje eliminado.')
    if (parent.parent_id) {
      const root = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', parent.parent_id)
      if (!root || root.deleted_at) {
        throw new HttpError(400, 'No puedes responder a un mensaje eliminado.')
      }
      parentId = root.id
    } else {
      parentId = parent.id
    }
  }

  let forumTopic: ForumTopicRow | null = null
  let quoteMessageId: string | null = null
  if (isForum && parentId) {
    const topic = getTopicRowByMessageId(db, parentId)
    if (!topic || topic.channel_id !== channelId) {
      throw new HttpError(400, 'El tema no existe en este foro.')
    }
    forumTopic = topic
    if (topic.state === 'closed') {
      throw new HttpError(403, 'Este tema está cerrado. Reábrelo para responder.')
    }
    if (input.quoteMessageId) {
      const quoted = get<{ message_id: string }>(
        db,
        `SELECT fm.message_id FROM forum_reply_meta fm
         JOIN messages m ON m.id = fm.message_id
         WHERE fm.message_id = ? AND fm.topic_id = ? AND m.deleted_at IS NULL`,
        input.quoteMessageId,
        topic.id,
      )
      if (!quoted) throw new HttpError(400, 'La respuesta citada no está en este tema.')
      quoteMessageId = input.quoteMessageId
    }
  }

  const messageId = randomUUID()
  const now = new Date().toISOString()
  tx(db, () => {
    const freshChannel = get<ChannelRow>(db, 'SELECT * FROM channels WHERE id = ?', channelId)
    if (!freshChannel) throw new HttpError(404, 'Canal no encontrado.')
    const seq = freshChannel.last_seq + 1
    run(db, 'UPDATE channels SET last_seq = ? WHERE id = ?', seq, channelId)
    run(
      db,
      `INSERT INTO messages
         (id, channel_id, workspace_id, user_id, parent_id, content, client_msg_id, seq, created_at, embed_type, embed_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      messageId,
      channelId,
      channel.workspace_id,
      user.id,
      parentId,
      content,
      clientMsgId,
      seq,
      now,
      embed?.embedType ?? null,
      embed?.embedId ?? null,
    )
    for (const file of files) {
      run(
        db,
        'UPDATE files SET message_id = ?, channel_id = ? WHERE id = ?',
        messageId,
        channelId,
        file.id,
      )
    }
    if (forumTopic) {
      run(
        db,
        'INSERT INTO forum_reply_meta (message_id, topic_id, quote_message_id, created_at) VALUES (?, ?, ?, ?)',
        messageId,
        forumTopic.id,
        quoteMessageId,
        now,
      )
      run(db, 'UPDATE forum_topics SET last_activity_at = ? WHERE id = ?', now, forumTopic.id)
      run(
        db,
        `INSERT OR IGNORE INTO forum_subscriptions (topic_id, user_id, mode, updated_at)
         VALUES (?, ?, 'subscribed', ?)`,
        forumTopic.id,
        user.id,
        now,
      )
    }
    run(
      db,
      `UPDATE channel_members SET last_read_seq = ?
       WHERE channel_id = ? AND user_id = ? AND last_read_seq < ?`,
      seq,
      channelId,
      user.id,
      seq,
    )
    // El borrador de quien escribe se limpia en cuanto el mensaje sale.
    run(
      db,
      'DELETE FROM drafts WHERE user_id = ? AND channel_id = ? AND thread_id = ?',
      user.id,
      channelId,
      parentId ?? '',
    )
  })

  const row = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', messageId)
  if (!row) throw new HttpError(500, 'No se pudo guardar el mensaje.')
  const message = serializeMessage(db, row, user.id)
  hub.emitToChannel(channelId, { type: 'message.created', message })
  if (forumTopic) hub.emitToChannel(channelId, { type: 'forum.refresh', channelId })
  if (notifications) {
    try {
      notifications.onMessageCreated({ channel, message: row, authorId: user.id })
    } catch {
      // Una notificación no debe bloquear el envío del mensaje.
    }
  }
  try {
    agents.onHumanMessage({ channel, message })
  } catch {
    // Los agentes no deben bloquear el envío del mensaje.
  }
  if (automations) {
    try {
      const chain = input.automation?.chain ?? []
      if (forumTopic) {
        automations.onForumReplyCreated({
          channel,
          topic: forumTopic,
          message,
          author: user,
          chain,
        })
      } else {
        automations.onMessageCreated({ channel, message, author: user, chain })
      }
    } catch {
      // Una automatización no debe bloquear el envío del mensaje.
    }
  }
  return { message, channel, forumTopic }
}
