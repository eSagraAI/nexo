import {
  EMOJI_CHOICES,
  MESSAGE_MAX_LENGTH,
  type ReactionGroup,
  SAVED_NOTE_MAX_LENGTH,
  SAVED_TAG_MAX_LENGTH,
} from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { get, run, tx } from '../db.js'
import { HttpError } from '../errors.js'
import { deleteForumTopic, getTopicRowByMessageId, logForumAudit } from '../forums.js'
import { type AppDeps, numericQuery, param, parseBody, requireUser } from '../http.js'
import { createMessage } from '../message-service.js'
import { isWorkspaceModerator, requireChannelPermission } from '../permissions.js'
import {
  getMessageDetail,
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
  embed: z
    .object({
      type: z.enum(['note', 'list']),
      id: z.string().trim().min(1).max(80),
    })
    .nullable()
    .optional(),
})

const editMessageSchema = z.object({
  content: z.string().trim().min(1, 'El mensaje no puede estar vacío.').max(MESSAGE_MAX_LENGTH),
})

const reactionSchema = z.object({
  emoji: z.string().trim().min(1, 'Falta el emoji.').max(40),
})

const readSchema = z.object({
  seq: z.number().int().min(0),
})

const pinSchema = z.object({
  pinned: z.boolean().optional(),
})

const saveSchema = z.object({
  saved: z.boolean().optional(),
  tag: z
    .string()
    .trim()
    .max(SAVED_TAG_MAX_LENGTH, `La etiqueta puede tener hasta ${SAVED_TAG_MAX_LENGTH} caracteres.`)
    .optional(),
  note: z
    .string()
    .trim()
    .max(SAVED_NOTE_MAX_LENGTH, `La nota puede tener hasta ${SAVED_NOTE_MAX_LENGTH} caracteres.`)
    .optional(),
})

export function registerMessageRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, hub, agents, automations, notifications } = deps

  app.post('/api/channels/:id/messages', async (request, reply) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    const input = parseBody(sendMessageSchema, request.body)
    const { message } = createMessage(
      db,
      hub,
      agents,
      {
        channelId,
        user,
        content: input.content,
        clientMsgId: input.clientMsgId,
        parentId: input.parentId,
        fileIds: input.fileIds,
        quoteMessageId: input.quoteMessageId,
        embed: input.embed,
      },
      automations,
      notifications,
    )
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
    const result = setMessageSaved(db, messageId, user.id, input)
    hub.emitToUsers([user.id], {
      type: 'message.saved',
      messageId,
      channelId: result.channelId,
      saved: result.saved,
      tag: result.tag,
      note: result.note,
    })
    return { saved: result.saved, tag: result.tag, note: result.note }
  })

  app.get('/api/messages/:id', async (request) => {
    const user = requireUser(request, db)
    const messageId = param(request, 'id')
    return getMessageDetail(db, messageId, user.id)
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
    const canModerate = isWorkspaceModerator(db, channel, user.id)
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
    const row = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', messageId)
    if (!row) throw new HttpError(404, 'Mensaje no encontrado.')
    const channel = requireChannelMember(db, row.channel_id, user.id)
    if (channel.archived_at) {
      throw new HttpError(400, 'Este canal está archivado. Desarchívalo para reaccionar.')
    }
    if (channel.kind !== 'dm') {
      requireChannelPermission(
        db,
        channel,
        user.id,
        'react',
        'No tienes permiso para reaccionar en este canal.',
      )
    }
    if (row.deleted_at) throw new HttpError(400, 'No puedes reaccionar a un mensaje eliminado.')
    let emoji = input.emoji
    if (emoji.startsWith(':') && emoji.endsWith(':') && emoji.length > 2) {
      const name = emoji.slice(1, -1).toLowerCase()
      const custom = get<{ name: string }>(
        db,
        'SELECT name FROM custom_emojis WHERE workspace_id = ? AND normalized = ?',
        row.workspace_id,
        name,
      )
      if (!custom) throw new HttpError(400, 'Ese emoji no está disponible.')
      emoji = `:${custom.name}:`
    } else if (!(EMOJI_CHOICES as readonly string[]).includes(emoji)) {
      throw new HttpError(400, 'Ese emoji no está disponible.')
    }

    const existing = get<{ emoji: string }>(
      db,
      'SELECT emoji FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
      messageId,
      user.id,
      emoji,
    )
    if (existing) {
      run(
        db,
        'DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
        messageId,
        user.id,
        emoji,
      )
    } else {
      run(
        db,
        'INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)',
        messageId,
        user.id,
        emoji,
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
