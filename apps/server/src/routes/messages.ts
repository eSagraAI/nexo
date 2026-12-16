import { randomUUID } from 'node:crypto'
import { EMOJI_CHOICES, MESSAGE_MAX_LENGTH, type ReactionGroup } from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { get, run, tx } from '../db.js'
import { HttpError } from '../errors.js'
import {
  canPostInForum,
  deleteForumTopic,
  type ForumTopicRow,
  getTopicRowByMessageId,
  logForumAudit,
} from '../forums.js'
import { type AppDeps, numericQuery, param, parseBody, requireUser } from '../http.js'
import {
  type ChannelRow,
  type FileRow,
  getMembership,
  getThread,
  listChannelMessages,
  listPinnedMessages,
  type MessageRow,
  requireChannelMember,
  serializeMessage,
  setMessagePinned,
  setMessageSaved,
} from '../store.js'

const sendMessageSchema = z.object({
  content: z
    .string()
    .max(MESSAGE_MAX_LENGTH, `El mensaje no puede superar ${MESSAGE_MAX_LENGTH} caracteres.`)
    .optional(),
  clientMsgId: z.string().trim().max(80).optional(),
  parentId: z.string().trim().max(80).nullable().optional(),
  fileIds: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
  quoteMessageId: z.string().trim().max(80).nullable().optional(),
})

const editMessageSchema = z.object({
  content: z.string().trim().min(1, 'El mensaje no puede estar vacío.').max(MESSAGE_MAX_LENGTH),
})

const reactionSchema = z.object({
  emoji: z.string().trim().min(1, 'Falta el emoji.').max(16),
})

const readSchema = z.object({
  seq: z.number().int().min(0),
})

const pinSchema = z.object({
  pinned: z.boolean().optional(),
})

const saveSchema = z.object({
  saved: z.boolean().optional(),
})

export function registerMessageRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, hub, agents } = deps

  app.post('/api/channels/:id/messages', async (request, reply) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    const channel = requireChannelMember(db, channelId, user.id)
    const input = parseBody(sendMessageSchema, request.body)
    const content = (input.content ?? '').trim()
    const fileIds = [...new Set(input.fileIds ?? [])]
    if (!content && fileIds.length === 0) {
      throw new HttpError(400, 'Escribe un mensaje o adjunta un archivo.')
    }
    if (fileIds.length > 5)
      throw new HttpError(400, 'Puedes adjuntar hasta 5 archivos por mensaje.')
    const isForum = channel.channel_type === 'forum'
    if (isForum) {
      if (!input.parentId) {
        throw new HttpError(400, 'Para publicar en un foro, crea un tema nuevo.')
      }
      if (!canPostInForum(db, channel, user.id)) {
        throw new HttpError(403, 'Solo los moderadores pueden publicar en este foro.')
      }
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
      if (existing) return serializeMessage(db, existing, user.id)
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
        `INSERT INTO messages (id, channel_id, workspace_id, user_id, parent_id, content, client_msg_id, seq, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        messageId,
        channelId,
        channel.workspace_id,
        user.id,
        parentId,
        content,
        clientMsgId,
        seq,
        now,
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
    })

    const row = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', messageId)
    if (!row) throw new HttpError(500, 'No se pudo guardar el mensaje.')
    const message = serializeMessage(db, row, user.id)
    hub.emitToChannel(channelId, { type: 'message.created', message })
    if (forumTopic) hub.emitToChannel(channelId, { type: 'forum.refresh', channelId })
    try {
      agents.onHumanMessage({ channel, message })
    } catch (error) {
      request.log.error(error)
    }
    reply.code(201)
    return message
  })

  app.get('/api/channels/:id/messages', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    requireChannelMember(db, channelId, user.id)
    const query = request.query as Record<string, unknown>
    const limit = numericQuery(query.limit)
    const beforeSeq = numericQuery(query.beforeSeq)
    const aroundSeq = numericQuery(query.aroundSeq)
    return listChannelMessages(db, channelId, user.id, { limit, beforeSeq, aroundSeq })
  })

  app.post('/api/channels/:id/read', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    const channel = requireChannelMember(db, channelId, user.id)
    const input = parseBody(readSchema, request.body)
    const nextRead = Math.min(Math.max(0, input.seq), channel.last_seq)
    run(
      db,
      `UPDATE channel_members
       SET last_read_seq = CASE WHEN last_read_seq < ? THEN ? ELSE last_read_seq END
       WHERE channel_id = ? AND user_id = ?`,
      nextRead,
      nextRead,
      channelId,
      user.id,
    )
    const row = get<{ last_read_seq: number }>(
      db,
      'SELECT last_read_seq FROM channel_members WHERE channel_id = ? AND user_id = ?',
      channelId,
      user.id,
    )
    return { lastReadSeq: row?.last_read_seq ?? nextRead }
  })

  app.get('/api/channels/:id/pinned', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    requireChannelMember(db, channelId, user.id)
    return listPinnedMessages(db, channelId, user.id)
  })

  app.post('/api/messages/:id/pin', async (request) => {
    const user = requireUser(request, db)
    const messageId = param(request, 'id')
    const input = parseBody(pinSchema, request.body ?? {})
    const result = setMessagePinned(db, messageId, user.id, input.pinned)
    hub.emitToChannel(result.channelId, {
      type: 'message.pinned',
      messageId,
      channelId: result.channelId,
      pinned: result.pinned,
      pinnedCount: result.pinnedCount,
    })
    return { pinned: result.pinned, pinnedCount: result.pinnedCount }
  })

  app.post('/api/messages/:id/save', async (request) => {
    const user = requireUser(request, db)
    const messageId = param(request, 'id')
    const input = parseBody(saveSchema, request.body ?? {})
    const result = setMessageSaved(db, messageId, user.id, input.saved)
    hub.emitToUsers([user.id], {
      type: 'message.saved',
      messageId,
      channelId: result.channelId,
      saved: result.saved,
    })
    return { saved: result.saved }
  })

  app.get('/api/messages/:id/thread', async (request) => {
    const user = requireUser(request, db)
    const messageId = param(request, 'id')
    return getThread(db, messageId, user.id)
  })

  app.patch('/api/messages/:id', async (request) => {
    const user = requireUser(request, db)
    const messageId = param(request, 'id')
    const row = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', messageId)
    if (!row) throw new HttpError(404, 'Mensaje no encontrado.')
    requireChannelMember(db, row.channel_id, user.id)
    if (row.user_id !== user.id) {
      throw new HttpError(403, 'Solo puedes editar tus propios mensajes.')
    }
    if (row.deleted_at) throw new HttpError(400, 'No puedes editar un mensaje eliminado.')
    const input = parseBody(editMessageSchema, request.body)
    const now = new Date().toISOString()
    run(
      db,
      'UPDATE messages SET content = ?, edited_at = ? WHERE id = ?',
      input.content,
      now,
      messageId,
    )
    const updated = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', messageId)
    if (!updated) throw new HttpError(404, 'Mensaje no encontrado.')
    const message = serializeMessage(db, updated, user.id)
    hub.emitToChannel(row.channel_id, { type: 'message.updated', message })
    return message
  })

  app.delete('/api/messages/:id', async (request) => {
    const user = requireUser(request, db)
    const messageId = param(request, 'id')
    const row = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', messageId)
    if (!row) throw new HttpError(404, 'Mensaje no encontrado.')
    const channel = requireChannelMember(db, row.channel_id, user.id)
    const rootTopic = getTopicRowByMessageId(db, messageId)
    if (rootTopic && rootTopic.channel_id === row.channel_id) {
      deleteForumTopic(db, rootTopic.id, user.id)
      hub.emitToChannel(row.channel_id, { type: 'forum.refresh', channelId: row.channel_id })
      return { ok: true }
    }
    const membership = getMembership(db, row.workspace_id, user.id)
    const canModerate = membership?.role === 'owner' || membership?.role === 'admin'
    if (row.user_id !== user.id && !canModerate) {
      throw new HttpError(403, 'No tienes permiso para eliminar este mensaje.')
    }
    const forumTopic =
      row.parent_id && channel.channel_type === 'forum'
        ? getTopicRowByMessageId(db, row.parent_id)
        : undefined
    if (!row.deleted_at) {
      const now = new Date().toISOString()
      tx(db, () => {
        run(db, "UPDATE messages SET content = '', deleted_at = ? WHERE id = ?", now, messageId)
        run(db, 'DELETE FROM reactions WHERE message_id = ?', messageId)
        if (forumTopic) {
          run(
            db,
            `UPDATE forum_topics
             SET accepted_reply_id = CASE WHEN accepted_reply_id = ? THEN NULL ELSE accepted_reply_id END,
                 pinned_reply_id = CASE WHEN pinned_reply_id = ? THEN NULL ELSE pinned_reply_id END,
                 state = CASE WHEN accepted_reply_id = ? AND state = 'resolved' THEN 'open' ELSE state END,
                 last_activity_at = COALESCE(
                   (SELECT MAX(created_at) FROM messages WHERE parent_id = forum_topics.message_id AND deleted_at IS NULL),
                   created_at
                 )
             WHERE id = ?`,
            messageId,
            messageId,
            messageId,
            forumTopic.id,
          )
          if (forumTopic.accepted_reply_id === messageId) {
            logForumAudit(db, {
              workspaceId: forumTopic.workspace_id,
              channelId: forumTopic.channel_id,
              topicId: forumTopic.id,
              actorId: user.id,
              type: 'topic.accepted',
              summary: `Solución retirada: se eliminó la respuesta en «${forumTopic.title}»`,
              data: { replyMessageId: messageId, accepted: false, reason: 'reply_deleted' },
            })
          }
        }
      })
      hub.emitToChannel(row.channel_id, {
        type: 'message.deleted',
        messageId,
        channelId: row.channel_id,
        parentId: row.parent_id,
      })
      if (forumTopic) {
        hub.emitToChannel(row.channel_id, { type: 'forum.refresh', channelId: row.channel_id })
      }
    }
    return { ok: true }
  })

  app.post('/api/messages/:id/reactions', async (request) => {
    const user = requireUser(request, db)
    const messageId = param(request, 'id')
    const input = parseBody(reactionSchema, request.body)
    if (!(EMOJI_CHOICES as readonly string[]).includes(input.emoji)) {
      throw new HttpError(400, 'Ese emoji no está disponible.')
    }
    const row = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', messageId)
    if (!row) throw new HttpError(404, 'Mensaje no encontrado.')
    requireChannelMember(db, row.channel_id, user.id)
    if (row.deleted_at) throw new HttpError(400, 'No puedes reaccionar a un mensaje eliminado.')

    const existing = get<{ emoji: string }>(
      db,
      'SELECT emoji FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
      messageId,
      user.id,
      input.emoji,
    )
    if (existing) {
      run(
        db,
        'DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
        messageId,
        user.id,
        input.emoji,
      )
    } else {
      run(
        db,
        'INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)',
        messageId,
        user.id,
        input.emoji,
        new Date().toISOString(),
      )
    }

    const reactions: ReactionGroup[] = serializeMessage(db, row, user.id).reactions
    hub.emitToChannel(row.channel_id, {
      type: 'message.reactions',
      messageId,
      channelId: row.channel_id,
      parentId: row.parent_id,
      reactions,
    })
    return { reactions }
  })
}
