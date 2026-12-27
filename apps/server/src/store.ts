import {
  type AccentPreference,
  type ActivityChannel,
  type ActivityItem,
  type ActivityResponse,
  type AppearancePreferences,
  type Attachment,
  type BootstrapResponse,
  type ChannelKind,
  type ChannelPermissionKey,
  type ChannelPermissionOverrides,
  type ChannelSummary,
  type ChannelType,
  type ChatFontSize,
  type CustomEmoji,
  type DensityPreference,
  DM_GROUP_COLORS,
  type DraftSummary,
  detectBroadcastMention,
  type ForumPostPermission,
  type Message,
  type MessageDetailResponse,
  type NotificationMode,
  type PinnedMessagesResponse,
  type ReactionGroup,
  type SavedMessage,
  type SavedMessagesResponse,
  type ThemePreference,
  type ThreadResponse,
  type User,
  type UserSummary,
  type WorkspaceInfo,
  type WorkspaceMember,
  type WorkspaceRole,
  type WorkspaceSummary,
} from '@nexo/shared'
import { all, type Db, get, run } from './db.js'
import { extractLinkPreviews, serializeEmbed } from './embeds.js'
import { HttpError } from './errors.js'
import {
  getChannelAbilityMap,
  getChannelAccess,
  getEffectiveWorkspacePermissions,
  getMemberRoleIds,
  listWorkspaceRoles,
  parseChannelPermissionOverrides,
} from './permissions.js'

export interface UserRow {
  id: string
  email: string
  name: string
  title: string
  bio: string
  status_emoji: string
  status_text: string
  status_expires_at: string | null
  avatar_color: string
  avatar_key: string | null
  avatar_mime: string | null
  avatar_updated_at: string | null
  password_hash: string
  is_agent: number
  dnd_until: string | null
  appearance_theme: string
  appearance_accent: string
  appearance_density: string
  appearance_chat_font: string
  created_at: string
}

export interface WorkspaceRow {
  id: string
  name: string
  slug: string
  description: string
  invite_code: string
  color: string
  allow_member_channel_creation: number
  icon_key: string | null
  icon_mime: string | null
  icon_updated_at: string | null
  created_by: string
  created_at: string
  updated_at: string
}

export interface ChannelRow {
  id: string
  workspace_id: string
  name: string
  description: string
  kind: ChannelKind
  channel_type: ChannelType
  post_permission: ForumPostPermission
  color: string
  dm_key: string | null
  dm_group: number
  dm_name: string
  dm_color: string
  created_by: string
  last_seq: number
  archived_at: string | null
  archived_by: string | null
  permission_overrides: string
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

export interface MembershipRecord extends MembershipRow {
  suspended_at: string | null
}

export interface CustomEmojiRow {
  id: string
  workspace_id: string
  name: string
  normalized: string
  mime: string
  size: number
  file_key: string
  created_by: string | null
  created_at: string
}

function activeDndUntil(row: UserRow): string | null {
  if (!row.dnd_until) return null
  return row.dnd_until > new Date().toISOString() ? row.dnd_until : null
}

function visibleStatus(row: UserRow): {
  statusEmoji: string
  statusText: string
  statusExpiresAt: string | null
} {
  if (!row.status_emoji && !row.status_text) {
    return { statusEmoji: '', statusText: '', statusExpiresAt: null }
  }
  if (row.status_expires_at) {
    if (row.status_expires_at <= new Date().toISOString()) {
      return { statusEmoji: '', statusText: '', statusExpiresAt: null }
    }
    return {
      statusEmoji: row.status_emoji,
      statusText: row.status_text,
      statusExpiresAt: row.status_expires_at,
    }
  }
  return {
    statusEmoji: row.status_emoji,
    statusText: row.status_text,
    statusExpiresAt: null,
  }
}

export function avatarUrlOf(
  row: Pick<UserRow, 'id' | 'avatar_key' | 'avatar_updated_at'>,
): string | null {
  if (!row.avatar_key) return null
  return `/api/users/${row.id}/avatar?v=${encodeURIComponent(row.avatar_updated_at ?? '')}`
}

export function workspaceIconUrl(
  row: Pick<WorkspaceRow, 'id' | 'icon_key' | 'icon_updated_at'>,
): string | null {
  if (!row.icon_key) return null
  return `/api/workspaces/${row.id}/icon?v=${encodeURIComponent(row.icon_updated_at ?? '')}`
}

function appearanceOf(row: UserRow): AppearancePreferences {
  const themes: ThemePreference[] = ['system', 'light', 'dark', 'contrast', 'nexo']
  const accents: AccentPreference[] = ['coral', 'forest', 'gold', 'violet']
  const densities: DensityPreference[] = ['comfortable', 'compact']
  const fonts: ChatFontSize[] = ['small', 'medium', 'large']
  return {
    theme: themes.includes(row.appearance_theme as ThemePreference)
      ? (row.appearance_theme as ThemePreference)
      : 'system',
    accent: accents.includes(row.appearance_accent as AccentPreference)
      ? (row.appearance_accent as AccentPreference)
      : 'coral',
    density: densities.includes(row.appearance_density as DensityPreference)
      ? (row.appearance_density as DensityPreference)
      : 'comfortable',
    chatFontSize: fonts.includes(row.appearance_chat_font as ChatFontSize)
      ? (row.appearance_chat_font as ChatFontSize)
      : 'medium',
  }
}

export function toUser(row: UserRow): User {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    title: row.title,
    bio: row.bio,
    ...visibleStatus(row),
    avatarColor: row.avatar_color,
    avatarUrl: avatarUrlOf(row),
    isAgent: row.is_agent === 1,
    dndUntil: activeDndUntil(row),
    appearance: appearanceOf(row),
    createdAt: row.created_at,
  }
}

export function toUserSummary(row: UserRow): UserSummary {
  return {
    id: row.id,
    name: row.name,
    title: row.title,
    bio: row.bio,
    ...visibleStatus(row),
    avatarColor: row.avatar_color,
    avatarUrl: avatarUrlOf(row),
    isAgent: row.is_agent === 1,
    dndUntil: activeDndUntil(row),
  }
}

export function toWorkspaceInfo(row: WorkspaceRow): WorkspaceInfo {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    inviteCode: row.invite_code,
    color: row.color,
    iconUrl: workspaceIconUrl(row),
    allowMemberChannelCreation: row.allow_member_channel_creation === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
  }
}

export function listFavoriteIds(db: Db, workspaceId: string, userId: string): string[] {
  return all<{ channel_id: string }>(
    db,
    `SELECT cf.channel_id FROM channel_favorites cf
     JOIN channels c ON c.id = cf.channel_id AND c.workspace_id = cf.workspace_id
     JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = cf.user_id
     JOIN workspace_members wm ON wm.workspace_id = c.workspace_id AND wm.user_id = cf.user_id
       AND wm.suspended_at IS NULL
     WHERE cf.workspace_id = ? AND cf.user_id = ?
     ORDER BY cf.position ASC, cf.created_at ASC`,
    workspaceId,
    userId,
  ).map((row) => row.channel_id)
}

export function listCustomEmojis(db: Db, workspaceId: string): CustomEmoji[] {
  return all<CustomEmojiRow>(
    db,
    'SELECT * FROM custom_emojis WHERE workspace_id = ? ORDER BY name COLLATE NOCASE ASC',
    workspaceId,
  ).map((row) => ({
    id: row.id,
    name: row.name,
    url: `/api/workspaces/${row.workspace_id}/emojis/${row.id}/image?v=${encodeURIComponent(row.created_at)}`,
    createdAt: row.created_at,
  }))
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
    'SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ? AND suspended_at IS NULL',
    workspaceId,
    userId,
  )
}

export function getMembershipAny(
  db: Db,
  workspaceId: string,
  userId: string,
): MembershipRecord | undefined {
  return get<MembershipRecord>(
    db,
    'SELECT role, suspended_at FROM workspace_members WHERE workspace_id = ? AND user_id = ?',
    workspaceId,
    userId,
  )
}

export function requireWorkspaceMember(db: Db, workspaceId: string, userId: string): MembershipRow {
  const membership = getMembership(db, workspaceId, userId)
  if (!membership) throw new HttpError(404, 'Espacio no encontrado o sin acceso.')
  return membership
}

export function requireWorkspaceAdmin(db: Db, workspaceId: string, userId: string): MembershipRow {
  const membership = requireWorkspaceMember(db, workspaceId, userId)
  if (membership.role !== 'owner' && membership.role !== 'admin') {
    throw new HttpError(403, 'Solo los administradores pueden hacer esto.')
  }
  return membership
}

export function getChannelById(db: Db, id: string): ChannelRow | undefined {
  return get<ChannelRow>(db, 'SELECT * FROM channels WHERE id = ?', id)
}

export function isChannelMember(db: Db, channelId: string, userId: string): boolean {
  const row = get<{ present: number }>(
    db,
    `SELECT 1 AS present FROM channel_members cm
     JOIN channels c ON c.id = cm.channel_id
     JOIN workspace_members wm ON wm.workspace_id = c.workspace_id AND wm.user_id = cm.user_id
     WHERE cm.channel_id = ? AND cm.user_id = ? AND wm.suspended_at IS NULL`,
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
    `SELECT cm.user_id FROM channel_members cm
     JOIN channels c ON c.id = cm.channel_id
     JOIN workspace_members wm ON wm.workspace_id = c.workspace_id AND wm.user_id = cm.user_id
     WHERE cm.channel_id = ? AND wm.suspended_at IS NULL`,
    channelId,
  ).map((row) => row.user_id)
}

export function getWorkspaceMemberIds(db: Db, workspaceId: string): string[] {
  return all<{ user_id: string }>(
    db,
    'SELECT user_id FROM workspace_members WHERE workspace_id = ? AND suspended_at IS NULL',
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

export function dmGroupColor(seed: string): string {
  let hash = 0
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return DM_GROUP_COLORS[hash % DM_GROUP_COLORS.length] ?? DM_GROUP_COLORS[0]
}

function firstNameOf(name: string): string {
  return name.trim().split(/\s+/)[0] || name
}

export interface DmDisplayInfo {
  /** Nombre visible para quien mira: el de la otra persona o el del grupo. */
  name: string
  color: string | null
  user: UserSummary | null
  group: boolean
}

/** Resuelve el nombre y el color visibles de un mensaje directo (1:1 o de grupo). */
export function resolveDmDisplay(db: Db, row: ChannelRow, viewerId: string): DmDisplayInfo {
  if (row.dm_group === 1) {
    const others = all<{ id: string; name: string }>(
      db,
      `SELECT u.id AS id, u.name AS name FROM channel_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.channel_id = ? AND cm.user_id != ?
       ORDER BY cm.joined_at ASC, lower(u.name) ASC`,
      row.id,
      viewerId,
    )
    const generated =
      others.length > 0 ? others.map((other) => firstNameOf(other.name)).join(', ') : 'Grupo'
    const custom = row.dm_name.trim()
    return {
      name: (custom || generated).slice(0, 60),
      color: row.dm_color.trim() || dmGroupColor(row.id),
      user: null,
      group: true,
    }
  }
  const other = getDmOtherUser(db, row.id, viewerId)
  return {
    name: other?.name ?? 'Mensaje directo',
    color: other?.avatar_color ?? null,
    user: other ? toUserSummary(other) : null,
    group: false,
  }
}

export function dmOwnerIdOf(db: Db, channelId: string): string | null {
  return (
    get<{ user_id: string }>(
      db,
      `SELECT cm.user_id FROM channel_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.channel_id = ? AND cm.role = 'owner'
       ORDER BY cm.joined_at ASC LIMIT 1`,
      channelId,
    )?.user_id ?? null
  )
}

export function messageMentionsUser(content: string, name: string): boolean {
  const first = name.trim().split(/\s+/)[0]
  if (!first) return false
  const escaped = first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[^\\p{L}\\p{N}_@])@${escaped}(?![\\p{L}\\p{N}_])`, 'iu').test(content)
}

/** Agentes silenciados por una persona en un espacio. */
export function mutedAgentIdsFor(db: Db, workspaceId: string, userId: string): string[] {
  const row = get<{ muted_agents: string }>(
    db,
    'SELECT muted_agents FROM notification_preferences WHERE workspace_id = ? AND user_id = ?',
    workspaceId,
    userId,
  )
  if (!row?.muted_agents) return []
  try {
    const parsed: unknown = JSON.parse(row.muted_agents)
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string')
      : []
  } catch {
    return []
  }
}

/** Nivel efectivo de un canal: su ajuste propio o, si no lo tiene, el del espacio. */
export function effectiveChannelMode(
  db: Db,
  workspaceId: string,
  userId: string,
  channelId: string,
): NotificationMode {
  const override = get<{ mode: string }>(
    db,
    `SELECT mode FROM notification_overrides
     WHERE workspace_id = ? AND user_id = ? AND scope_type = 'channel' AND scope_id = ?`,
    workspaceId,
    userId,
    channelId,
  )
  if (override)
    return override.mode === 'muted' ? 'none' : override.mode === 'all' ? 'all' : 'mentions'
  const preference = get<{ mode: NotificationMode }>(
    db,
    'SELECT mode FROM notification_preferences WHERE workspace_id = ? AND user_id = ?',
    workspaceId,
    userId,
  )
  return preference?.mode ?? 'mentions'
}

function exclusionClause(
  column: string,
  muted: readonly string[],
): { sql: string; params: string[] } {
  if (muted.length === 0) return { sql: '', params: [] }
  return {
    sql: `AND ${column} NOT IN (${muted.map(() => '?').join(', ')})`,
    params: [...muted],
  }
}

function unreadCountForChannel(
  db: Db,
  workspaceId: string,
  channelId: string,
  userId: string,
  lastReadSeq: number,
): number {
  const excluded = exclusionClause('user_id', mutedAgentIdsFor(db, workspaceId, userId))
  const row = get<{ count: number }>(
    db,
    `SELECT COUNT(*) AS count FROM messages
     WHERE channel_id = ? AND seq > ? AND user_id != ? AND deleted_at IS NULL ${excluded.sql}`,
    channelId,
    lastReadSeq,
    userId,
    ...excluded.params,
  )
  return row?.count ?? 0
}

function firstUnreadSeqForChannel(
  db: Db,
  workspaceId: string,
  channelId: string,
  userId: string,
  lastReadSeq: number,
): number | null {
  const excluded = exclusionClause('user_id', mutedAgentIdsFor(db, workspaceId, userId))
  const row = get<{ seq: number | null }>(
    db,
    `SELECT MIN(seq) AS seq FROM messages
     WHERE channel_id = ? AND seq > ? AND user_id != ? AND deleted_at IS NULL
       AND parent_id IS NULL ${excluded.sql}`,
    channelId,
    lastReadSeq,
    userId,
    ...excluded.params,
  )
  return row?.seq ?? null
}

export function serializeChannelSummary(db: Db, row: ChannelRow, viewerId: string): ChannelSummary {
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
  const accessRoleIds: string[] = []
  const accessUserIds: string[] = []
  if (row.kind === 'private') {
    const access = getChannelAccess(db, row.id)
    accessRoleIds.push(...access.roleIds)
    accessUserIds.push(...access.userIds)
  }
  const permissionOverrides: ChannelPermissionOverrides = parseChannelPermissionOverrides(
    row.permission_overrides,
  )
  const myPermissions: Record<ChannelPermissionKey, boolean> = getChannelAbilityMap(
    db,
    row,
    viewerId,
  )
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

  const dmInfo = row.kind === 'dm' ? resolveDmDisplay(db, row, viewerId) : null
  const dmUser = dmInfo?.user ?? null

  let lastMessagePreview: string | null = null
  if (lastMessage) {
    const clean = lastMessage.content.replace(/\s+/g, ' ').trim()
    lastMessagePreview = clean ? clean.slice(0, 120) : 'Archivo adjunto'
  }
  const unreadCount = membership
    ? unreadCountForChannel(db, row.workspace_id, row.id, viewerId, lastReadSeq)
    : 0
  const firstUnreadSeq =
    membership && unreadCount > 0
      ? firstUnreadSeqForChannel(db, row.workspace_id, row.id, viewerId, lastReadSeq)
      : null
  let hasUnreadMentions = false
  if (
    membership &&
    unreadCount > 0 &&
    effectiveChannelMode(db, row.workspace_id, viewerId, row.id) !== 'none'
  ) {
    const viewer = getUserById(db, viewerId)
    if (viewer) {
      const firstName = viewer.name.trim().split(/\s+/)[0] ?? ''
      const excluded = exclusionClause('user_id', mutedAgentIdsFor(db, row.workspace_id, viewerId))
      const candidates = firstName
        ? all<{ content: string }>(
            db,
            `SELECT content FROM messages
             WHERE channel_id = ? AND seq > ? AND user_id != ? AND deleted_at IS NULL
               AND (content LIKE ? ESCAPE '\\' OR content LIKE '%@aqu%'
                 OR content LIKE '%@canal%' OR content LIKE '%@channel%')
               ${excluded.sql}
             ORDER BY seq DESC LIMIT 200`,
            row.id,
            lastReadSeq,
            viewerId,
            `%@${firstName.replace(/[\\%_]/g, (character) => `\\${character}`)}%`,
            ...excluded.params,
          )
        : []
      hasUnreadMentions = candidates.some(
        (candidate) =>
          messageMentionsUser(candidate.content, viewer.name) ||
          detectBroadcastMention(candidate.content) !== null,
      )
    }
  }

  const dmGroup = row.kind === 'dm' && row.dm_group === 1
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: dmInfo ? dmInfo.name : row.name,
    description: dmInfo
      ? dmGroup
        ? `Grupo · ${memberCount} ${memberCount === 1 ? 'persona' : 'personas'}`
        : dmUser?.title || 'Mensaje directo'
      : row.description,
    kind: row.kind,
    channelType: row.channel_type,
    postPermission: row.post_permission,
    color: row.color,
    createdBy: row.created_by,
    createdAt: row.created_at,
    archived: Boolean(row.archived_at),
    archivedAt: row.archived_at,
    isMember: Boolean(membership),
    memberIds,
    memberCount,
    pinnedCount,
    lastSeq: row.last_seq,
    lastReadSeq,
    unreadCount,
    hasUnreadMentions,
    firstUnreadSeq,
    dmUserId: dmUser?.id ?? null,
    dmUser,
    dmGroup,
    dmColor: dmGroup ? (dmInfo?.color ?? null) : null,
    dmName: dmGroup ? row.dm_name.trim() || null : null,
    dmOwnerId: dmGroup ? dmOwnerIdOf(db, row.id) : null,
    permissionOverrides,
    accessRoleIds,
    accessUserIds,
    myPermissions,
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
    `SELECT w.*, wm.role AS member_role      FROM workspace_members wm
     JOIN workspaces w ON w.id = wm.workspace_id
     WHERE wm.user_id = ? AND wm.suspended_at IS NULL
     ORDER BY wm.joined_at ASC`,
    userId,
  )
  return rows.map((row) => {
    const memberCount =
      get<{ count: number }>(
        db,
        'SELECT COUNT(*) AS count FROM workspace_members WHERE workspace_id = ? AND suspended_at IS NULL',
        row.id,
      )?.count ?? 0
    const muted = mutedAgentIdsFor(db, row.id, userId)
    const unreadExcluded = exclusionClause('m.user_id', muted)
    const unread = get<{ count: number }>(
      db,
      `SELECT COUNT(*) AS count FROM messages m
       JOIN channels c ON c.id = m.channel_id
       JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = ?
       WHERE c.workspace_id = ? AND m.seq > cm.last_read_seq
         AND m.user_id != ? AND m.deleted_at IS NULL ${unreadExcluded.sql}`,
      userId,
      row.id,
      userId,
      ...unreadExcluded.params,
    )
    const viewer = getUserById(db, userId)
    const mentionRows = viewer
      ? all<{ content: string; channel_id: string }>(
          db,
          `SELECT m.content, m.channel_id FROM messages m
           JOIN channels c ON c.id = m.channel_id
           JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = ?
           WHERE c.workspace_id = ? AND m.seq > cm.last_read_seq
             AND m.user_id != ? AND m.deleted_at IS NULL
             AND (m.content LIKE ? ESCAPE '\\' OR m.content LIKE '%@aqu%'
               OR m.content LIKE '%@canal%' OR m.content LIKE '%@channel%')
             ${unreadExcluded.sql}
           LIMIT 400`,
          userId,
          row.id,
          userId,
          `%@${(viewer.name.trim().split(/\s+/)[0] ?? '').replace(/[\\%_]/g, (character) => `\\${character}`)}%`,
          ...unreadExcluded.params,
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
        viewer &&
          mentionRows.some(
            (mention) =>
              effectiveChannelMode(db, row.id, userId, mention.channel_id) !== 'none' &&
              (messageMentionsUser(mention.content, viewer.name) ||
                detectBroadcastMention(mention.content) !== null),
          ),
      ),
      color: row.color,
      iconUrl: workspaceIconUrl(row),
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
     WHERE c.workspace_id = ? AND c.kind = 'public' AND c.archived_at IS NULL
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
     WHERE wm.workspace_id = ? AND wm.suspended_at IS NULL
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
      roleIds: getMemberRoleIds(db, workspace.id, row.id),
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
  const channels = channelRows.map((row) => serializeChannelSummary(db, row, viewerId))
  const dms = dmRows.map((row) => serializeChannelSummary(db, row, viewerId))
  const accessibleIds = new Set([...channels, ...dms].map((channel) => channel.id))
  const favorites = listFavoriteIds(db, workspace.id, viewerId).filter((id) =>
    accessibleIds.has(id),
  )
  const draftRows = all<{
    channel_id: string
    thread_id: string
    content: string
    updated_at: string
  }>(
    db,
    `SELECT d.channel_id, d.thread_id, d.content, d.updated_at FROM drafts d
     JOIN channels c ON c.id = d.channel_id
     JOIN channel_members cm ON cm.channel_id = d.channel_id AND cm.user_id = d.user_id
     WHERE d.workspace_id = ? AND d.user_id = ?
     ORDER BY d.updated_at DESC LIMIT 100`,
    workspace.id,
    viewerId,
  )
  const drafts: DraftSummary[] = draftRows.map((row) => {
    const clean = row.content.replace(/\s+/g, ' ').trim()
    return {
      channelId: row.channel_id,
      threadId: row.thread_id || null,
      preview: clean.length > 90 ? `${clean.slice(0, 89)}…` : clean,
      updatedAt: row.updated_at,
    }
  })

  return {
    workspace: toWorkspaceInfo(workspace),
    channels,
    dms,
    discover: discoverRows.map((row) => serializeChannelSummary(db, row, viewerId)),
    members,
    roles: listWorkspaceRoles(db, workspace.id),
    myPermissions: getEffectiveWorkspacePermissions(db, workspace.id, viewerId),
    onlineUserIds: onlineUserIds.filter((id) => memberIds.has(id)),
    favorites,
    emojis: listCustomEmojis(db, workspace.id),
    drafts,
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
  flags?: { pinned: boolean; saved: boolean; tag?: string; note?: string },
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
  let saved = flags?.saved
  let savedTag = flags?.tag
  let savedNote = flags?.note
  if (saved === undefined) {
    const savedRow = get<{ tag: string; note: string }>(
      db,
      'SELECT tag, note FROM saved_messages WHERE message_id = ? AND user_id = ?',
      row.id,
      viewerId,
    )
    saved = Boolean(savedRow)
    savedTag = savedRow?.tag ?? ''
    savedNote = savedRow?.note ?? ''
  } else if (saved) {
    savedTag = flags?.tag ?? ''
    savedNote = flags?.note ?? ''
  }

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
    ...(saved ? { savedTag: savedTag ?? '', savedNote: savedNote ?? '' } : {}),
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
  const savedRows = all<{ message_id: string; tag: string; note: string }>(
    db,
    `SELECT message_id, tag, note FROM saved_messages WHERE user_id = ? AND message_id IN (${placeholders})`,
    viewerId,
    ...ids,
  )
  const savedMap = new Map(savedRows.map((row) => [row.message_id, row]))
  return rows.map((row) => {
    const saved = savedMap.get(row.id)
    return serializeMessage(db, row, viewerId, {
      pinned: pinnedIds.has(row.id),
      saved: Boolean(saved),
      tag: saved?.tag ?? '',
      note: saved?.note ?? '',
    })
  })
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

export function getMessageDetail(
  db: Db,
  messageId: string,
  viewerId: string,
): MessageDetailResponse {
  const row = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', messageId)
  if (!row || row.deleted_at) throw new HttpError(404, 'Mensaje no encontrado.')
  const channel = requireChannelMember(db, row.channel_id, viewerId)
  return {
    message: serializeMessage(db, row, viewerId),
    channel: toActivityChannel(db, channel, viewerId),
  }
}

export function toActivityChannel(db: Db, channel: ChannelRow, viewerId: string): ActivityChannel {
  const dmInfo = channel.kind === 'dm' ? resolveDmDisplay(db, channel, viewerId) : null
  return {
    id: channel.id,
    name: dmInfo ? dmInfo.name : channel.name,
    kind: channel.kind,
    channelType: channel.channel_type,
    dmUserId: dmInfo?.user?.id ?? null,
    dmGroup: dmInfo?.group ?? false,
    dmColor: dmInfo?.group ? dmInfo.color : null,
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

export interface SaveMessageOptions {
  saved?: boolean
  tag?: string
  note?: string
}

export function setMessageSaved(
  db: Db,
  messageId: string,
  viewerId: string,
  input: SaveMessageOptions | boolean = {},
): { saved: boolean; channelId: string; tag: string; note: string } {
  const options: SaveMessageOptions = typeof input === 'boolean' ? { saved: input } : input
  const row = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', messageId)
  if (!row) throw new HttpError(404, 'Mensaje no encontrado.')
  requireChannelMember(db, row.channel_id, viewerId)
  if (row.deleted_at) throw new HttpError(400, 'No puedes guardar un mensaje eliminado.')
  const existing = get<{ tag: string; note: string }>(
    db,
    'SELECT tag, note FROM saved_messages WHERE message_id = ? AND user_id = ?',
    messageId,
    viewerId,
  )
  const next = options.saved ?? !existing
  const tag = (options.tag ?? existing?.tag ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
  const note = (options.note ?? existing?.note ?? '').trim().slice(0, 200)
  const now = new Date().toISOString()
  if (next && !existing) {
    run(
      db,
      'INSERT INTO saved_messages (user_id, message_id, workspace_id, created_at, tag, note, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      viewerId,
      messageId,
      row.workspace_id,
      now,
      tag,
      note,
      now,
    )
  } else if (next && existing) {
    run(
      db,
      'UPDATE saved_messages SET tag = ?, note = ?, updated_at = ? WHERE message_id = ? AND user_id = ?',
      tag,
      note,
      now,
      messageId,
      viewerId,
    )
  } else if (!next && existing) {
    run(db, 'DELETE FROM saved_messages WHERE message_id = ? AND user_id = ?', messageId, viewerId)
  }
  return {
    saved: next,
    channelId: row.channel_id,
    tag: next ? tag : '',
    note: next ? note : '',
  }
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
  options: { query?: string; tag?: string } = {},
): SavedMessagesResponse {
  const clauses = ['s.user_id = ?', 's.workspace_id = ?', 'm.deleted_at IS NULL', 'cm.user_id = ?']
  const params: Array<string | number> = [viewerId, workspaceId, viewerId]
  const tagFilter = (options.tag ?? '').trim()
  if (tagFilter) {
    clauses.push('s.tag = ?')
    params.push(tagFilter)
  }
  const text = (options.query ?? '').trim()
  if (text) {
    const escaped = text.replace(/[\\%_]/g, (character) => `\\${character}`)
    const pattern = `%${escaped}%`
    clauses.push(
      "(m.content LIKE ? ESCAPE '\\' OR s.tag LIKE ? ESCAPE '\\' OR s.note LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')",
    )
    params.push(pattern, pattern, pattern, pattern)
  }
  const rows = all<MessageRow & { saved_tag: string; saved_note: string; saved_at: string }>(
    db,
    `SELECT m.*, s.tag AS saved_tag, s.note AS saved_note,
            COALESCE(NULLIF(s.updated_at, ''), s.created_at) AS saved_at
     FROM saved_messages s
     JOIN messages m ON m.id = s.message_id
     JOIN channel_members cm ON cm.channel_id = m.channel_id
     JOIN users u ON u.id = m.user_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY saved_at DESC, s.created_at DESC
     LIMIT 200`,
    ...params,
  )
  const messages = serializeMessages(db, rows, viewerId)
  const items: SavedMessage[] = []
  messages.forEach((message, index) => {
    const row = rows[index]
    if (!row) return
    const channel = getChannelById(db, row.channel_id)
    if (!channel) return
    items.push({
      message,
      channel: toActivityChannel(db, channel, viewerId),
      tag: row.saved_tag,
      note: row.saved_note,
      savedAt: row.saved_at,
    })
  })
  const tags = all<{ tag: string }>(
    db,
    `SELECT DISTINCT s.tag AS tag FROM saved_messages s
     JOIN messages m ON m.id = s.message_id
     JOIN channel_members cm ON cm.channel_id = m.channel_id
     WHERE s.user_id = ? AND s.workspace_id = ? AND m.deleted_at IS NULL
       AND cm.user_id = ? AND s.tag != ''
     ORDER BY s.tag COLLATE NOCASE ASC`,
    viewerId,
    workspaceId,
    viewerId,
  ).map((row) => row.tag)
  return { items, tags }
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

  const muted = mutedAgentIdsFor(db, workspace.id, viewerId)
  const mentionExcluded = exclusionClause('m.user_id', muted)
  const plainExcluded = exclusionClause('user_id', muted)
  const mentionRows = all<MessageRow>(
    db,
    `SELECT m.* FROM messages m
     JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = ?
     WHERE m.workspace_id = ? AND m.deleted_at IS NULL AND m.user_id != ?
       AND m.content LIKE ? ESCAPE '\\' ${mentionExcluded.sql}
     ORDER BY m.created_at DESC, m.seq DESC
     LIMIT 80`,
    viewerId,
    workspace.id,
    viewerId,
    `%@${firstName.replace(/[\\%_]/g, (character) => `\\${character}`)}%`,
    ...mentionExcluded.params,
  )
  let mentionCount = 0
  for (const row of mentionRows) {
    if (!messageMentionsUser(row.content, viewer.name)) continue
    const channel = channels.get(row.channel_id)
    if (!channel || seen.has(row.id)) continue
    if (effectiveChannelMode(db, workspace.id, viewerId, channel.id) === 'none') continue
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
       ${plainExcluded.sql} ORDER BY seq DESC LIMIT 1`,
      root.id,
      viewerId,
      ...plainExcluded.params,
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
       ${plainExcluded.sql} ORDER BY seq DESC LIMIT 1`,
      channel.id,
      channel.last_read_seq,
      viewerId,
      ...plainExcluded.params,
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
