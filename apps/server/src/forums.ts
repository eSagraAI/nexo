import { randomUUID } from 'node:crypto'
import type {
  ForumAuditEntry,
  ForumAuditType,
  ForumPostPermission,
  ForumQuote,
  ForumReply,
  ForumSort,
  ForumSubscriptionMode,
  ForumTopicDetailResponse,
  ForumTopicState,
  ForumTopicSummary,
  ForumTopicsResponse,
  Message,
} from '@nexo/shared'
import type { AutomationEngine } from './automations.js'
import { all, type Db, get, run, tx } from './db.js'
import { HttpError } from './errors.js'
import type { NotificationEngine } from './notifications.js'
import { isWorkspaceModerator, requireChannelPermission } from './permissions.js'
import {
  type ChannelRow,
  type FileRow,
  getChannelById,
  getUserById,
  type MessageRow,
  requireChannelMember,
  serializeMessage,
  serializeMessages,
  toUserSummary,
} from './store.js'

export interface ForumTopicRow {
  id: string
  channel_id: string
  workspace_id: string
  message_id: string
  title: string
  state: ForumTopicState
  tags: string
  accepted_reply_id: string | null
  pinned_reply_id: string | null
  created_by: string
  created_at: string
  last_activity_at: string
}

export interface ForumTopicFilters {
  tag?: string
  state?: ForumTopicState
  authorId?: string
  q?: string
  sort?: ForumSort
}

function parseTags(raw: string): string[] {
  try {
    const value = JSON.parse(raw)
    return Array.isArray(value) ? value.filter((tag): tag is string => typeof tag === 'string') : []
  } catch {
    return []
  }
}

export function normalizeTags(input: string[] | undefined): string[] {
  if (!input) return []
  const seen = new Set<string>()
  const tags: string[] = []
  for (const raw of input) {
    const tag = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim()
    if (!tag) continue
    if (tag.length > 24) throw new HttpError(400, 'Cada etiqueta puede tener hasta 24 caracteres.')
    const key = tag.toLocaleLowerCase('es')
    if (seen.has(key)) continue
    seen.add(key)
    tags.push(tag)
  }
  if (tags.length > 5) throw new HttpError(400, 'Puedes usar hasta 5 etiquetas por tema.')
  return tags
}

export function isForumModerator(db: Db, channel: ChannelRow, userId: string): boolean {
  return isWorkspaceModerator(db, channel, userId)
}

export function canPostInForum(db: Db, channel: ChannelRow, userId: string): boolean {
  if (channel.channel_type !== 'forum') return false
  if (channel.post_permission !== 'moderators') return true
  return isForumModerator(db, channel, userId)
}

export function logForumAudit(
  db: Db,
  input: {
    workspaceId: string
    channelId: string | null
    topicId: string | null
    actorId: string
    type: ForumAuditType
    summary: string
    data?: Record<string, unknown>
  },
): void {
  run(
    db,
    `INSERT INTO forum_audit (id, workspace_id, channel_id, topic_id, actor_id, type, summary, data, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    randomUUID(),
    input.workspaceId,
    input.channelId,
    input.topicId,
    input.actorId,
    input.type,
    input.summary,
    input.data ? JSON.stringify(input.data) : null,
    new Date().toISOString(),
  )
}

export function getForumAudit(
  db: Db,
  channelId: string,
  viewerId: string,
  limit = 60,
): ForumAuditEntry[] {
  requireChannelMember(db, channelId, viewerId)
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100)
  const rows = all<{
    id: string
    workspace_id: string
    channel_id: string | null
    topic_id: string | null
    actor_id: string
    actor_name: string
    type: ForumAuditType
    summary: string
    data: string | null
    created_at: string
  }>(
    db,
    `SELECT au.*, u.name AS actor_name FROM forum_audit au
     JOIN users u ON u.id = au.actor_id
     WHERE au.channel_id = ?
     ORDER BY au.created_at DESC, au.rowid DESC
     LIMIT ?`,
    channelId,
    safeLimit,
  )
  return rows.map((row) => {
    let data: Record<string, unknown> | null = null
    if (row.data) {
      try {
        data = JSON.parse(row.data) as Record<string, unknown>
      } catch {
        data = null
      }
    }
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      channelId: row.channel_id,
      topicId: row.topic_id,
      actorId: row.actor_id,
      actorName: row.actor_name,
      type: row.type,
      summary: row.summary,
      data,
      createdAt: row.created_at,
    }
  })
}

export function getForumTopicRow(db: Db, topicId: string): ForumTopicRow | undefined {
  return get<ForumTopicRow>(db, 'SELECT * FROM forum_topics WHERE id = ?', topicId)
}

export function getTopicRowByMessageId(db: Db, messageId: string): ForumTopicRow | undefined {
  return get<ForumTopicRow>(db, 'SELECT * FROM forum_topics WHERE message_id = ?', messageId)
}

export function getTopicIdForMessage(db: Db, messageId: string): ForumTopicRow | undefined {
  const reply = get<{ topic_id: string }>(
    db,
    'SELECT topic_id FROM forum_reply_meta WHERE message_id = ?',
    messageId,
  )
  if (reply) return getForumTopicRow(db, reply.topic_id)
  return getTopicRowByMessageId(db, messageId)
}

export function serializeForumTopic(
  db: Db,
  row: ForumTopicRow,
  viewerId: string,
): ForumTopicSummary {
  const author = getUserById(db, row.created_by)
  if (!author) throw new HttpError(500, 'No se encontró el autor del tema.')
  const root = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', row.message_id)
  const replyCount =
    get<{ count: number }>(
      db,
      'SELECT COUNT(*) AS count FROM messages WHERE parent_id = ? AND deleted_at IS NULL',
      row.message_id,
    )?.count ?? 0
  const subscriptionRow = get<{ mode: ForumSubscriptionMode }>(
    db,
    'SELECT mode FROM forum_subscriptions WHERE topic_id = ? AND user_id = ?',
    row.id,
    viewerId,
  )
  const clean = (root?.content ?? '').replace(/\s+/g, ' ').trim()
  const excerpt = clean ? clean.slice(0, 180) : root && !root.deleted_at ? 'Archivo adjunto' : ''
  return {
    id: row.id,
    channelId: row.channel_id,
    workspaceId: row.workspace_id,
    messageId: row.message_id,
    title: row.title,
    state: row.state,
    tags: parseTags(row.tags),
    author: toUserSummary(author),
    createdAt: row.created_at,
    lastActivityAt: row.last_activity_at,
    replyCount,
    acceptedReplyId: row.accepted_reply_id,
    pinnedReplyId: row.pinned_reply_id,
    excerpt,
    subscription: subscriptionRow?.mode ?? null,
  }
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`)
}

export function listForumTopics(
  db: Db,
  channel: ChannelRow,
  viewerId: string,
  filters: ForumTopicFilters = {},
): ForumTopicsResponse {
  requireChannelMember(db, channel.id, viewerId)
  if (channel.channel_type !== 'forum') throw new HttpError(400, 'Este canal no es un foro.')
  const clauses = ['t.channel_id = ?', 't.workspace_id = ?']
  const params: Array<string | number> = [channel.id, channel.workspace_id]
  if (filters.state) {
    clauses.push('t.state = ?')
    params.push(filters.state)
  }
  if (filters.authorId) {
    clauses.push('t.created_by = ?')
    params.push(filters.authorId)
  }
  if (filters.tag) {
    clauses.push('EXISTS (SELECT 1 FROM json_each(t.tags) j WHERE lower(j.value) = lower(?))')
    params.push(filters.tag)
  }
  const query = filters.q?.trim()
  if (query) {
    const like = `%${escapeLike(query)}%`
    clauses.push(
      `(t.title LIKE ? ESCAPE '\\' OR t.tags LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM messages m WHERE m.id = t.message_id AND m.deleted_at IS NULL AND m.content LIKE ? ESCAPE '\\')
        OR EXISTS (SELECT 1 FROM messages r WHERE r.parent_id = t.message_id AND r.deleted_at IS NULL AND r.content LIKE ? ESCAPE '\\'))`,
    )
    params.push(like, like, like, like)
  }
  const order =
    filters.sort === 'newest'
      ? 't.created_at DESC, t.rowid DESC'
      : 't.last_activity_at DESC, t.created_at DESC'
  const rows = all<ForumTopicRow>(
    db,
    `SELECT t.* FROM forum_topics t
     WHERE ${clauses.join(' AND ')}
     ORDER BY ${order}
     LIMIT 200`,
    ...params,
  )
  // Etiquetas disponibles del foro completo, para que los filtros no cambien al filtrar.
  const allTagRows = all<{ tags: string }>(
    db,
    'SELECT tags FROM forum_topics WHERE channel_id = ?',
    channel.id,
  )
  const tagMap = new Map<string, string>()
  for (const row of allTagRows) {
    for (const tag of parseTags(row.tags)) {
      const key = tag.toLocaleLowerCase('es')
      if (!tagMap.has(key)) tagMap.set(key, tag)
    }
  }
  const tags = [...tagMap.values()].sort((left, right) => left.localeCompare(right, 'es'))
  return {
    topics: rows.map((row) => serializeForumTopic(db, row, viewerId)),
    tags,
    total: rows.length,
  }
}

function buildQuote(
  db: Db,
  quoteId: string,
  cache: Map<string, ForumQuote | null>,
): ForumQuote | null {
  if (cache.has(quoteId)) return cache.get(quoteId) ?? null
  const row = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', quoteId)
  if (!row || row.deleted_at) {
    cache.set(quoteId, null)
    return null
  }
  const author = getUserById(db, row.user_id)
  const clean = row.content.replace(/\s+/g, ' ').trim()
  const quote: ForumQuote = {
    messageId: row.id,
    authorName: author?.name ?? 'Alguien',
    content: clean.slice(0, 220) || 'Archivo adjunto',
  }
  cache.set(quoteId, quote)
  return quote
}

export function getForumTopic(db: Db, topicId: string, viewerId: string): ForumTopicDetailResponse {
  const row = getForumTopicRow(db, topicId)
  if (!row) throw new HttpError(404, 'Tema no encontrado.')
  const channel = requireChannelMember(db, row.channel_id, viewerId)
  if (channel.channel_type !== 'forum') throw new HttpError(404, 'Tema no encontrado.')
  const postRow = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', row.message_id)
  if (!postRow) throw new HttpError(404, 'Tema no encontrado.')
  const post = serializeMessage(db, postRow, viewerId)
  const replyRows = all<MessageRow & { quote_message_id: string | null }>(
    db,
    `SELECT m.*, fm.quote_message_id AS quote_message_id
     FROM forum_reply_meta fm
     JOIN messages m ON m.id = fm.message_id
     WHERE fm.topic_id = ? AND m.deleted_at IS NULL
     ORDER BY m.seq ASC`,
    row.id,
  )
  const messages = serializeMessages(db, replyRows, viewerId)
  const quoteCache = new Map<string, ForumQuote | null>()
  const replies: ForumReply[] = messages.map((message, index) => {
    const meta = replyRows[index]
    const quote = meta?.quote_message_id ? buildQuote(db, meta.quote_message_id, quoteCache) : null
    return {
      message,
      quote,
      accepted: row.accepted_reply_id === message.id,
      pinned: row.pinned_reply_id === message.id,
    }
  })
  const canModerate = isForumModerator(db, channel, viewerId)
  const isAuthor = row.created_by === viewerId
  const forumRows = all<ChannelRow>(
    db,
    `SELECT c.* FROM channels c
     JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = ?
     WHERE c.workspace_id = ? AND c.channel_type = 'forum' AND c.kind IN ('public', 'private')
       AND c.archived_at IS NULL AND c.id != ?
     ORDER BY lower(c.name)`,
    viewerId,
    row.workspace_id,
    row.channel_id,
  )
  const availableForums = forumRows
    .filter((candidate) => canPostInForum(db, candidate, viewerId))
    .map((candidate) => ({ id: candidate.id, name: candidate.name }))
  return {
    topic: serializeForumTopic(db, row, viewerId),
    post,
    replies,
    permissions: {
      canPost: canPostInForum(db, channel, viewerId),
      canModerate,
      canAnswer: canModerate || isAuthor,
      canDelete: canModerate || isAuthor,
    },
    availableForums,
  }
}

function loadUsableFiles(
  db: Db,
  workspaceId: string,
  uploaderId: string,
  fileIds: string[],
): FileRow[] {
  const files: FileRow[] = []
  for (const fileId of fileIds) {
    const file = get<FileRow>(db, 'SELECT * FROM files WHERE id = ?', fileId)
    if (
      !file ||
      file.workspace_id !== workspaceId ||
      file.uploader_id !== uploaderId ||
      file.message_id !== null
    ) {
      throw new HttpError(400, 'Algún archivo adjunto no está disponible.')
    }
    files.push(file)
  }
  return files
}

export function createForumTopic(
  db: Db,
  channel: ChannelRow,
  authorId: string,
  input: {
    title: string
    content: string
    tags?: string[]
    fileIds?: string[]
    clientMsgId?: string | null
    automation?: { ruleId: string; chain: string[] }
  },
  automations?: AutomationEngine,
  notifications?: NotificationEngine,
): { detail: ForumTopicDetailResponse; message: Message; topic: ForumTopicRow } {
  if (channel.channel_type !== 'forum') throw new HttpError(400, 'Este canal no es un foro.')
  if (channel.archived_at) {
    throw new HttpError(400, 'Este foro está archivado. Desarchívalo para publicar.')
  }
  requireChannelPermission(
    db,
    channel,
    authorId,
    'write',
    'No tienes permiso para escribir en este foro.',
  )
  requireChannelPermission(
    db,
    channel,
    authorId,
    'openThreads',
    'No tienes permiso para abrir temas en este foro.',
  )
  if (!canPostInForum(db, channel, authorId)) {
    throw new HttpError(403, 'Solo los moderadores pueden publicar temas en este foro.')
  }
  const title = input.title.replace(/\s+/g, ' ').trim()
  if (!title) throw new HttpError(400, 'Escribe un título para el tema.')
  const content = input.content.trim()
  const fileIds = [...new Set(input.fileIds ?? [])]
  if (!content && fileIds.length === 0) {
    throw new HttpError(400, 'Escribe el mensaje inicial o adjunta un archivo.')
  }
  if (fileIds.length > 5) throw new HttpError(400, 'Puedes adjuntar hasta 5 archivos por mensaje.')
  const tags = normalizeTags(input.tags)
  const clientMsgId = input.clientMsgId?.trim() || null
  if (clientMsgId) {
    const existing = get<MessageRow>(
      db,
      'SELECT * FROM messages WHERE channel_id = ? AND user_id = ? AND client_msg_id = ?',
      channel.id,
      authorId,
      clientMsgId,
    )
    if (existing) {
      const existingTopic = getTopicRowByMessageId(db, existing.id)
      if (existingTopic) {
        return {
          detail: getForumTopic(db, existingTopic.id, authorId),
          message: serializeMessage(db, existing, authorId),
          topic: existingTopic,
        }
      }
    }
  }
  const files = loadUsableFiles(db, channel.workspace_id, authorId, fileIds)
  const messageId = randomUUID()
  const topicId = randomUUID()
  const now = new Date().toISOString()
  const storedContent = content.length > 4000 ? content.slice(0, 4000) : content
  tx(db, () => {
    const freshChannel = get<ChannelRow>(db, 'SELECT * FROM channels WHERE id = ?', channel.id)
    if (!freshChannel) throw new HttpError(404, 'Foro no encontrado.')
    const seq = freshChannel.last_seq + 1
    run(db, 'UPDATE channels SET last_seq = ? WHERE id = ?', seq, channel.id)
    run(
      db,
      `INSERT INTO messages (id, channel_id, workspace_id, user_id, parent_id, content, client_msg_id, seq, created_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
      messageId,
      channel.id,
      channel.workspace_id,
      authorId,
      storedContent,
      clientMsgId,
      seq,
      now,
    )
    for (const file of files) {
      run(
        db,
        'UPDATE files SET message_id = ?, channel_id = ? WHERE id = ?',
        messageId,
        channel.id,
        file.id,
      )
    }
    run(
      db,
      `INSERT INTO forum_topics
         (id, channel_id, workspace_id, message_id, title, state, tags, created_by, created_at, last_activity_at)
       VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
      topicId,
      channel.id,
      channel.workspace_id,
      messageId,
      title,
      JSON.stringify(tags),
      authorId,
      now,
      now,
    )
    run(
      db,
      `INSERT INTO forum_subscriptions (topic_id, user_id, mode, updated_at)
       VALUES (?, ?, 'subscribed', ?)`,
      topicId,
      authorId,
      now,
    )
    run(
      db,
      `UPDATE channel_members SET last_read_seq = ?
       WHERE channel_id = ? AND user_id = ? AND last_read_seq < ?`,
      seq,
      channel.id,
      authorId,
      seq,
    )
    logForumAudit(db, {
      workspaceId: channel.workspace_id,
      channelId: channel.id,
      topicId,
      actorId: authorId,
      type: 'topic.created',
      summary: `Tema creado: «${title}»`,
      data: { messageId, tags },
    })
  })
  const row = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', messageId)
  const topic = getForumTopicRow(db, topicId)
  if (!row || !topic) throw new HttpError(500, 'No se pudo crear el tema.')
  const message = serializeMessage(db, row, authorId)
  if (notifications) {
    try {
      notifications.onMessageCreated({ channel, message: row, authorId })
    } catch {
      // Una notificación no debe bloquear la creación del tema.
    }
  }
  if (automations) {
    try {
      automations.onForumTopicCreated({
        channel,
        topic,
        message,
        authorId,
        chain: input.automation?.chain ?? [],
      })
    } catch {
      // Una automatización no debe bloquear la creación del tema.
    }
  }
  return {
    detail: getForumTopic(db, topicId, authorId),
    message,
    topic,
  }
}

export function updateForumTopic(
  db: Db,
  topicId: string,
  actorId: string,
  input: { title?: string; tags?: string[] },
): ForumTopicDetailResponse {
  const topic = getForumTopicRow(db, topicId)
  if (!topic) throw new HttpError(404, 'Tema no encontrado.')
  const channel = requireChannelMember(db, topic.channel_id, actorId)
  const moderator = isForumModerator(db, channel, actorId)
  if (topic.created_by !== actorId && !moderator) {
    throw new HttpError(403, 'No tienes permiso para editar este tema.')
  }
  const title = input.title !== undefined ? input.title.replace(/\s+/g, ' ').trim() : topic.title
  if (!title) throw new HttpError(400, 'Escribe un título para el tema.')
  const tags = input.tags !== undefined ? normalizeTags(input.tags) : parseTags(topic.tags)
  run(
    db,
    'UPDATE forum_topics SET title = ?, tags = ? WHERE id = ?',
    title,
    JSON.stringify(tags),
    topicId,
  )
  logForumAudit(db, {
    workspaceId: topic.workspace_id,
    channelId: topic.channel_id,
    topicId,
    actorId,
    type: 'topic.updated',
    summary: `Tema actualizado: «${title}»`,
    data: { title, tags },
  })
  return getForumTopic(db, topicId, actorId)
}

export function setForumTopicState(
  db: Db,
  topicId: string,
  actorId: string,
  state: ForumTopicState,
): ForumTopicDetailResponse {
  const topic = getForumTopicRow(db, topicId)
  if (!topic) throw new HttpError(404, 'Tema no encontrado.')
  const channel = requireChannelMember(db, topic.channel_id, actorId)
  if (!isForumModerator(db, channel, actorId)) {
    throw new HttpError(403, 'Solo los moderadores pueden cerrar o reabrir temas.')
  }
  const accepted = state === 'open' ? null : topic.accepted_reply_id
  run(
    db,
    'UPDATE forum_topics SET state = ?, accepted_reply_id = ? WHERE id = ?',
    state,
    accepted,
    topicId,
  )
  const label =
    state === 'closed' ? 'cerrado' : state === 'open' ? 'reabierto' : 'marcado como resuelto'
  logForumAudit(db, {
    workspaceId: topic.workspace_id,
    channelId: topic.channel_id,
    topicId,
    actorId,
    type: 'topic.state',
    summary: `Tema «${topic.title}» ${label}`,
    data: { from: topic.state, to: state },
  })
  return getForumTopic(db, topicId, actorId)
}

function loadReplyForTopic(db: Db, topicId: string, messageId: string): { row: MessageRow } {
  const row = get<MessageRow & { topic_id: string }>(
    db,
    `SELECT m.*, fm.topic_id AS topic_id
     FROM forum_reply_meta fm JOIN messages m ON m.id = fm.message_id
     WHERE fm.message_id = ?`,
    messageId,
  )
  if (!row || row.deleted_at || row.topic_id !== topicId) {
    throw new HttpError(404, 'Respuesta no encontrada en este tema.')
  }
  return { row }
}

export function setForumReplyAccepted(
  db: Db,
  topicId: string,
  messageId: string,
  viewerId: string,
  accepted?: boolean,
): ForumTopicDetailResponse {
  const topic = getForumTopicRow(db, topicId)
  if (!topic) throw new HttpError(404, 'Tema no encontrado.')
  const channel = requireChannelMember(db, topic.channel_id, viewerId)
  const moderator = isForumModerator(db, channel, viewerId)
  if (topic.created_by !== viewerId && !moderator) {
    throw new HttpError(403, 'Solo el autor del tema o un moderador puede marcar la solución.')
  }
  loadReplyForTopic(db, topicId, messageId)
  const next = accepted ?? topic.accepted_reply_id !== messageId
  if (next) {
    run(
      db,
      "UPDATE forum_topics SET accepted_reply_id = ?, state = 'resolved' WHERE id = ?",
      messageId,
      topicId,
    )
  } else {
    run(
      db,
      `UPDATE forum_topics
       SET accepted_reply_id = NULL,
           state = CASE WHEN state = 'resolved' THEN 'open' ELSE state END
       WHERE id = ?`,
      topicId,
    )
  }
  logForumAudit(db, {
    workspaceId: topic.workspace_id,
    channelId: topic.channel_id,
    topicId,
    actorId: viewerId,
    type: 'topic.accepted',
    summary: next
      ? `Respuesta marcada como solución en «${topic.title}»`
      : `Solución retirada en «${topic.title}»`,
    data: { replyMessageId: messageId, accepted: next },
  })
  return getForumTopic(db, topicId, viewerId)
}

export function setForumReplyPinned(
  db: Db,
  topicId: string,
  messageId: string,
  viewerId: string,
  pinned?: boolean,
): ForumTopicDetailResponse {
  const topic = getForumTopicRow(db, topicId)
  if (!topic) throw new HttpError(404, 'Tema no encontrado.')
  const channel = requireChannelMember(db, topic.channel_id, viewerId)
  const moderator = isForumModerator(db, channel, viewerId)
  if (topic.created_by !== viewerId && !moderator) {
    throw new HttpError(403, 'Solo el autor del tema o un moderador puede fijar respuestas.')
  }
  loadReplyForTopic(db, topicId, messageId)
  const next = pinned ?? topic.pinned_reply_id !== messageId
  run(
    db,
    'UPDATE forum_topics SET pinned_reply_id = ? WHERE id = ?',
    next ? messageId : null,
    topicId,
  )
  logForumAudit(db, {
    workspaceId: topic.workspace_id,
    channelId: topic.channel_id,
    topicId,
    actorId: viewerId,
    type: 'topic.pinned_reply',
    summary: next
      ? `Respuesta fijada en «${topic.title}»`
      : `Respuesta desfijada en «${topic.title}»`,
    data: { replyMessageId: messageId, pinned: next },
  })
  return getForumTopic(db, topicId, viewerId)
}

export function setForumSubscription(
  db: Db,
  topicId: string,
  viewerId: string,
  mode: ForumSubscriptionMode,
): ForumTopicDetailResponse {
  const topic = getForumTopicRow(db, topicId)
  if (!topic) throw new HttpError(404, 'Tema no encontrado.')
  requireChannelMember(db, topic.channel_id, viewerId)
  const now = new Date().toISOString()
  run(
    db,
    `INSERT INTO forum_subscriptions (topic_id, user_id, mode, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(topic_id, user_id) DO UPDATE SET mode = excluded.mode, updated_at = excluded.updated_at`,
    topicId,
    viewerId,
    mode,
    now,
  )
  logForumAudit(db, {
    workspaceId: topic.workspace_id,
    channelId: topic.channel_id,
    topicId,
    actorId: viewerId,
    type: 'topic.subscription',
    summary:
      mode === 'subscribed'
        ? `Suscripción a «${topic.title}»`
        : `Tema silenciado: «${topic.title}»`,
    data: { mode },
  })
  return getForumTopic(db, topicId, viewerId)
}

export function moveForumTopic(
  db: Db,
  topicId: string,
  destinationId: string,
  actorId: string,
): {
  detail: ForumTopicDetailResponse
  source: ChannelRow
  destination: ChannelRow
  topic: ForumTopicRow
} {
  const topic = getForumTopicRow(db, topicId)
  if (!topic) throw new HttpError(404, 'Tema no encontrado.')
  const source = requireChannelMember(db, topic.channel_id, actorId)
  if (!isForumModerator(db, source, actorId)) {
    throw new HttpError(403, 'Solo los moderadores pueden mover temas.')
  }
  if (destinationId === topic.channel_id) {
    throw new HttpError(400, 'El tema ya está en este foro.')
  }
  const destination = getChannelById(db, destinationId)
  if (
    !destination ||
    destination.workspace_id !== topic.workspace_id ||
    destination.channel_type !== 'forum' ||
    destination.kind === 'dm'
  ) {
    throw new HttpError(404, 'Foro de destino no encontrado.')
  }
  requireChannelMember(db, destination.id, actorId)
  if (!canPostInForum(db, destination, actorId)) {
    throw new HttpError(403, 'No puedes publicar temas en el foro de destino.')
  }
  tx(db, () => {
    const messages = all<MessageRow>(
      db,
      `SELECT * FROM messages
       WHERE channel_id = ? AND (id = ? OR parent_id = ?)
       ORDER BY seq ASC`,
      topic.channel_id,
      topic.message_id,
      topic.message_id,
    )
    const destChannel = get<ChannelRow>(db, 'SELECT * FROM channels WHERE id = ?', destination.id)
    if (!destChannel) throw new HttpError(404, 'Foro de destino no encontrado.')
    let seq = destChannel.last_seq
    for (const message of messages) {
      seq += 1
      run(
        db,
        'UPDATE messages SET channel_id = ?, seq = ? WHERE id = ?',
        destination.id,
        seq,
        message.id,
      )
      run(db, 'UPDATE files SET channel_id = ? WHERE message_id = ?', destination.id, message.id)
    }
    run(db, 'UPDATE channels SET last_seq = ? WHERE id = ?', seq, destination.id)
    run(db, 'UPDATE forum_topics SET channel_id = ? WHERE id = ?', destination.id, topicId)
    logForumAudit(db, {
      workspaceId: topic.workspace_id,
      channelId: topic.channel_id,
      topicId,
      actorId,
      type: 'topic.moved',
      summary: `Tema «${topic.title}» movido a #${destination.name}`,
      data: {
        direction: 'out',
        fromChannelId: topic.channel_id,
        toChannelId: destination.id,
        title: topic.title,
      },
    })
    logForumAudit(db, {
      workspaceId: topic.workspace_id,
      channelId: destination.id,
      topicId,
      actorId,
      type: 'topic.moved',
      summary: `Tema «${topic.title}» recibido desde #${source.name}`,
      data: {
        direction: 'in',
        fromChannelId: topic.channel_id,
        toChannelId: destination.id,
        title: topic.title,
      },
    })
  })
  const updated = getForumTopicRow(db, topicId)
  if (!updated) throw new HttpError(500, 'No se pudo mover el tema.')
  return {
    detail: getForumTopic(db, topicId, actorId),
    source,
    destination,
    topic: updated,
  }
}

export function deleteForumTopic(
  db: Db,
  topicId: string,
  actorId: string,
): { channel: ChannelRow; topic: ForumTopicRow } {
  const topic = getForumTopicRow(db, topicId)
  if (!topic) throw new HttpError(404, 'Tema no encontrado.')
  const channel = requireChannelMember(db, topic.channel_id, actorId)
  const moderator = isForumModerator(db, channel, actorId)
  if (topic.created_by !== actorId && !moderator) {
    throw new HttpError(403, 'No tienes permiso para eliminar este tema.')
  }
  tx(db, () => {
    logForumAudit(db, {
      workspaceId: topic.workspace_id,
      channelId: topic.channel_id,
      topicId,
      actorId,
      type: 'topic.deleted',
      summary: `Tema eliminado: «${topic.title}»`,
      data: { title: topic.title, messageId: topic.message_id, state: topic.state },
    })
    run(db, 'DELETE FROM messages WHERE id = ?', topic.message_id)
    run(db, 'DELETE FROM forum_topics WHERE id = ?', topicId)
  })
  return { channel, topic }
}

export function setForumPostPermission(
  db: Db,
  channelId: string,
  actorId: string,
  postPermission: ForumPostPermission,
): ChannelRow {
  const channel = requireChannelMember(db, channelId, actorId)
  if (channel.channel_type !== 'forum') throw new HttpError(400, 'Este canal no es un foro.')
  if (!isForumModerator(db, channel, actorId)) {
    throw new HttpError(403, 'Solo los moderadores pueden cambiar quién publica en el foro.')
  }
  run(db, 'UPDATE channels SET post_permission = ? WHERE id = ?', postPermission, channelId)
  logForumAudit(db, {
    workspaceId: channel.workspace_id,
    channelId,
    topicId: null,
    actorId,
    type: 'channel.post_permission',
    summary:
      postPermission === 'moderators'
        ? 'Publicación restringida a moderadores'
        : 'Publicación abierta a cualquier miembro',
    data: { from: channel.post_permission, to: postPermission },
  })
  return requireChannelMember(db, channelId, actorId)
}
