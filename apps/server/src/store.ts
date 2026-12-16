import type {
  ActivityChannel,
  ActivityItem,
  ActivityResponse,
  Attachment,
  BootstrapResponse,
  ChannelKind,
  ChannelSummary,
  ChannelType,
  ForumPostPermission,
  Message,
  PinnedMessagesResponse,
  ReactionGroup,
  SavedMessage,
  SavedMessagesResponse,
  SearchResult,
  ThreadResponse,
  User,
  UserSummary,
  WorkspaceInfo,
  WorkspaceMember,
  WorkspaceRole,
  WorkspaceSummary,
} from '@nexo/shared'
import { all, type Db, get, run } from './db.js'
import { extractLinkPreviews, serializeEmbed } from './embeds.js'
import { HttpError } from './errors.js'

export interface UserRow {
  id: string
  email: string
  name: string
  title: string
  status_emoji: string
  status_text: string
  avatar_color: string
  password_hash: string
  is_agent: number
  created_at: string
}

export interface WorkspaceRow {
  id: string
  name: string
  slug: string
  description: string
  invite_code: string
  created_by: string
  created_at: string
}

export interface ChannelRow {
  id: string
  workspace_id: string
  name: string
  description: string
  kind: ChannelKind
  channel_type: ChannelType
  post_permission: ForumPostPermission
  dm_key: string | null
  created_by: string
  last_seq: number
  created_at: string
}

export interface MessageRow {
  id: string
  channel_id: string
  workspace_id: string
  user_id: string
  parent_id: string | null
  content: string
  client_msg_id: string | null
  seq: number
  created_at: string
  edited_at: string | null
  deleted_at: string | null
  embed_type?: string | null
  embed_id?: string | null
}

export interface FileRow {
  id: string
  workspace_id: string
  channel_id: string | null
  message_id: string | null
  uploader_id: string
  name: string
  mime: string
  size: number
  storage_key: string
  created_at: string
}

interface MembershipRow {
  role: WorkspaceRole
}

export function toUser(row: UserRow): User {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    title: row.title,
    statusEmoji: row.status_emoji,
    statusText: row.status_text,
    avatarColor: row.avatar_color,
    isAgent: row.is_agent === 1,
    createdAt: row.created_at,
  }
}

export function toUserSummary(row: UserRow): UserSummary {
  return {
    id: row.id,
    name: row.name,
    title: row.title,
    statusEmoji: row.status_emoji,
    statusText: row.status_text,
    avatarColor: row.avatar_color,
    isAgent: row.is_agent === 1,
  }
}

export function toWorkspaceInfo(row: WorkspaceRow): WorkspaceInfo {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    inviteCode: row.invite_code,
    createdAt: row.created_at,
  }
}

export function getUserById(db: Db, id: string): UserRow | undefined {
  return get<UserRow>(db, 'SELECT * FROM users WHERE id = ?', id)
}

export function getWorkspaceById(db: Db, id: string): WorkspaceRow | undefined {
  return get<WorkspaceRow>(db, 'SELECT * FROM workspaces WHERE id = ?', id)
}

export function getWorkspaceByInvite(db: Db, inviteCode: string): WorkspaceRow | undefined {
  return get<WorkspaceRow>(
    db,
    'SELECT * FROM workspaces WHERE invite_code = ?',
    inviteCode.trim().toUpperCase(),
  )
}

export function getMembership(
  db: Db,
  workspaceId: string,
  userId: string,
): MembershipRow | undefined {
  return get<MembershipRow>(
    db,
    'SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?',
    workspaceId,
    userId,
  )
}

export function requireWorkspaceMember(db: Db, workspaceId: string, userId: string): MembershipRow {
  const membership = getMembership(db, workspaceId, userId)
  if (!membership) throw new HttpError(404, 'Espacio no encontrado o sin acceso.')
  return membership
}

export function getChannelById(db: Db, id: string): ChannelRow | undefined {
  return get<ChannelRow>(db, 'SELECT * FROM channels WHERE id = ?', id)
}

export function isChannelMember(db: Db, channelId: string, userId: string): boolean {
  const row = get<{ present: number }>(
    db,
    'SELECT 1 AS present FROM channel_members WHERE channel_id = ? AND user_id = ?',
    channelId,
    userId,
  )
  return Boolean(row)
}

export function requireChannelMember(db: Db, channelId: string, userId: string): ChannelRow {
  const channel = getChannelById(db, channelId)
  if (!channel || !isChannelMember(db, channelId, userId)) {
    throw new HttpError(404, 'Canal no encontrado o sin acceso.')
  }
  return channel
}

export function getChannelMemberIds(db: Db, channelId: string): string[] {
  return all<{ user_id: string }>(
    db,
    'SELECT user_id FROM channel_members WHERE channel_id = ?',
    channelId,
  ).map((row) => row.user_id)
}

export function getWorkspaceMemberIds(db: Db, workspaceId: string): string[] {
  return all<{ user_id: string }>(
    db,
    'SELECT user_id FROM workspace_members WHERE workspace_id = ?',
    workspaceId,
  ).map((row) => row.user_id)
}

export function getDmOtherUser(db: Db, channelId: string, viewerId: string): UserRow | undefined {
  return get<UserRow>(
    db,
    `SELECT u.* FROM channel_members cm
     JOIN users u ON u.id = cm.user_id
     WHERE cm.channel_id = ? AND cm.user_id != ?
     LIMIT 1`,
    channelId,
    viewerId,
  )
}

export function messageMentionsUser(content: string, name: string): boolean {
  const first = name.trim().split(/\s+/)[0]
  if (!first) return false
  const escaped = first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[^\\p{L}\\p{N}_@])@${escaped}(?![\\p{L}\\p{N}_])`, 'iu').test(content)
}

function unreadCountForChannel(
  db: Db,
  channelId: string,
  userId: string,
  lastReadSeq: number,
): number {
  const row = get<{ count: number }>(
    db,
    `SELECT COUNT(*) AS count FROM messages
     WHERE channel_id = ? AND seq > ? AND user_id != ? AND deleted_at IS NULL`,
    channelId,
    lastReadSeq,
    userId,
  )
  return row?.count ?? 0
}

function serializeChannelSummary(db: Db, row: ChannelRow, viewerId: string): ChannelSummary {
  const membership = get<{ last_read_seq: number }>(
    db,
    'SELECT last_read_seq FROM channel_members WHERE channel_id = ? AND user_id = ?',
    row.id,
    viewerId,
  )
  const memberIds = all<{ user_id: string }>(
    db,
    'SELECT user_id FROM channel_members WHERE channel_id = ? ORDER BY joined_at ASC',
    row.id,
  ).map((member) => member.user_id)
  const memberCount = memberIds.length
  const lastReadSeq = membership?.last_read_seq ?? 0
  const pinnedCount =
    get<{ count: number }>(
      db,
      'SELECT COUNT(*) AS count FROM pinned_messages WHERE channel_id = ?',
      row.id,
    )?.count ?? 0
  const lastMessage = get<{ user_id: string; content: string; created_at: string }>(
    db,
    `SELECT user_id, content, created_at FROM messages
     WHERE channel_id = ? AND deleted_at IS NULL
     ORDER BY seq DESC LIMIT 1`,
    row.id,
  )

  let dmUser: UserSummary | null = null
  if (row.kind === 'dm') {
    const other = getDmOtherUser(db, row.id, viewerId)
    if (other) dmUser = toUserSummary(other)
  }

  let lastMessagePreview: string | null = null
  if (lastMessage) {
    const clean = lastMessage.content.replace(/\s+/g, ' ').trim()
    lastMessagePreview = clean ? clean.slice(0, 120) : 'Archivo adjunto'
  }

  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.kind === 'dm' ? (dmUser?.name ?? 'Mensaje directo') : row.name,
    description: row.kind === 'dm' ? dmUser?.title || 'Mensaje directo' : row.description,
    kind: row.kind,
    channelType: row.channel_type,
    postPermission: row.post_permission,
    createdBy: row.created_by,
    createdAt: row.created_at,
    isMember: Boolean(membership),
    memberIds,
    memberCount,
    pinnedCount,
    lastSeq: row.last_seq,
    lastReadSeq,
    unreadCount: membership ? unreadCountForChannel(db, row.id, viewerId, lastReadSeq) : 0,
    dmUserId: dmUser?.id ?? null,
    dmUser,
    lastMessagePreview,
    lastMessageAt: lastMessage?.created_at ?? null,
    lastMessageAuthorId: lastMessage?.user_id ?? null,
  }
}

export function getChannelSummary(db: Db, channelId: string, viewerId: string): ChannelSummary {
  const row = getChannelById(db, channelId)
  if (!row) throw new HttpError(404, 'Canal no encontrado.')
  return serializeChannelSummary(db, row, viewerId)
}

export function listWorkspaceSummaries(db: Db, userId: string): WorkspaceSummary[] {
  const rows = all<WorkspaceRow & { member_role: WorkspaceRole }>(
    db,
    `SELECT w.*, wm.role AS member_role FROM workspace_members wm
     JOIN workspaces w ON w.id = wm.workspace_id
     WHERE wm.user_id = ?
     ORDER BY wm.joined_at ASC`,
    userId,
  )
  return rows.map((row) => {
    const memberCount =
      get<{ count: number }>(
        db,
        'SELECT COUNT(*) AS count FROM workspace_members WHERE workspace_id = ?',
        row.id,
      )?.count ?? 0
    const unread = get<{ count: number }>(
      db,
      `SELECT COUNT(*) AS count FROM messages m
       JOIN channels c ON c.id = m.channel_id
       JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = ?
       WHERE c.workspace_id = ? AND m.seq > cm.last_read_seq
         AND m.user_id != ? AND m.deleted_at IS NULL`,
      userId,
      row.id,
      userId,
    )
    const viewer = getUserById(db, userId)
    const mentionRows = viewer
      ? all<{ content: string }>(
          db,
          `SELECT m.content FROM messages m
           JOIN channels c ON c.id = m.channel_id
           JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = ?
           WHERE c.workspace_id = ? AND m.seq > cm.last_read_seq
             AND m.user_id != ? AND m.deleted_at IS NULL AND m.content LIKE ? ESCAPE '\\'
           LIMIT 200`,
          userId,
          row.id,
          userId,
          `%@${(viewer.name.trim().split(/\s+/)[0] ?? '').replace(/[\\%_]/g, (character) => `\\${character}`)}%`,
        )
      : []
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      role: row.member_role,
      memberCount,
      unreadCount: unread?.count ?? 0,
      hasUnreadMentions: Boolean(
        viewer && mentionRows.some((mention) => messageMentionsUser(mention.content, viewer.name)),
      ),
    }
  })
}

export function listBootstrap(
  db: Db,
  workspace: WorkspaceRow,
  viewerId: string,
  onlineUserIds: string[],
): BootstrapResponse {
  const channelRows = all<ChannelRow>(
    db,
    `SELECT c.* FROM channels c
     JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = ?
     WHERE c.workspace_id = ? AND c.kind IN ('public', 'private')
     ORDER BY CASE WHEN c.kind = 'public' AND c.name = 'general' THEN 0 ELSE 1 END, lower(c.name)`,
    viewerId,
    workspace.id,
  )
  const dmRows = all<ChannelRow>(
    db,
    `SELECT c.* FROM channels c
     JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = ?
     WHERE c.workspace_id = ? AND c.kind = 'dm'
     ORDER BY COALESCE(
       (SELECT MAX(m.created_at) FROM messages m WHERE m.channel_id = c.id AND m.deleted_at IS NULL),
       c.created_at
     ) DESC`,
    viewerId,
    workspace.id,
  )
  const discoverRows = all<ChannelRow>(
    db,
    `SELECT c.* FROM channels c
     WHERE c.workspace_id = ? AND c.kind = 'public'
       AND NOT EXISTS (
         SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ?
       )
     ORDER BY lower(c.name)`,
    workspace.id,
    viewerId,
  )
  const memberRows = all<UserRow & { member_role: WorkspaceRole; joined_at: string }>(
    db,
    `SELECT u.*, wm.role AS member_role, wm.joined_at AS joined_at
     FROM workspace_members wm JOIN users u ON u.id = wm.user_id
     WHERE wm.workspace_id = ?
     ORDER BY CASE wm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, lower(u.name)`,
    workspace.id,
  )
  const agentProfiles = new Map(
    all<{
      user_id: string
      description: string
      adapter_name: string | null
      adapter_version: string | null
    }>(
      db,
      'SELECT user_id, description, adapter_name, adapter_version FROM agents WHERE workspace_id = ?',
      workspace.id,
    ).map((agent) => [agent.user_id, agent]),
  )
  const members: WorkspaceMember[] = memberRows.map((row) => {
    const profile = agentProfiles.get(row.id)
    return {
      ...toUserSummary(row),
      email: row.email,
      role: row.member_role,
      joinedAt: row.joined_at,
      agent: profile
        ? {
            description: profile.description,
            adapterName: profile.adapter_name,
            adapterVersion: profile.adapter_version,
          }
        : null,
    }
  })
  const memberIds = new Set(members.map((member) => member.id))

  return {
    workspace: toWorkspaceInfo(workspace),
    channels: channelRows.map((row) => serializeChannelSummary(db, row, viewerId)),
    dms: dmRows.map((row) => serializeChannelSummary(db, row, viewerId)),
    discover: discoverRows.map((row) => serializeChannelSummary(db, row, viewerId)),
    members,
    onlineUserIds: onlineUserIds.filter((id) => memberIds.has(id)),
  }
}

export function fileToAttachment(row: FileRow): Attachment {
  return {
    id: row.id,
    name: row.name,
    mime: row.mime,
    size: row.size,
    url: `/api/files/${row.id}/content`,
  }
}

export function serializeMessage(
  db: Db,
  row: MessageRow,
  viewerId: string,
  flags?: { pinned: boolean; saved: boolean },
): Message {
  const authorRow = getUserById(db, row.user_id)
  if (!authorRow) throw new HttpError(500, 'No se encontró el autor del mensaje.')
  const attachmentRows = all<FileRow>(
    db,
    'SELECT * FROM files WHERE message_id = ? ORDER BY created_at ASC',
    row.id,
  )
  const reactionRows = all<{ emoji: string; user_id: string }>(
    db,
    'SELECT emoji, user_id FROM reactions WHERE message_id = ? ORDER BY created_at ASC',
    row.id,
  )
  const grouped = new Map<string, string[]>()
  for (const reaction of reactionRows) {
    const users = grouped.get(reaction.emoji)
    if (users) users.push(reaction.user_id)
    else grouped.set(reaction.emoji, [reaction.user_id])
  }
  const reactions: ReactionGroup[] = [...grouped.entries()]
    .map(([emoji, userIds]) => ({
      emoji,
      count: userIds.length,
      userIds,
      reacted: userIds.includes(viewerId),
    }))
    .sort((left, right) => right.count - left.count || left.emoji.localeCompare(right.emoji))

  let replyCount = 0
  let lastReplyAt: string | null = null
  if (!row.parent_id) {
    const info = get<{ count: number; last: string | null }>(
      db,
      'SELECT COUNT(*) AS count, MAX(created_at) AS last FROM messages WHERE parent_id = ? AND deleted_at IS NULL',
      row.id,
    )
    replyCount = info?.count ?? 0
    lastReplyAt = info?.last ?? null
  }

  const pinned =
    flags?.pinned ??
    Boolean(
      get<{ present: number }>(
        db,
        'SELECT 1 AS present FROM pinned_messages WHERE message_id = ?',
        row.id,
      ),
    )
  const saved =
    flags?.saved ??
    Boolean(
      get<{ present: number }>(
        db,
        'SELECT 1 AS present FROM saved_messages WHERE message_id = ? AND user_id = ?',
        row.id,
        viewerId,
      ),
    )

  return {
    id: row.id,
    channelId: row.channel_id,
    workspaceId: row.workspace_id,
    author: toUserSummary(authorRow),
    content: row.deleted_at ? '' : row.content,
    createdAt: row.created_at,
    editedAt: row.edited_at,
    deletedAt: row.deleted_at,
    parentId: row.parent_id,
    clientMsgId: row.client_msg_id,
    seq: row.seq,
    attachments: row.deleted_at ? [] : attachmentRows.map(fileToAttachment),
    reactions: row.deleted_at ? [] : reactions,
    replyCount,
    lastReplyAt,
    pinned,
    saved,
    linkPreviews: row.deleted_at ? [] : extractLinkPreviews(db, row.content, viewerId),
    embed: row.deleted_at ? null : serializeEmbed(db, row.embed_type, row.embed_id, viewerId),
    status: 'sent',
  }
}

export function serializeMessages(db: Db, rows: MessageRow[], viewerId: string): Message[] {
  if (rows.length === 0) return []
  const ids = rows.map((row) => row.id)
  const placeholders = ids.map(() => '?').join(', ')
  const pinnedIds = new Set(
    all<{ message_id: string }>(
      db,
      `SELECT message_id FROM pinned_messages WHERE message_id IN (${placeholders})`,
      ...ids,
    ).map((row) => row.message_id),
  )
  const savedIds = new Set(
    all<{ message_id: string }>(
      db,
      `SELECT message_id FROM saved_messages WHERE user_id = ? AND message_id IN (${placeholders})`,
      viewerId,
      ...ids,
    ).map((row) => row.message_id),
  )
  return rows.map((row) =>
    serializeMessage(db, row, viewerId, {
      pinned: pinnedIds.has(row.id),
      saved: savedIds.has(row.id),
    }),
  )
}

export function listChannelMessages(
  db: Db,
  channelId: string,
  viewerId: string,
  options: { limit?: number; beforeSeq?: number; aroundSeq?: number } = {},
): { messages: Message[]; hasMore: boolean } {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), 100)
  const liveFilter = `(m.deleted_at IS NULL OR EXISTS (
    SELECT 1 FROM messages r WHERE r.parent_id = m.id AND r.deleted_at IS NULL
  ))`

  if (options.aroundSeq && options.aroundSeq > 0) {
    const aroundSeq = Math.trunc(options.aroundSeq)
    const olderLimit = Math.max(1, Math.floor(limit / 2))
    const newerLimit = Math.max(0, limit - olderLimit)
    const older = all<MessageRow>(
      db,
      `SELECT m.* FROM messages m
       WHERE m.channel_id = ? AND m.parent_id IS NULL AND m.seq <= ? AND ${liveFilter}
       ORDER BY m.seq DESC LIMIT ?`,
      channelId,
      aroundSeq,
      olderLimit,
    ).reverse()
    const newer = all<MessageRow>(
      db,
      `SELECT m.* FROM messages m
       WHERE m.channel_id = ? AND m.parent_id IS NULL AND m.seq > ? AND ${liveFilter}
       ORDER BY m.seq ASC LIMIT ?`,
      channelId,
      aroundSeq,
      newerLimit,
    )
    const combined = [...older, ...newer]
    const oldest = combined[0]
    const hasMore = oldest
      ? Boolean(
          get<{ present: number }>(
            db,
            `SELECT 1 AS present FROM messages m
             WHERE m.channel_id = ? AND m.parent_id IS NULL AND m.seq < ? AND ${liveFilter}
             LIMIT 1`,
            channelId,
            oldest.seq,
          ),
        )
      : false
    return {
      messages: serializeMessages(db, combined, viewerId),
      hasMore,
    }
  }

  const beforeSeq =
    options.beforeSeq && options.beforeSeq > 0
      ? Math.trunc(options.beforeSeq)
      : Number.MAX_SAFE_INTEGER
  const rows = all<MessageRow>(
    db,
    `SELECT m.* FROM messages m
     WHERE m.channel_id = ? AND m.parent_id IS NULL AND m.seq < ? AND ${liveFilter}
     ORDER BY m.seq DESC LIMIT ?`,
    channelId,
    beforeSeq,
    limit + 1,
  )
  const hasMore = rows.length > limit
  const selected = rows.slice(0, limit).reverse()
  return {
    messages: serializeMessages(db, selected, viewerId),
    hasMore,
  }
}

export function getThread(db: Db, messageId: string, viewerId: string): ThreadResponse {
  const row = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', messageId)
  if (!row) throw new HttpError(404, 'Mensaje no encontrado.')
  requireChannelMember(db, row.channel_id, viewerId)
  const rootId = row.parent_id ?? row.id
  const parentRow = row.parent_id
    ? get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', rootId)
    : row
  if (!parentRow) throw new HttpError(404, 'Mensaje no encontrado.')
  const replyRows = all<MessageRow>(
    db,
    'SELECT * FROM messages WHERE parent_id = ? AND deleted_at IS NULL ORDER BY seq ASC',
    rootId,
  )
  return {
    parent: serializeMessage(db, parentRow, viewerId),
    replies: serializeMessages(db, replyRows, viewerId),
  }
}

export function getSearchResults(
  db: Db,
  workspaceId: string,
  viewerId: string,
  options: { query: string; channelId?: string; authorId?: string; limit?: number },
): SearchResult[] {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 40), 1), 50)
  const escaped = options.query.replace(/[\\%_]/g, (character) => `\\${character}`)
  const clauses = ['m.workspace_id = ?', 'm.deleted_at IS NULL', "m.content LIKE ? ESCAPE '\\'"]
  const params: Array<string | number> = [viewerId, workspaceId, `%${escaped}%`]
  if (options.channelId) {
    clauses.push('m.channel_id = ?')
    params.push(options.channelId)
  }
  if (options.authorId) {
    clauses.push('m.user_id = ?')
    params.push(options.authorId)
  }
  params.push(limit)

  const rows = all<MessageRow>(
    db,
    `SELECT m.* FROM messages m
     JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = ?
     WHERE ${clauses.join(' AND ')}
     ORDER BY m.created_at DESC, m.seq DESC
     LIMIT ?`,
    ...params,
  )

  return rows.map((row) => {
    const channel = getChannelById(db, row.channel_id)
    if (!channel) throw new HttpError(500, 'No se encontró el canal del mensaje.')
    const dmUser = channel.kind === 'dm' ? getDmOtherUser(db, channel.id, viewerId) : undefined
    return {
      message: serializeMessage(db, row, viewerId),
      channel: {
        id: channel.id,
        name: channel.kind === 'dm' ? (dmUser?.name ?? 'Mensaje directo') : channel.name,
        kind: channel.kind,
        channelType: channel.channel_type,
        dmUserId: dmUser?.id ?? null,
      },
    }
  })
}

function toActivityChannel(db: Db, channel: ChannelRow, viewerId: string): ActivityChannel {
  const dmUser = channel.kind === 'dm' ? getDmOtherUser(db, channel.id, viewerId) : undefined
  return {
    id: channel.id,
    name: channel.kind === 'dm' ? (dmUser?.name ?? 'Mensaje directo') : channel.name,
    kind: channel.kind,
    channelType: channel.channel_type,
    dmUserId: dmUser?.id ?? null,
  }
}

export function setMessagePinned(
  db: Db,
  messageId: string,
  viewerId: string,
  pinned?: boolean,
): { pinned: boolean; pinnedCount: number; channelId: string } {
  const row = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', messageId)
  if (!row) throw new HttpError(404, 'Mensaje no encontrado.')
  requireChannelMember(db, row.channel_id, viewerId)
  if (row.deleted_at) throw new HttpError(400, 'No puedes fijar un mensaje eliminado.')
  const existing = Boolean(
    get<{ present: number }>(
      db,
      'SELECT 1 AS present FROM pinned_messages WHERE message_id = ?',
      messageId,
    ),
  )
  const next = pinned ?? !existing
  if (next && !existing) {
    run(
      db,
      'INSERT INTO pinned_messages (message_id, channel_id, pinned_by, created_at) VALUES (?, ?, ?, ?)',
      messageId,
      row.channel_id,
      viewerId,
      new Date().toISOString(),
    )
  } else if (!next && existing) {
    run(db, 'DELETE FROM pinned_messages WHERE message_id = ?', messageId)
  }
  const pinnedCount =
    get<{ count: number }>(
      db,
      'SELECT COUNT(*) AS count FROM pinned_messages WHERE channel_id = ?',
      row.channel_id,
    )?.count ?? 0
  return { pinned: next, pinnedCount, channelId: row.channel_id }
}

export function setMessageSaved(
  db: Db,
  messageId: string,
  viewerId: string,
  saved?: boolean,
): { saved: boolean; channelId: string } {
  const row = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', messageId)
  if (!row) throw new HttpError(404, 'Mensaje no encontrado.')
  requireChannelMember(db, row.channel_id, viewerId)
  if (row.deleted_at) throw new HttpError(400, 'No puedes guardar un mensaje eliminado.')
  const existing = Boolean(
    get<{ present: number }>(
      db,
      'SELECT 1 AS present FROM saved_messages WHERE message_id = ? AND user_id = ?',
      messageId,
      viewerId,
    ),
  )
  const next = saved ?? !existing
  if (next && !existing) {
    run(
      db,
      'INSERT INTO saved_messages (user_id, message_id, workspace_id, created_at) VALUES (?, ?, ?, ?)',
      viewerId,
      messageId,
      row.workspace_id,
      new Date().toISOString(),
    )
  } else if (!next && existing) {
    run(db, 'DELETE FROM saved_messages WHERE message_id = ? AND user_id = ?', messageId, viewerId)
  }
  return { saved: next, channelId: row.channel_id }
}

export function listPinnedMessages(
  db: Db,
  channelId: string,
  viewerId: string,
): PinnedMessagesResponse {
  const rows = all<MessageRow>(
    db,
    `SELECT m.* FROM pinned_messages p
     JOIN messages m ON m.id = p.message_id
     WHERE p.channel_id = ? AND m.deleted_at IS NULL
     ORDER BY p.created_at DESC`,
    channelId,
  )
  return { messages: serializeMessages(db, rows, viewerId) }
}

export function listSavedMessages(
  db: Db,
  workspaceId: string,
  viewerId: string,
): SavedMessagesResponse {
  const rows = all<MessageRow>(
    db,
    `SELECT m.* FROM saved_messages s
     JOIN messages m ON m.id = s.message_id
     WHERE s.user_id = ? AND s.workspace_id = ? AND m.deleted_at IS NULL
     ORDER BY s.created_at DESC
     LIMIT 100`,
    viewerId,
    workspaceId,
  )
  const messages = serializeMessages(db, rows, viewerId)
  const items: SavedMessage[] = []
  messages.forEach((message, index) => {
    const row = rows[index]
    if (!row) return
    const channel = getChannelById(db, row.channel_id)
    if (!channel) return
    items.push({ message, channel: toActivityChannel(db, channel, viewerId) })
  })
  return { items }
}

export function getActivity(
  db: Db,
  workspace: WorkspaceRow,
  viewerId: string,
  options: { limit?: number } = {},
): ActivityResponse {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 40), 1), 60)
  const viewer = getUserById(db, viewerId)
  if (!viewer) throw new HttpError(404, 'Usuario no encontrado.')
  const firstName = viewer.name.trim().split(/\s+/)[0] ?? viewer.name

  const channelRows = all<ChannelRow & { last_read_seq: number }>(
    db,
    `SELECT c.*, cm.last_read_seq AS last_read_seq FROM channels c
     JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = ?
     WHERE c.workspace_id = ?`,
    viewerId,
    workspace.id,
  )
  const channels = new Map(channelRows.map((row) => [row.id, row]))
  const readSeq = new Map(channelRows.map((row) => [row.id, row.last_read_seq]))
  const items: ActivityItem[] = []
  const seen = new Set<string>()

  const mentionRows = all<MessageRow>(
    db,
    `SELECT m.* FROM messages m
     JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = ?
     WHERE m.workspace_id = ? AND m.deleted_at IS NULL AND m.user_id != ?
       AND m.content LIKE ? ESCAPE '\\'
     ORDER BY m.created_at DESC, m.seq DESC
     LIMIT 80`,
    viewerId,
    workspace.id,
    viewerId,
    `%@${firstName.replace(/[\\%_]/g, (character) => `\\${character}`)}%`,
  )
  let mentionCount = 0
  for (const row of mentionRows) {
    if (!messageMentionsUser(row.content, viewer.name)) continue
    const channel = channels.get(row.channel_id)
    if (!channel || seen.has(row.id)) continue
    seen.add(row.id)
    mentionCount += 1
    items.push({
      id: `mention-${row.id}`,
      kind: 'mention',
      channel: toActivityChannel(db, channel, viewerId),
      message: serializeMessage(db, row, viewerId),
      parent: null,
      read: row.seq <= (readSeq.get(row.channel_id) ?? 0),
    })
  }

  const threadRoots = all<MessageRow>(
    db,
    `SELECT m.* FROM messages m
     WHERE m.workspace_id = ? AND m.parent_id IS NULL AND m.deleted_at IS NULL
       AND (
         m.user_id = ?
         OR EXISTS (
           SELECT 1 FROM messages r
           WHERE r.parent_id = m.id AND r.user_id = ? AND r.deleted_at IS NULL
         )
       )
     ORDER BY m.created_at DESC
     LIMIT 60`,
    workspace.id,
    viewerId,
    viewerId,
  )
  let threadCount = 0
  for (const root of threadRoots) {
    const channel = channels.get(root.channel_id)
    if (!channel) continue
    const latest = get<MessageRow>(
      db,
      `SELECT * FROM messages WHERE parent_id = ? AND deleted_at IS NULL AND user_id != ?
       ORDER BY seq DESC LIMIT 1`,
      root.id,
      viewerId,
    )
    if (!latest || seen.has(latest.id)) continue
    seen.add(latest.id)
    threadCount += 1
    items.push({
      id: `thread-${latest.id}`,
      kind: 'thread',
      channel: toActivityChannel(db, channel, viewerId),
      message: serializeMessage(db, latest, viewerId),
      parent: serializeMessage(db, root, viewerId),
      read: latest.seq <= (readSeq.get(root.channel_id) ?? 0),
    })
  }

  let unreadCount = 0
  for (const channel of channelRows) {
    const latest = get<MessageRow>(
      db,
      `SELECT * FROM messages
       WHERE channel_id = ? AND seq > ? AND user_id != ? AND deleted_at IS NULL
       ORDER BY seq DESC LIMIT 1`,
      channel.id,
      channel.last_read_seq,
      viewerId,
    )
    if (!latest) continue
    unreadCount += 1
    items.push({
      id: `unread-${latest.id}`,
      kind: 'unread',
      channel: toActivityChannel(db, channel, viewerId),
      message: serializeMessage(db, latest, viewerId),
      parent: null,
      read: false,
    })
  }

  items.sort((left, right) => right.message.createdAt.localeCompare(left.message.createdAt))
  return {
    items: items.slice(0, limit),
    counts: { mentions: mentionCount, threads: threadCount, unread: unreadCount },
  }
}
