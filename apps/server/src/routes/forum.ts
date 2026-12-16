import { MESSAGE_MAX_LENGTH } from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { run } from '../db.js'
import { HttpError } from '../errors.js'
import {
  createForumTopic,
  deleteForumTopic,
  getForumAudit,
  getForumTopic,
  getTopicIdForMessage,
  listForumTopics,
  moveForumTopic,
  setForumPostPermission,
  setForumReplyAccepted,
  setForumReplyPinned,
  setForumSubscription,
  setForumTopicState,
  updateForumTopic,
} from '../forums.js'
import { type AppDeps, param, parseBody, requireUser } from '../http.js'
import {
  type ChannelRow,
  getChannelById,
  getChannelSummary,
  requireChannelMember,
} from '../store.js'

const createTopicSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Escribe un título para el tema.')
    .max(140, 'El título no puede superar 140 caracteres.'),
  content: z.string().max(MESSAGE_MAX_LENGTH).optional(),
  tags: z.array(z.string().trim().max(30)).max(10).optional(),
  fileIds: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
  clientMsgId: z.string().trim().max(80).optional(),
})

const updateTopicSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Escribe un título para el tema.')
    .max(140, 'El título no puede superar 140 caracteres.')
    .optional(),
  tags: z.array(z.string().trim().max(30)).max(10).optional(),
})

const listQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  tag: z.string().trim().max(24).optional(),
  state: z.enum(['open', 'resolved', 'closed']).optional(),
  authorId: z.string().trim().max(80).optional(),
  sort: z.enum(['activity', 'newest']).optional(),
})

const stateSchema = z.object({
  state: z.enum(['open', 'resolved', 'closed']),
})

const flagSchema = z.object({
  accepted: z.boolean().optional(),
  pinned: z.boolean().optional(),
})

const moveSchema = z.object({
  channelId: z.string().trim().min(1, 'Elige un foro de destino.'),
})

const subscriptionSchema = z.object({
  mode: z.enum(['subscribed', 'muted']),
})

const forumSettingsSchema = z.object({
  postPermission: z.enum(['everyone', 'moderators']),
})

export function registerForumRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, hub, agents, automations, notifications } = deps
  const refresh = (channelId: string): void => {
    hub.emitToChannel(channelId, { type: 'forum.refresh', channelId })
  }

  app.get('/api/channels/:id/forum/topics', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    const channel = requireChannelMember(db, channelId, user.id)
    const query = parseBody(listQuerySchema, request.query)
    return listForumTopics(db, channel, user.id, {
      q: query.q,
      tag: query.tag,
      state: query.state,
      authorId: query.authorId,
      sort: query.sort,
    })
  })

  app.post('/api/channels/:id/forum/topics', async (request, reply) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    const channel = requireChannelMember(db, channelId, user.id)
    const input = parseBody(createTopicSchema, request.body)
    const result = createForumTopic(
      db,
      channel,
      user.id,
      {
        title: input.title,
        content: input.content ?? '',
        tags: input.tags,
        fileIds: input.fileIds,
        clientMsgId: input.clientMsgId ?? null,
      },
      automations,
      notifications,
    )
    const freshChannel = getChannelById(db, channel.id) ?? channel
    refresh(channel.id)
    try {
      agents.onHumanMessage({ channel: freshChannel, message: result.message })
    } catch (error) {
      request.log.error(error)
    }
    reply.code(201)
    return result.detail
  })

  app.get('/api/channels/:id/forum/audit', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    return { entries: getForumAudit(db, channelId, user.id) }
  })

  app.patch('/api/channels/:id/forum', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    const input = parseBody(forumSettingsSchema, request.body)
    const updated = setForumPostPermission(db, channelId, user.id, input.postPermission)
    hub.emitToWorkspace(updated.workspace_id, { type: 'workspace.refresh' })
    refresh(updated.id)
    return getChannelSummary(db, channelId, user.id)
  })

  app.get('/api/forum/topics/by-message/:messageId', async (request) => {
    const user = requireUser(request, db)
    const messageId = param(request, 'messageId')
    const topic = getTopicIdForMessage(db, messageId)
    if (!topic) throw new HttpError(404, 'Tema no encontrado.')
    requireChannelMember(db, topic.channel_id, user.id)
    return { topicId: topic.id }
  })

  app.get('/api/forum/topics/:id', async (request) => {
    const user = requireUser(request, db)
    const topicId = param(request, 'id')
    return getForumTopic(db, topicId, user.id)
  })

  app.patch('/api/forum/topics/:id', async (request) => {
    const user = requireUser(request, db)
    const topicId = param(request, 'id')
    const input = parseBody(updateTopicSchema, request.body)
    const detail = updateForumTopic(db, topicId, user.id, input)
    refresh(detail.topic.channelId)
    return detail
  })

  app.patch('/api/forum/topics/:id/state', async (request) => {
    const user = requireUser(request, db)
    const topicId = param(request, 'id')
    const input = parseBody(stateSchema, request.body)
    const detail = setForumTopicState(db, topicId, user.id, input.state)
    refresh(detail.topic.channelId)
    return detail
  })

  app.post('/api/forum/topics/:id/replies/:messageId/accept', async (request) => {
    const user = requireUser(request, db)
    const topicId = param(request, 'id')
    const messageId = param(request, 'messageId')
    const input = parseBody(flagSchema, request.body ?? {})
    const detail = setForumReplyAccepted(db, topicId, messageId, user.id, input.accepted)
    refresh(detail.topic.channelId)
    return detail
  })

  app.post('/api/forum/topics/:id/replies/:messageId/pin', async (request) => {
    const user = requireUser(request, db)
    const topicId = param(request, 'id')
    const messageId = param(request, 'messageId')
    const input = parseBody(flagSchema, request.body ?? {})
    const detail = setForumReplyPinned(db, topicId, messageId, user.id, input.pinned)
    refresh(detail.topic.channelId)
    return detail
  })

  app.post('/api/forum/topics/:id/subscription', async (request) => {
    const user = requireUser(request, db)
    const topicId = param(request, 'id')
    const input = parseBody(subscriptionSchema, request.body)
    const detail = setForumSubscription(db, topicId, user.id, input.mode)
    hub.emitToUsers([user.id], { type: 'forum.refresh', channelId: detail.topic.channelId })
    return detail
  })

  app.post('/api/forum/topics/:id/move', async (request) => {
    const user = requireUser(request, db)
    const topicId = param(request, 'id')
    const input = parseBody(moveSchema, request.body)
    const result = moveForumTopic(db, topicId, input.channelId, user.id)
    refresh(result.source.id)
    refresh(result.destination.id)
    hub.emitToWorkspace(result.source.workspace_id, { type: 'workspace.refresh' })
    return result.detail
  })

  app.delete('/api/forum/topics/:id', async (request) => {
    const user = requireUser(request, db)
    const topicId = param(request, 'id')
    const result = deleteForumTopic(db, topicId, user.id)
    refresh(result.channel.id)
    return { ok: true }
  })
}

// Evita que el import de ChannelRow quede sin usar si cambia la firma de las rutas.
export type ForumChannelRow = ChannelRow
