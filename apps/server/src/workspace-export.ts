import { createReadStream, existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { AppConfig } from './config.js'
import { all, type Db, get } from './db.js'
import { HttpError } from './errors.js'
import type { CustomEmojiRow, FileRow, MessageRow, UserRow, WorkspaceRow } from './store.js'
import { createZipStream, type ZipSource } from './zip.js'

export const EXPORT_FORMAT = 'nexo-workspace-export'
export const EXPORT_VERSION = 1
export const EXPORT_FILE_NAME = 'export.json'

export const IMPORT_MAX_UPLOAD_BYTES = 512 * 1024 * 1024
export const IMPORT_MAX_ENTRIES = 100_000
export const IMPORT_MAX_JSON_BYTES = 128 * 1024 * 1024
export const IMPORT_MAX_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024

const SAFE_STORAGE_KEY = /^[A-Za-z0-9_-]{1,120}$/
const SAFE_FILE_KEY = /^[A-Za-z0-9._-]{1,160}$/

function safeStorageKey(value: string | null): string | null {
  return value && SAFE_STORAGE_KEY.test(value) ? value : null
}

function safeFileKey(value: string | null): string | null {
  return value && SAFE_FILE_KEY.test(value) && value !== '.' && value !== '..' ? value : null
}

function nullableText(value: string | null): string | null {
  return value ?? null
}

function avatarMeta(
  config: AppConfig,
  row: Pick<UserRow, 'avatar_key' | 'avatar_mime' | 'avatar_updated_at'>,
): { key: string; mime: string; updatedAt: string } | null {
  const key = safeFileKey(row.avatar_key)
  if (!key || !row.avatar_mime || !row.avatar_updated_at) return null
  if (!existsSync(path.join(config.uploadsDir, 'avatars', key))) return null
  return { key, mime: row.avatar_mime, updatedAt: row.avatar_updated_at }
}

function workspaceIconMeta(
  config: AppConfig,
  workspace: Pick<WorkspaceRow, 'icon_key' | 'icon_mime' | 'icon_updated_at'>,
): { key: string; mime: string; updatedAt: string } | null {
  const key = safeFileKey(workspace.icon_key)
  if (!key || !workspace.icon_mime || !workspace.icon_updated_at) return null
  if (!existsSync(path.join(config.uploadsDir, 'workspace-icons', key))) return null
  return { key, mime: workspace.icon_mime, updatedAt: workspace.icon_updated_at }
}

interface ExportPlan {
  createdAt: string
  workspaceJson: Record<string, unknown>
  tables: Array<[string, Iterable<unknown>]>
  binaries: Array<{ archivePath: string; filePath: string; modified: Date }>
}

function buildExportPlan(
  deps: { db: Db; config: AppConfig; now: () => Date },
  workspaceId: string,
): ExportPlan {
  const { db, config } = deps
  const workspace = get<WorkspaceRow>(db, 'SELECT * FROM workspaces WHERE id = ?', workspaceId)
  if (!workspace) throw new HttpError(404, 'Espacio no encontrado.')
  const exportedAt = deps.now().toISOString()

  const binaryMap = new Map<string, { filePath: string; modified: Date }>()
  const addBinary = (archivePath: string, filePath: string): void => {
    if (binaryMap.has(archivePath) || !existsSync(filePath)) return
    binaryMap.set(archivePath, { filePath, modified: statSync(filePath).mtime })
  }

  // Reunimos todos los perfiles necesarios (miembros actuales y autores antiguos).
  const userIds = new Set<string>()
  const collectIds = (rows: Array<Record<string, unknown>>, ...columns: string[]): void => {
    for (const row of rows) {
      for (const column of columns) {
        const value = row[column]
        if (typeof value === 'string' && value) userIds.add(value)
      }
    }
  }
  collectIds(
    all<Record<string, unknown>>(
      db,
      'SELECT user_id, suspended_by FROM workspace_members WHERE workspace_id = ?',
      workspaceId,
    ),
    'user_id',
    'suspended_by',
  )
  userIds.add(workspace.created_by)
  collectIds(
    all<Record<string, unknown>>(
      db,
      'SELECT created_by, archived_by FROM channels WHERE workspace_id = ?',
      workspaceId,
    ),
    'created_by',
    'archived_by',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      `SELECT cm.user_id FROM channel_members cm
       JOIN channels c ON c.id = cm.channel_id WHERE c.workspace_id = ?`,
      workspaceId,
    ),
    'user_id',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      'SELECT user_id FROM channel_favorites WHERE workspace_id = ?',
      workspaceId,
    ),
    'user_id',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      'SELECT user_id FROM messages WHERE workspace_id = ?',
      workspaceId,
    ),
    'user_id',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      `SELECT r.user_id FROM reactions r JOIN messages m ON m.id = r.message_id
       WHERE m.workspace_id = ?`,
      workspaceId,
    ),
    'user_id',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      'SELECT uploader_id FROM files WHERE workspace_id = ?',
      workspaceId,
    ),
    'uploader_id',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      `SELECT pm.pinned_by FROM pinned_messages pm
       JOIN channels c ON c.id = pm.channel_id WHERE c.workspace_id = ?`,
      workspaceId,
    ),
    'pinned_by',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      'SELECT user_id FROM saved_messages WHERE workspace_id = ?',
      workspaceId,
    ),
    'user_id',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      'SELECT created_by FROM custom_emojis WHERE workspace_id = ?',
      workspaceId,
    ),
    'created_by',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      'SELECT created_by FROM forum_topics WHERE workspace_id = ?',
      workspaceId,
    ),
    'created_by',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      `SELECT fs.user_id FROM forum_subscriptions fs
       JOIN forum_topics ft ON ft.id = fs.topic_id WHERE ft.workspace_id = ?`,
      workspaceId,
    ),
    'user_id',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      'SELECT created_by, updated_by FROM notes WHERE workspace_id = ?',
      workspaceId,
    ),
    'created_by',
    'updated_by',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      `SELECT nv.author_id FROM note_versions nv JOIN notes n ON n.id = nv.note_id
       WHERE n.workspace_id = ?`,
      workspaceId,
    ),
    'author_id',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      'SELECT created_by FROM lists WHERE workspace_id = ?',
      workspaceId,
    ),
    'created_by',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      `SELECT lr.created_by FROM list_rows lr JOIN lists l ON l.id = lr.list_id
       WHERE l.workspace_id = ?`,
      workspaceId,
    ),
    'created_by',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      `SELECT lrc.author_id FROM list_row_comments lrc
       JOIN list_rows lr ON lr.id = lrc.row_id
       JOIN lists l ON l.id = lr.list_id WHERE l.workspace_id = ?`,
      workspaceId,
    ),
    'author_id',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      'SELECT user_id, created_by FROM agents WHERE workspace_id = ?',
      workspaceId,
    ),
    'user_id',
    'created_by',
  )
  collectIds(
    all<Record<string, unknown>>(
      db,
      'SELECT agent_id FROM agent_approval_rules WHERE workspace_id = ?',
      workspaceId,
    ),
    'agent_id',
  )
  const allUsers = all<UserRow>(db, 'SELECT * FROM users ORDER BY created_at ASC, id ASC')
  const users = allUsers
    .filter((row) => userIds.has(row.id))
    .map((row) => {
      const avatar = avatarMeta(config, row)
      return {
        id: row.id,
        email: row.email,
        name: row.name,
        title: row.title,
        bio: row.bio,
        statusEmoji: row.status_emoji,
        statusText: row.status_text,
        statusExpiresAt: nullableText(row.status_expires_at),
        avatarColor: row.avatar_color,
        isAgent: row.is_agent === 1,
        createdAt: row.created_at,
        avatar,
      }
    })
  for (const user of users) {
    if (user.avatar) {
      addBinary(
        `uploads/avatars/${user.avatar.key}`,
        path.join(config.uploadsDir, 'avatars', user.avatar.key),
      )
    }
  }

  const members = all<{
    user_id: string
    role: string
    joined_at: string
    suspended_at: string | null
    suspended_by: string | null
  }>(
    db,
    `SELECT user_id, role, joined_at, suspended_at, suspended_by
     FROM workspace_members WHERE workspace_id = ? ORDER BY joined_at ASC, user_id ASC`,
    workspaceId,
  ).map((row) => ({
    userId: row.user_id,
    role: row.role,
    joinedAt: row.joined_at,
    suspendedAt: nullableText(row.suspended_at),
    suspendedBy: nullableText(row.suspended_by),
  }))

  const agents = all<{
    user_id: string
    description: string
    adapter_name: string | null
    adapter_version: string | null
    created_by: string | null
    created_at: string
    updated_at: string
    test_mode: number
    max_turns_per_hour: number
    max_turns_per_day: number
    max_tokens_per_day: number
    max_cost_per_day_usd: number
    turn_timeout_seconds: number
  }>(
    db,
    `SELECT user_id, description, adapter_name, adapter_version, created_by, created_at, updated_at,
            test_mode, max_turns_per_hour, max_turns_per_day, max_tokens_per_day,
            max_cost_per_day_usd, turn_timeout_seconds
     FROM agents WHERE workspace_id = ? ORDER BY created_at ASC, user_id ASC`,
    workspaceId,
  ).map((row) => ({
    userId: row.user_id,
    description: row.description,
    adapterName: nullableText(row.adapter_name),
    adapterVersion: nullableText(row.adapter_version),
    createdBy: nullableText(row.created_by),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    testMode: row.test_mode === 1,
    maxTurnsPerHour: row.max_turns_per_hour,
    maxTurnsPerDay: row.max_turns_per_day,
    maxTokensPerDay: row.max_tokens_per_day,
    maxCostPerDayUsd: row.max_cost_per_day_usd,
    turnTimeoutSeconds: row.turn_timeout_seconds,
  }))

  const agentApprovalRules = all<{
    id: string
    agent_id: string
    channel_id: string
    tool_kind: string
    policy: string
    updated_at: string
  }>(
    db,
    `SELECT id, agent_id, channel_id, tool_kind, policy, updated_at
     FROM agent_approval_rules WHERE workspace_id = ? ORDER BY updated_at ASC, id ASC`,
    workspaceId,
  ).map((row) => ({
    id: row.id,
    agentId: row.agent_id,
    channelId: row.channel_id,
    toolKind: row.tool_kind,
    policy: row.policy,
    updatedAt: row.updated_at,
  }))

  const workspaceIcon = workspaceIconMeta(config, workspace)
  if (workspaceIcon) {
    addBinary(
      `uploads/workspace-icons/${workspaceIcon.key}`,
      path.join(config.uploadsDir, 'workspace-icons', workspaceIcon.key),
    )
  }
  const workspaceJson = {
    id: workspace.id,
    name: workspace.name,
    slug: workspace.slug,
    description: workspace.description,
    color: workspace.color,
    allowMemberChannelCreation: workspace.allow_member_channel_creation === 1,
    createdBy: workspace.created_by,
    createdAt: workspace.created_at,
    updatedAt: workspace.updated_at || workspace.created_at,
    icon: workspaceIcon,
  }

  const channels = all<{
    id: string
    name: string
    description: string
    kind: string
    dm_key: string | null
    dm_group: number
    dm_name: string
    dm_color: string
    created_by: string
    last_seq: number
    created_at: string
    channel_type: string
    post_permission: string
    archived_at: string | null
    archived_by: string | null
  }>(
    db,
    `SELECT id, name, description, kind, dm_key, dm_group, dm_name, dm_color, created_by,
            last_seq, created_at, channel_type, post_permission, archived_at, archived_by
     FROM channels WHERE workspace_id = ? ORDER BY created_at ASC, id ASC`,
    workspaceId,
  ).map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    kind: row.kind,
    dmKey: nullableText(row.dm_key),
    dmGroup: row.dm_group === 1,
    dmName: nullableText(row.dm_name),
    dmColor: nullableText(row.dm_color),
    createdBy: row.created_by,
    lastSeq: row.last_seq,
    createdAt: row.created_at,
    channelType: row.channel_type,
    postPermission: row.post_permission,
    archivedAt: nullableText(row.archived_at),
    archivedBy: nullableText(row.archived_by),
  }))

  const channelMembers = all<{
    channel_id: string
    user_id: string
    role: string
    last_read_seq: number
    joined_at: string
  }>(
    db,
    `SELECT cm.channel_id, cm.user_id, cm.role, cm.last_read_seq, cm.joined_at
     FROM channel_members cm JOIN channels c ON c.id = cm.channel_id
     WHERE c.workspace_id = ? ORDER BY cm.joined_at ASC, cm.channel_id ASC, cm.user_id ASC`,
    workspaceId,
  ).map((row) => ({
    channelId: row.channel_id,
    userId: row.user_id,
    role: row.role,
    lastReadSeq: row.last_read_seq,
    joinedAt: row.joined_at,
  }))

  const channelFavorites = all<{
    user_id: string
    channel_id: string
    position: number
    created_at: string
  }>(
    db,
    `SELECT user_id, channel_id, position, created_at FROM channel_favorites
     WHERE workspace_id = ? ORDER BY user_id ASC, position ASC`,
    workspaceId,
  ).map((row) => ({
    userId: row.user_id,
    channelId: row.channel_id,
    position: row.position,
    createdAt: row.created_at,
  }))

  const fileRows = all<FileRow>(
    db,
    'SELECT * FROM files WHERE workspace_id = ? ORDER BY created_at ASC, id ASC',
    workspaceId,
  )
  const files: Array<Record<string, unknown>> = []
  for (const row of fileRows) {
    const storageKey = safeStorageKey(row.storage_key)
    if (!storageKey) continue
    const filePath = path.join(config.uploadsDir, storageKey)
    if (!existsSync(filePath)) continue
    addBinary(`uploads/${storageKey}`, filePath)
    files.push({
      id: row.id,
      channelId: nullableText(row.channel_id),
      messageId: nullableText(row.message_id),
      uploaderId: row.uploader_id,
      name: row.name,
      mime: row.mime,
      size: row.size,
      storageKey,
      createdAt: row.created_at,
    })
  }

  const pinnedMessages = all<{
    message_id: string
    channel_id: string
    pinned_by: string
    created_at: string
  }>(
    db,
    `SELECT pm.message_id, pm.channel_id, pm.pinned_by, pm.created_at
     FROM pinned_messages pm JOIN channels c ON c.id = pm.channel_id
     WHERE c.workspace_id = ? ORDER BY pm.created_at ASC`,
    workspaceId,
  ).map((row) => ({
    messageId: row.message_id,
    channelId: row.channel_id,
    pinnedBy: row.pinned_by,
    createdAt: row.created_at,
  }))

  const savedMessages = all<{
    user_id: string
    message_id: string
    created_at: string
    tag: string
    note: string
    updated_at: string
  }>(
    db,
    `SELECT user_id, message_id, created_at, tag, note, updated_at
     FROM saved_messages WHERE workspace_id = ? ORDER BY created_at ASC`,
    workspaceId,
  ).map((row) => ({
    userId: row.user_id,
    messageId: row.message_id,
    createdAt: row.created_at,
    tag: row.tag,
    note: row.note,
    updatedAt: row.updated_at,
  }))

  const emojiRows = all<CustomEmojiRow>(
    db,
    'SELECT * FROM custom_emojis WHERE workspace_id = ? ORDER BY created_at ASC, id ASC',
    workspaceId,
  )
  const customEmojis: Array<Record<string, unknown>> = []
  for (const row of emojiRows) {
    const fileKey = safeFileKey(row.file_key)
    if (!fileKey) continue
    const filePath = path.join(config.uploadsDir, 'emojis', fileKey)
    if (!existsSync(filePath)) continue
    addBinary(`uploads/emojis/${fileKey}`, filePath)
    customEmojis.push({
      id: row.id,
      name: row.name,
      normalized: row.normalized,
      mime: row.mime,
      size: row.size,
      fileKey,
      createdBy: nullableText(row.created_by),
      createdAt: row.created_at,
    })
  }

  const forumTopics = all<{
    id: string
    channel_id: string
    message_id: string
    title: string
    state: string
    tags: string
    accepted_reply_id: string | null
    pinned_reply_id: string | null
    created_by: string
    created_at: string
    last_activity_at: string
  }>(
    db,
    `SELECT id, channel_id, message_id, title, state, tags, accepted_reply_id, pinned_reply_id,
            created_by, created_at, last_activity_at
     FROM forum_topics WHERE workspace_id = ? ORDER BY created_at ASC, id ASC`,
    workspaceId,
  ).map((row) => ({
    id: row.id,
    channelId: row.channel_id,
    messageId: row.message_id,
    title: row.title,
    state: row.state,
    tags: row.tags,
    acceptedReplyId: nullableText(row.accepted_reply_id),
    pinnedReplyId: nullableText(row.pinned_reply_id),
    createdBy: row.created_by,
    createdAt: row.created_at,
    lastActivityAt: row.last_activity_at,
  }))

  const forumReplyMeta = all<{
    message_id: string
    topic_id: string
    quote_message_id: string | null
    created_at: string
  }>(
    db,
    `SELECT frm.message_id, frm.topic_id, frm.quote_message_id, frm.created_at
     FROM forum_reply_meta frm JOIN forum_topics ft ON ft.id = frm.topic_id
     WHERE ft.workspace_id = ? ORDER BY frm.created_at ASC`,
    workspaceId,
  ).map((row) => ({
    messageId: row.message_id,
    topicId: row.topic_id,
    quoteMessageId: nullableText(row.quote_message_id),
    createdAt: row.created_at,
  }))

  const forumSubscriptions = all<{
    topic_id: string
    user_id: string
    mode: string
    updated_at: string
  }>(
    db,
    `SELECT fs.topic_id, fs.user_id, fs.mode, fs.updated_at
     FROM forum_subscriptions fs JOIN forum_topics ft ON ft.id = fs.topic_id
     WHERE ft.workspace_id = ? ORDER BY fs.updated_at ASC`,
    workspaceId,
  ).map((row) => ({
    topicId: row.topic_id,
    userId: row.user_id,
    mode: row.mode,
    updatedAt: row.updated_at,
  }))

  const notes = all<{
    id: string
    channel_id: string
    scope_type: string
    scope_id: string
    title: string
    content: string
    version: number
    created_by: string
    updated_by: string | null
    created_at: string
    updated_at: string
  }>(
    db,
    `SELECT id, channel_id, scope_type, scope_id, title, content, version, created_by, updated_by,
            created_at, updated_at
     FROM notes WHERE workspace_id = ? ORDER BY created_at ASC, id ASC`,
    workspaceId,
  ).map((row) => ({
    id: row.id,
    channelId: row.channel_id,
    scopeType: row.scope_type,
    scopeId: row.scope_id,
    title: row.title,
    content: row.content,
    version: row.version,
    createdBy: row.created_by,
    updatedBy: nullableText(row.updated_by),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }))

  const noteVersions = all<{
    id: string
    note_id: string
    version: number
    title: string
    content: string
    author_id: string
    created_at: string
  }>(
    db,
    `SELECT nv.id, nv.note_id, nv.version, nv.title, nv.content, nv.author_id, nv.created_at
     FROM note_versions nv JOIN notes n ON n.id = nv.note_id
     WHERE n.workspace_id = ? ORDER BY nv.note_id ASC, nv.version ASC`,
    workspaceId,
  ).map((row) => ({
    id: row.id,
    noteId: row.note_id,
    version: row.version,
    title: row.title,
    content: row.content,
    authorId: row.author_id,
    createdAt: row.created_at,
  }))

  const lists = all<{
    id: string
    channel_id: string
    title: string
    description: string
    template: string
    created_by: string
    created_at: string
    updated_at: string
  }>(
    db,
    `SELECT id, channel_id, title, description, template, created_by, created_at, updated_at
     FROM lists WHERE workspace_id = ? ORDER BY created_at ASC, id ASC`,
    workspaceId,
  ).map((row) => ({
    id: row.id,
    channelId: row.channel_id,
    title: row.title,
    description: row.description,
    template: row.template,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }))

  const listColumns = all<{
    id: string
    list_id: string
    name: string
    kind: string
    options: string
    position: number
    created_at: string
  }>(
    db,
    `SELECT lc.id, lc.list_id, lc.name, lc.kind, lc.options, lc.position, lc.created_at
     FROM list_columns lc JOIN lists l ON l.id = lc.list_id
     WHERE l.workspace_id = ? ORDER BY lc.list_id ASC, lc.position ASC, lc.id ASC`,
    workspaceId,
  ).map((row) => ({
    id: row.id,
    listId: row.list_id,
    name: row.name,
    kind: row.kind,
    options: row.options,
    position: row.position,
    createdAt: row.created_at,
  }))

  const listRows = all<{
    id: string
    list_id: string
    position: number
    due_date: string | null
    created_by: string | null
    created_at: string
    updated_at: string
  }>(
    db,
    `SELECT lr.id, lr.list_id, lr.position, lr.due_date, lr.created_by, lr.created_at, lr.updated_at
     FROM list_rows lr JOIN lists l ON l.id = lr.list_id
     WHERE l.workspace_id = ? ORDER BY lr.list_id ASC, lr.position ASC, lr.id ASC`,
    workspaceId,
  ).map((row) => ({
    id: row.id,
    listId: row.list_id,
    position: row.position,
    dueDate: nullableText(row.due_date),
    createdBy: nullableText(row.created_by),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }))

  const listCells = all<{
    row_id: string
    column_id: string
    value: string
    updated_at: string
  }>(
    db,
    `SELECT lcell.row_id, lcell.column_id, lcell.value, lcell.updated_at
     FROM list_cells lcell JOIN list_rows lr ON lr.id = lcell.row_id
     JOIN lists l ON l.id = lr.list_id WHERE l.workspace_id = ?
     ORDER BY lcell.row_id ASC, lcell.column_id ASC`,
    workspaceId,
  ).map((row) => ({
    rowId: row.row_id,
    columnId: row.column_id,
    value: row.value,
    updatedAt: row.updated_at,
  }))

  const listRowComments = all<{
    id: string
    row_id: string
    author_id: string
    content: string
    created_at: string
  }>(
    db,
    `SELECT lrc.id, lrc.row_id, lrc.author_id, lrc.content, lrc.created_at
     FROM list_row_comments lrc JOIN list_rows lr ON lr.id = lrc.row_id
     JOIN lists l ON l.id = lr.list_id WHERE l.workspace_id = ?
     ORDER BY lrc.created_at ASC, lrc.id ASC`,
    workspaceId,
  ).map((row) => ({
    id: row.id,
    rowId: row.row_id,
    authorId: row.author_id,
    content: row.content,
    createdAt: row.created_at,
  }))

  function* iterateMessages(): Generator<Record<string, unknown>> {
    const statement = db.prepare(
      `SELECT * FROM messages WHERE workspace_id = ?
       ORDER BY channel_id ASC, CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END, seq ASC, created_at ASC`,
    )
    for (const raw of statement.iterate(workspaceId) as IterableIterator<MessageRow>) {
      yield {
        id: raw.id,
        channelId: raw.channel_id,
        userId: raw.user_id,
        parentId: nullableText(raw.parent_id),
        content: raw.content,
        clientMsgId: nullableText(raw.client_msg_id),
        seq: raw.seq,
        createdAt: raw.created_at,
        editedAt: nullableText(raw.edited_at),
        deletedAt: nullableText(raw.deleted_at),
        embedType: nullableText(raw.embed_type ?? null),
        embedId: nullableText(raw.embed_id ?? null),
      }
    }
  }

  function* iterateReactions(): Generator<Record<string, unknown>> {
    const statement = db.prepare(
      `SELECT r.message_id, r.user_id, r.emoji, r.created_at
       FROM reactions r JOIN messages m ON m.id = r.message_id
       WHERE m.workspace_id = ?
       ORDER BY r.created_at ASC, r.message_id ASC, r.user_id ASC, r.emoji ASC`,
    )
    for (const raw of statement.iterate(workspaceId) as IterableIterator<{
      message_id: string
      user_id: string
      emoji: string
      created_at: string
    }>) {
      yield {
        messageId: raw.message_id,
        userId: raw.user_id,
        emoji: raw.emoji,
        createdAt: raw.created_at,
      }
    }
  }

  return {
    createdAt: exportedAt,
    workspaceJson,
    tables: [
      ['users', users],
      ['members', members],
      ['agents', agents],
      ['agentApprovalRules', agentApprovalRules],
      ['channels', channels],
      ['channelMembers', channelMembers],
      ['channelFavorites', channelFavorites],
      ['messages', iterateMessages()],
      ['reactions', iterateReactions()],
      ['files', files],
      ['pinnedMessages', pinnedMessages],
      ['savedMessages', savedMessages],
      ['customEmojis', customEmojis],
      ['forumTopics', forumTopics],
      ['forumReplyMeta', forumReplyMeta],
      ['forumSubscriptions', forumSubscriptions],
      ['notes', notes],
      ['noteVersions', noteVersions],
      ['lists', lists],
      ['listColumns', listColumns],
      ['listRows', listRows],
      ['listCells', listCells],
      ['listRowComments', listRowComments],
    ],
    binaries: [...binaryMap.entries()].map(([archivePath, value]) => ({
      archivePath,
      ...value,
    })),
  }
}

function* createExportJsonChunks(plan: ExportPlan): Generator<Buffer> {
  const chunkSize = 64 * 1024
  let buffer = `{"format":${JSON.stringify(EXPORT_FORMAT)},"version":${EXPORT_VERSION},"exportedAt":${JSON.stringify(plan.createdAt)},"workspace":${JSON.stringify(plan.workspaceJson)}`
  for (const [key, rows] of plan.tables) {
    buffer += `,${JSON.stringify(key)}:[`
    let first = true
    for (const row of rows) {
      buffer += `${first ? '' : ','}${JSON.stringify(row)}`
      first = false
      if (buffer.length >= chunkSize) {
        yield Buffer.from(buffer, 'utf8')
        buffer = ''
      }
    }
    buffer += ']'
  }
  buffer += '}'
  if (buffer) yield Buffer.from(buffer, 'utf8')
}

export interface WorkspaceExportResult {
  filename: string
  exportedAt: string
  stream: Readable
}

export function createWorkspaceExport(
  deps: { db: Db; config: AppConfig; now: () => Date },
  workspaceId: string,
): WorkspaceExportResult {
  const plan = buildExportPlan(deps, workspaceId)
  const entries: ZipSource[] = [
    {
      name: EXPORT_FILE_NAME,
      modified: new Date(plan.createdAt),
      source: createExportJsonChunks(plan),
    },
    ...plan.binaries.map((binary) => ({
      name: binary.archivePath,
      modified: binary.modified,
      source: createReadStream(binary.filePath),
    })),
  ]
  const datePart = plan.createdAt.slice(0, 10).replaceAll('-', '')
  const slug =
    (plan.workspaceJson.slug as string | undefined)?.replace(/[^a-z0-9-]/g, '') || 'espacio'
  return {
    filename: `nexo-${slug}-${datePart}.zip`,
    exportedAt: plan.createdAt,
    stream: Readable.from(createZipStream(entries)),
  }
}
