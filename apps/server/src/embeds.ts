import type {
  LinkPreview,
  ListColumnKind,
  MessageEmbed,
  MessageEmbedList,
  MessageEmbedNote,
} from '@nexo/shared'
import { all, type Db, get } from './db.js'
import { HttpError } from './errors.js'

interface StoredBlock {
  type?: string
  text?: string
  url?: string
  rows?: string[][]
}

function parseBlocks(content: string): StoredBlock[] {
  try {
    const parsed = JSON.parse(content) as { blocks?: unknown }
    return Array.isArray(parsed.blocks) ? (parsed.blocks as StoredBlock[]) : []
  } catch {
    return []
  }
}

function noteExcerpt(blocks: StoredBlock[]): string {
  return blocks
    .map((block) => {
      if (block.type === 'table') return (block.rows ?? []).flat().filter(Boolean).join(' ')
      if (block.type === 'image' || block.type === 'link') return block.text || block.url || ''
      return block.text ?? ''
    })
    .filter(Boolean)
    .join(' · ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)
}

interface ChannelInfoRow {
  id: string
  name: string
  kind: string
  channel_type: string
  created_by: string
}

function isMember(db: Db, channelId: string, userId: string): boolean {
  return Boolean(
    get<{ present: number }>(
      db,
      'SELECT 1 AS present FROM channel_members WHERE channel_id = ? AND user_id = ?',
      channelId,
      userId,
    ),
  )
}

function channelLabel(db: Db, channelId: string, viewerId: string): string {
  const channel = get<ChannelInfoRow>(
    db,
    'SELECT id, name, kind, channel_type, created_by FROM channels WHERE id = ?',
    channelId,
  )
  if (!channel) return 'Nexo'
  if (channel.kind === 'dm') {
    const other = get<{ name: string }>(
      db,
      `SELECT u.name FROM channel_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.channel_id = ? AND cm.user_id != ?
       LIMIT 1`,
      channelId,
      viewerId,
    )
    return other?.name ?? channel.name
  }
  return channel.channel_type === 'forum' ? channel.name : `#${channel.name}`
}

interface NoteEmbedRow {
  id: string
  channel_id: string
  title: string
  content: string
  updated_at: string
  updated_by: string | null
  created_by: string
}

function buildNoteEmbed(db: Db, noteId: string, viewerId: string): MessageEmbedNote | null {
  const row = get<NoteEmbedRow>(
    db,
    'SELECT id, channel_id, title, content, updated_at, updated_by, created_by FROM notes WHERE id = ?',
    noteId,
  )
  if (!row || !isMember(db, row.channel_id, viewerId)) return null
  const blocks = parseBlocks(row.content)
  const author = get<{ name: string }>(
    db,
    'SELECT name FROM users WHERE id = ?',
    row.updated_by ?? row.created_by,
  )
  return {
    type: 'note',
    id: row.id,
    title: row.title,
    subtitle: `Nota · ${channelLabel(db, row.channel_id, viewerId)}`,
    url: `/notes/${row.id}`,
    excerpt: noteExcerpt(blocks),
    blockCount: blocks.length,
    updatedAt: row.updated_at,
    updatedByName: author?.name ?? 'Alguien',
  }
}

interface ListEmbedRow {
  id: string
  channel_id: string
  title: string
  description: string
}

function buildListEmbed(db: Db, listId: string, viewerId: string): MessageEmbedList | null {
  const row = get<ListEmbedRow>(
    db,
    'SELECT id, channel_id, title, description FROM lists WHERE id = ?',
    listId,
  )
  if (!row || !isMember(db, row.channel_id, viewerId)) return null
  const columns = all<{ id: string; name: string; kind: ListColumnKind }>(
    db,
    'SELECT id, name, kind FROM list_columns WHERE list_id = ? ORDER BY position ASC, created_at ASC',
    listId,
  )
  const total = get<{ count: number }>(
    db,
    'SELECT COUNT(*) AS count FROM list_rows WHERE list_id = ?',
    listId,
  )
  const rowRows = all<{ id: string }>(
    db,
    'SELECT id FROM list_rows WHERE list_id = ? ORDER BY position ASC, created_at ASC LIMIT 5',
    listId,
  )
  const cells = all<{ row_id: string; column_id: string; value: string }>(
    db,
    `SELECT c.row_id, c.column_id, c.value
     FROM list_cells c
     JOIN list_rows r ON r.id = c.row_id
     WHERE r.list_id = ?`,
    listId,
  )
  const cellMap = new Map<string, string>()
  for (const cell of cells) cellMap.set(`${cell.row_id}:${cell.column_id}`, cell.value)
  return {
    type: 'list',
    id: row.id,
    title: row.title,
    subtitle: `Lista · ${channelLabel(db, row.channel_id, viewerId)}`,
    url: `/lists/${row.id}`,
    columns: columns.map((column) => ({ id: column.id, name: column.name, kind: column.kind })),
    rows: rowRows.map((listRow) =>
      columns.map((column) => cellMap.get(`${listRow.id}:${column.id}`) ?? ''),
    ),
    rowCount: total?.count ?? 0,
  }
}

export function serializeEmbed(
  db: Db,
  embedType: string | null | undefined,
  embedId: string | null | undefined,
  viewerId: string,
): MessageEmbed | null {
  if (!embedType || !embedId) return null
  if (embedType === 'note') return buildNoteEmbed(db, embedId, viewerId)
  if (embedType === 'list') return buildListEmbed(db, embedId, viewerId)
  return null
}

export function parseEmbedInput(
  db: Db,
  input: { type?: unknown; id?: unknown } | null | undefined,
  userId: string,
): { embedType: 'note' | 'list'; embedId: string } | null {
  if (!input) return null
  const type = input.type
  const id = typeof input.id === 'string' ? input.id.trim().slice(0, 80) : ''
  if (!id) return null
  if (type !== 'note' && type !== 'list') {
    throw new HttpError(400, 'Solo se pueden insertar notas o listas en un mensaje.')
  }
  if (type === 'note') {
    const row = get<{ channel_id: string }>(db, 'SELECT channel_id FROM notes WHERE id = ?', id)
    if (!row) throw new HttpError(404, 'Nota no encontrada.')
    if (!isMember(db, row.channel_id, userId)) {
      throw new HttpError(403, 'No tienes acceso a esa nota.')
    }
    return { embedType: 'note', embedId: id }
  }
  const row = get<{ channel_id: string }>(db, 'SELECT channel_id FROM lists WHERE id = ?', id)
  if (!row) throw new HttpError(404, 'Lista no encontrada.')
  if (!isMember(db, row.channel_id, userId)) {
    throw new HttpError(403, 'No tienes acceso a esa lista.')
  }
  return { embedType: 'list', embedId: id }
}

interface ParsedLink {
  type: 'note' | 'list' | 'topic' | 'message'
  id: string
}

function parseLinks(content: string): ParsedLink[] {
  const found: ParsedLink[] = []
  const seen = new Set<string>()
  const add = (type: ParsedLink['type'], id: string) => {
    const clean = id.replace(/[.,;:!?)\]}]+$/g, '')
    if (!clean) return
    const key = `${type}:${clean}`
    if (seen.has(key)) return
    seen.add(key)
    found.push({ type, id: clean })
  }
  const pathPattern = /(?:https?:\/\/[^\s/]+)?\/(notes|lists|forum\/topics|m)\/([A-Za-z0-9_-]+)/g
  for (const match of content.matchAll(pathPattern)) {
    const kind = match[1]
    const id = match[2]
    if (!id) continue
    if (kind === 'notes') add('note', id)
    else if (kind === 'lists') add('list', id)
    else if (kind === 'm') add('message', id)
    else add('topic', id)
  }
  const queryPattern = /[?&](note|list|topic|message)=([A-Za-z0-9_-]+)/g
  for (const match of content.matchAll(queryPattern)) {
    const kind = match[1]
    const id = match[2]
    if (!id) continue
    if (kind === 'note') add('note', id)
    else if (kind === 'list') add('list', id)
    else if (kind === 'message') add('message', id)
    else add('topic', id)
  }
  return found.slice(0, 4)
}

function buildTopicPreview(db: Db, topicId: string, viewerId: string): LinkPreview | null {
  const row = get<{
    id: string
    channel_id: string
    title: string
    state: string
    message_id: string
  }>(db, 'SELECT id, channel_id, title, state, message_id FROM forum_topics WHERE id = ?', topicId)
  if (!row || !isMember(db, row.channel_id, viewerId)) return null
  const replies = get<{ count: number }>(
    db,
    'SELECT COUNT(*) AS count FROM messages WHERE parent_id = ? AND deleted_at IS NULL',
    row.message_id,
  )
  const count = replies?.count ?? 0
  const stateLabel =
    row.state === 'resolved' ? 'Resuelto' : row.state === 'closed' ? 'Cerrado' : 'Abierto'
  return {
    type: 'topic',
    id: row.id,
    title: row.title,
    subtitle: `Tema del foro · ${count} ${count === 1 ? 'respuesta' : 'respuestas'} · ${stateLabel}`,
    url: `/forum/topics/${row.id}`,
  }
}

interface MessagePreviewRow {
  id: string
  channel_id: string
  parent_id: string | null
  content: string
  user_id: string
  deleted_at: string | null
}

function buildMessagePreview(db: Db, messageId: string, viewerId: string): LinkPreview | null {
  const row = get<MessagePreviewRow>(
    db,
    'SELECT id, channel_id, parent_id, content, user_id, deleted_at FROM messages WHERE id = ?',
    messageId,
  )
  if (!row || row.deleted_at || !isMember(db, row.channel_id, viewerId)) return null
  const author = get<{ name: string }>(db, 'SELECT name FROM users WHERE id = ?', row.user_id)
  const clean = row.content.replace(/\s+/g, ' ').trim()
  const excerpt = clean ? clean.slice(0, 160) : 'Archivo adjunto'
  return {
    type: 'message',
    id: row.id,
    title: author?.name ?? 'Alguien',
    subtitle: `${channelLabel(db, row.channel_id, viewerId)}${row.parent_id ? ' · en un hilo' : ''}`,
    url: `/m/${row.id}`,
    excerpt,
  }
}

export function extractLinkPreviews(db: Db, content: string, viewerId: string): LinkPreview[] {
  if (!content) return []
  const previews: LinkPreview[] = []
  for (const link of parseLinks(content)) {
    if (link.type === 'message') {
      const preview = buildMessagePreview(db, link.id, viewerId)
      if (preview) previews.push(preview)
    } else if (link.type === 'note') {
      const embed = buildNoteEmbed(db, link.id, viewerId)
      if (embed) {
        previews.push({
          type: 'note',
          id: embed.id,
          title: embed.title,
          subtitle: embed.subtitle,
          url: embed.url,
        })
      }
    } else if (link.type === 'list') {
      const embed = buildListEmbed(db, link.id, viewerId)
      if (embed) {
        previews.push({
          type: 'list',
          id: embed.id,
          title: embed.title,
          subtitle: embed.subtitle,
          url: embed.url,
        })
      }
    } else {
      const preview = buildTopicPreview(db, link.id, viewerId)
      if (preview) previews.push(preview)
    }
  }
  return previews
}
