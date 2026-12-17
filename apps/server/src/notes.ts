import { randomUUID } from 'node:crypto'
import type {
  ClientNoteOp,
  Note,
  NoteBlock,
  NoteBlockType,
  NoteDocument,
  NoteScopeType,
  NoteSummary,
  NoteVersion,
  NoteVersionSummary,
  ServerNoteOp,
  UserSummary,
} from '@nexo/shared'
import { z } from 'zod'
import { all, type Db, get, run } from './db.js'
import { HttpError } from './errors.js'
import {
  type ChannelRow,
  getDmOtherUser,
  getUserById,
  requireChannelMember,
  toUserSummary,
} from './store.js'

export const NOTE_TITLE_MAX = 120
export const NOTE_BLOCK_TEXT_MAX = 5000
export const NOTE_MAX_BLOCKS = 200
export const NOTE_MAX_VERSIONS = 40

export interface NoteRow {
  id: string
  workspace_id: string
  channel_id: string
  scope_type: NoteScopeType
  scope_id: string
  title: string
  content: string
  version: number
  created_by: string
  updated_by: string | null
  created_at: string
  updated_at: string
}

interface NoteVersionRow {
  id: string
  note_id: string
  version: number
  title: string
  content: string
  author_id: string
  created_at: string
}

const NOTE_BLOCK_TYPES: NoteBlockType[] = [
  'heading1',
  'heading2',
  'paragraph',
  'todo',
  'bullet',
  'numbered',
  'code',
  'quote',
  'image',
  'link',
  'table',
]

const blockSchema = z.object({
  id: z.string().trim().min(1).max(80),
  type: z.enum(NOTE_BLOCK_TYPES as [NoteBlockType, ...NoteBlockType[]]),
  text: z.string().max(NOTE_BLOCK_TEXT_MAX).optional(),
  checked: z.boolean().optional(),
  url: z.string().max(1000).optional(),
  rows: z
    .array(z.array(z.string().max(500)).max(8, 'Una tabla admite como máximo 8 columnas.'))
    .max(50, 'Una tabla admite como máximo 50 filas.')
    .optional(),
})

const documentSchema = z.object({
  blocks: z
    .array(blockSchema)
    .min(1, 'La nota necesita al menos un bloque.')
    .max(NOTE_MAX_BLOCKS, `La nota admite como máximo ${NOTE_MAX_BLOCKS} bloques.`),
})

export function safeNoteUrl(raw: string | undefined): string | undefined {
  const value = (raw ?? '').trim()
  if (!value) return undefined
  if (
    value.startsWith('/api/files/') ||
    value.startsWith('/notes/') ||
    value.startsWith('/lists/')
  ) {
    return value.slice(0, 1000)
  }
  try {
    const parsed = new URL(value)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return value.slice(0, 1000)
  } catch {
    // URL no válida.
  }
  throw new HttpError(400, 'El enlace de la nota no es válido.', 'VALIDATION')
}

export interface NoteBlockInput {
  id: string
  type: NoteBlockType
  text?: string
  checked?: boolean
  url?: string
  rows?: string[][]
}

export function normalizeNoteBlock(input: NoteBlockInput): NoteBlock {
  const type = NOTE_BLOCK_TYPES.includes(input.type) ? input.type : 'paragraph'
  const text = (input.text ?? '').slice(0, NOTE_BLOCK_TEXT_MAX)
  const block: NoteBlock = {
    id: input.id.trim().slice(0, 80) || randomUUID(),
    type,
    text,
  }
  if (type === 'todo') block.checked = Boolean(input.checked)
  if (type === 'image' || type === 'link') {
    const url = safeNoteUrl(input.url)
    if (url) block.url = url
  }
  if (type === 'table') {
    const rows = (input.rows ?? [['', '']])
      .slice(0, 50)
      .map((row) => row.slice(0, 8).map((cell) => String(cell ?? '').slice(0, 500)))
    block.rows = rows.length > 0 ? rows : [['', '']]
  }
  return block
}

export function validateNoteDocument(input: unknown): NoteDocument {
  const parsed = documentSchema.safeParse(input)
  if (!parsed.success) {
    throw new HttpError(
      400,
      parsed.error.issues[0]?.message ?? 'El documento de la nota no es válido.',
      'VALIDATION',
    )
  }
  const seen = new Set<string>()
  const blocks: NoteBlock[] = []
  for (const raw of parsed.data.blocks) {
    if (seen.has(raw.id)) {
      throw new HttpError(400, 'Hay bloques duplicados en la nota.', 'VALIDATION')
    }
    seen.add(raw.id)
    blocks.push(normalizeNoteBlock(raw))
  }
  return { blocks }
}

export function defaultNoteDocument(): NoteDocument {
  return { blocks: [{ id: randomUUID(), type: 'paragraph', text: '' }] }
}

export function parseNoteDocument(raw: string): NoteDocument {
  try {
    const parsed = JSON.parse(raw) as unknown
    const result = documentSchema.safeParse(parsed)
    if (result.success) {
      return {
        blocks: result.data.blocks.map((block) => normalizeNoteBlock(block)),
      }
    }
  } catch {
    // Contenido corrupto: se devuelve un documento mínimo.
  }
  return defaultNoteDocument()
}

function userSummaryOrNull(db: Db, userId: string | null): UserSummary | null {
  if (!userId) return null
  const row = getUserById(db, userId)
  return row ? toUserSummary(row) : null
}

export function serializeNote(db: Db, row: NoteRow): Note {
  const createdBy = userSummaryOrNull(db, row.created_by)
  if (!createdBy) throw new HttpError(500, 'No se encontró el autor de la nota.')
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    channelId: row.channel_id,
    scopeType: row.scope_type,
    scopeId: row.scope_id,
    title: row.title,
    document: parseNoteDocument(row.content),
    version: row.version,
    createdBy,
    updatedBy: userSummaryOrNull(db, row.updated_by),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function noteExcerpt(document: NoteDocument): string {
  return document.blocks
    .map((block) => {
      if (block.type === 'table') {
        return (block.rows ?? []).flat().filter(Boolean).join(' ')
      }
      if (block.type === 'image') return block.text || block.url || ''
      if (block.type === 'link') return block.text || block.url || ''
      return block.text
    })
    .filter(Boolean)
    .join(' · ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)
}

export function serializeNoteSummary(db: Db, row: NoteRow): NoteSummary {
  const document = parseNoteDocument(row.content)
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    channelId: row.channel_id,
    scopeType: row.scope_type,
    scopeId: row.scope_id,
    title: row.title,
    excerpt: noteExcerpt(document),
    blockCount: document.blocks.length,
    version: row.version,
    updatedAt: row.updated_at,
    updatedBy: userSummaryOrNull(db, row.updated_by),
  }
}

export function getNoteRow(db: Db, noteId: string): NoteRow | undefined {
  return get<NoteRow>(db, 'SELECT * FROM notes WHERE id = ?', noteId)
}

export function getNoteRowForScope(
  db: Db,
  scopeType: NoteScopeType,
  scopeId: string,
): NoteRow | undefined {
  return get<NoteRow>(
    db,
    'SELECT * FROM notes WHERE scope_type = ? AND scope_id = ?',
    scopeType,
    scopeId,
  )
}

export function canAccessNote(db: Db, noteId: string, userId: string): boolean {
  const row = getNoteRow(db, noteId)
  if (!row) return false
  return Boolean(
    get<{ present: number }>(
      db,
      'SELECT 1 AS present FROM channel_members WHERE channel_id = ? AND user_id = ?',
      row.channel_id,
      userId,
    ),
  )
}

export function requireNoteAccess(db: Db, noteId: string, userId: string): NoteRow {
  const row = getNoteRow(db, noteId)
  if (!row) throw new HttpError(404, 'Nota no encontrada.')
  requireChannelMember(db, row.channel_id, userId)
  return row
}

function defaultNoteTitle(
  db: Db,
  channel: ChannelRow,
  scopeType: NoteScopeType,
  scopeId: string,
): string {
  if (scopeType === 'topic') {
    const topic = get<{ title: string }>(db, 'SELECT title FROM forum_topics WHERE id = ?', scopeId)
    return `Nota de «${(topic?.title ?? 'tema').slice(0, 90)}»`.slice(0, NOTE_TITLE_MAX)
  }
  if (channel.kind === 'dm') {
    const other = getDmOtherUser(db, channel.id, channel.created_by)
    return `Notas con ${other?.name ?? channel.name}`.slice(0, NOTE_TITLE_MAX)
  }
  return `Notas de #${channel.name}`.slice(0, NOTE_TITLE_MAX)
}

function resolveScope(
  db: Db,
  scopeType: NoteScopeType,
  scopeId: string,
  userId: string,
): { channel: ChannelRow; workspaceId: string } {
  if (scopeType === 'channel') {
    const channel = requireChannelMember(db, scopeId, userId)
    return { channel, workspaceId: channel.workspace_id }
  }
  const topic = get<{ id: string; channel_id: string; workspace_id: string }>(
    db,
    'SELECT id, channel_id, workspace_id FROM forum_topics WHERE id = ?',
    scopeId,
  )
  if (!topic) throw new HttpError(404, 'Tema no encontrado.')
  const channel = requireChannelMember(db, topic.channel_id, userId)
  return { channel, workspaceId: topic.workspace_id }
}

export function getNoteForScope(
  db: Db,
  scopeType: NoteScopeType,
  scopeId: string,
  userId: string,
): Note | null {
  resolveScope(db, scopeType, scopeId, userId)
  const row = getNoteRowForScope(db, scopeType, scopeId)
  return row ? serializeNote(db, row) : null
}

export function getNoteSummaryForScope(
  db: Db,
  scopeType: NoteScopeType,
  scopeId: string,
): NoteSummary | null {
  const row = getNoteRowForScope(db, scopeType, scopeId)
  return row ? serializeNoteSummary(db, row) : null
}

function insertVersion(
  db: Db,
  row: NoteRow,
  version: number,
  authorId: string,
  now: string,
  title = row.title,
  content = row.content,
): string {
  const id = randomUUID()
  run(
    db,
    `INSERT INTO note_versions (id, note_id, version, title, content, author_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id,
    row.id,
    version,
    title,
    content,
    authorId,
    now,
  )
  run(
    db,
    `DELETE FROM note_versions
     WHERE note_id = ? AND version NOT IN (
       SELECT version FROM note_versions WHERE note_id = ? ORDER BY version DESC LIMIT ?
     )`,
    row.id,
    row.id,
    NOTE_MAX_VERSIONS,
  )
  return id
}

export function createNote(
  db: Db,
  input: { scopeType: NoteScopeType; scopeId: string; title?: string },
  userId: string,
): { note: Note; created: boolean } {
  const { channel, workspaceId } = resolveScope(db, input.scopeType, input.scopeId, userId)
  const existing = getNoteRowForScope(db, input.scopeType, input.scopeId)
  if (existing) return { note: serializeNote(db, existing), created: false }
  const now = new Date().toISOString()
  const id = randomUUID()
  const title = (
    input.title?.trim() || defaultNoteTitle(db, channel, input.scopeType, input.scopeId)
  ).slice(0, NOTE_TITLE_MAX)
  const content = JSON.stringify(defaultNoteDocument())
  run(
    db,
    `INSERT INTO notes
       (id, workspace_id, channel_id, scope_type, scope_id, title, content, version, created_by, updated_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
    id,
    workspaceId,
    channel.id,
    input.scopeType,
    input.scopeId,
    title,
    content,
    userId,
    userId,
    now,
    now,
  )
  const row = getNoteRow(db, id)
  if (!row) throw new HttpError(500, 'No se pudo crear la nota.')
  insertVersion(db, row, 1, userId, now)
  return { note: serializeNote(db, row), created: true }
}

export function updateNote(
  db: Db,
  noteId: string,
  userId: string,
  input: { title?: string; document?: unknown },
): Note {
  const row = requireNoteAccess(db, noteId, userId)
  const now = new Date().toISOString()
  const title =
    input.title !== undefined ? input.title.trim().slice(0, NOTE_TITLE_MAX) || row.title : row.title
  const content =
    input.document !== undefined
      ? JSON.stringify(validateNoteDocument(input.document))
      : row.content
  const nextVersion = row.version + 1
  run(
    db,
    'UPDATE notes SET title = ?, content = ?, version = ?, updated_by = ?, updated_at = ? WHERE id = ?',
    title,
    content,
    nextVersion,
    userId,
    now,
    noteId,
  )
  insertVersion(db, { ...row, title, content }, nextVersion, userId, now)
  const updated = getNoteRow(db, noteId)
  if (!updated) throw new HttpError(500, 'No se pudo actualizar la nota.')
  return serializeNote(db, updated)
}

export function mergeNoteText(base: string, current: string, incoming: string): string {
  if (incoming === current) return current
  if (base === current) return incoming
  if (base === incoming) return current
  const singleEdit = (from: string, to: string) => {
    let start = 0
    const maxStart = Math.min(from.length, to.length)
    while (start < maxStart && from[start] === to[start]) start += 1
    let fromEnd = from.length
    let toEnd = to.length
    while (fromEnd > start && toEnd > start && from[fromEnd - 1] === to[toEnd - 1]) {
      fromEnd -= 1
      toEnd -= 1
    }
    return { start, end: fromEnd, insert: to.slice(start, toEnd) }
  }
  const applied = singleEdit(base, current)
  const next = singleEdit(base, incoming)
  const delta = applied.insert.length - (applied.end - applied.start)
  const applyAt = (start: number, end: number, insert: string): string =>
    current.slice(0, start) + insert + current.slice(end)
  if (next.end <= applied.start) {
    return applyAt(next.start, next.end, next.insert)
  }
  if (next.start >= applied.end) {
    const start = next.start + delta
    const end = next.end + delta
    return applyAt(Math.max(0, start), Math.max(0, end), next.insert)
  }
  // Cambios solapados en el mismo tramo: se conserva el cambio entrante.
  const start = Math.min(next.start, current.length)
  const end = Math.min(current.length, start + Math.max(0, next.end - next.start))
  return applyAt(start, end, next.insert)
}

export function applyNoteOp(
  db: Db,
  noteId: string,
  userId: string,
  rawOp: ClientNoteOp,
): { row: NoteRow; op: ServerNoteOp; changed: boolean } {
  const row = requireNoteAccess(db, noteId, userId)
  const document = parseNoteDocument(row.content)
  const blocks = document.blocks
  let canonical: ServerNoteOp
  let changed = false
  if (rawOp.type === 'edit') {
    const block = blocks.find((candidate) => candidate.id === rawOp.blockId)
    if (!block) throw new HttpError(404, 'Bloque de nota no encontrado.')
    const base = String(rawOp.baseText ?? '').slice(0, NOTE_BLOCK_TEXT_MAX)
    const incoming = String(rawOp.text ?? '').slice(0, NOTE_BLOCK_TEXT_MAX)
    const merged = mergeNoteText(base, block.text, incoming)
    if (merged !== block.text) {
      block.text = merged
      changed = true
    }
    canonical = { type: 'edit', blockId: block.id, text: merged }
  } else if (rawOp.type === 'insert') {
    const block = normalizeNoteBlock(rawOp.block)
    if (blocks.some((candidate) => candidate.id === block.id)) {
      throw new HttpError(409, 'Ese bloque ya existe en la nota.')
    }
    if (blocks.length >= NOTE_MAX_BLOCKS) {
      throw new HttpError(400, `La nota admite como máximo ${NOTE_MAX_BLOCKS} bloques.`)
    }
    let index = 0
    if (rawOp.afterId) {
      const afterIndex = blocks.findIndex((candidate) => candidate.id === rawOp.afterId)
      if (afterIndex === -1) throw new HttpError(404, 'Bloque de referencia no encontrado.')
      index = afterIndex + 1
    }
    blocks.splice(index, 0, block)
    canonical = { type: 'insert', afterId: rawOp.afterId, block }
    changed = true
  } else if (rawOp.type === 'set') {
    const block = normalizeNoteBlock(rawOp.block)
    const index = blocks.findIndex((candidate) => candidate.id === block.id)
    if (index === -1) throw new HttpError(404, 'Bloque de nota no encontrado.')
    blocks[index] = block
    canonical = { type: 'set', block }
    changed = true
  } else if (rawOp.type === 'delete') {
    const index = blocks.findIndex((candidate) => candidate.id === rawOp.blockId)
    if (index === -1) throw new HttpError(404, 'Bloque de nota no encontrado.')
    if (blocks.length <= 1) {
      throw new HttpError(400, 'La nota necesita al menos un bloque.')
    }
    blocks.splice(index, 1)
    canonical = { type: 'delete', blockId: rawOp.blockId }
    changed = true
  } else {
    throw new HttpError(400, 'Operación de nota no válida.')
  }
  if (!changed) return { row, op: canonical, changed: false }
  const now = new Date().toISOString()
  run(
    db,
    'UPDATE notes SET content = ?, updated_by = ?, updated_at = ? WHERE id = ?',
    JSON.stringify({ blocks }),
    userId,
    now,
    noteId,
  )
  const updated = getNoteRow(db, noteId)
  if (!updated) throw new HttpError(500, 'No se pudo guardar la nota.')
  return { row: updated, op: canonical, changed: true }
}

export function createNoteVersion(
  db: Db,
  noteId: string,
  userId: string,
  options: { force?: boolean } = {},
): NoteVersionSummary | null {
  const row = requireNoteAccess(db, noteId, userId)
  const latest = get<NoteVersionRow>(
    db,
    'SELECT * FROM note_versions WHERE note_id = ? ORDER BY version DESC LIMIT 1',
    noteId,
  )
  if (!options.force && latest && latest.content === row.content && latest.title === row.title) {
    return null
  }
  const now = new Date().toISOString()
  const nextVersion = row.version + 1
  const versionId = insertVersion(db, row, nextVersion, userId, now)
  run(db, 'UPDATE notes SET version = ? WHERE id = ?', nextVersion, noteId)
  const author = getUserById(db, userId)
  if (!author) throw new HttpError(500, 'No se encontró el autor de la versión.')
  const document = parseNoteDocument(row.content)
  return {
    id: versionId,
    noteId,
    version: nextVersion,
    title: row.title,
    author: toUserSummary(author),
    blockCount: document.blocks.length,
    createdAt: now,
  }
}

export function listNoteVersions(db: Db, noteId: string, userId: string): NoteVersionSummary[] {
  requireNoteAccess(db, noteId, userId)
  const rows = all<NoteVersionRow>(
    db,
    'SELECT * FROM note_versions WHERE note_id = ? ORDER BY version DESC LIMIT ?',
    noteId,
    NOTE_MAX_VERSIONS,
  )
  return rows.map((row) => {
    const author = getUserById(db, row.author_id)
    const document = parseNoteDocument(row.content)
    return {
      id: row.id,
      noteId: row.note_id,
      version: row.version,
      title: row.title,
      author: author
        ? toUserSummary(author)
        : {
            id: row.author_id,
            name: 'Alguien',
            title: '',
            bio: '',
            statusEmoji: '',
            statusText: '',
            statusExpiresAt: null,
            avatarColor: '#888888',
            avatarUrl: null,
            isAgent: false,
            dndUntil: null,
          },
      blockCount: document.blocks.length,
      createdAt: row.created_at,
    }
  })
}

export function getNoteVersion(
  db: Db,
  noteId: string,
  version: number,
  userId: string,
): NoteVersion {
  requireNoteAccess(db, noteId, userId)
  const row = get<NoteVersionRow>(
    db,
    'SELECT * FROM note_versions WHERE note_id = ? AND version = ?',
    noteId,
    version,
  )
  if (!row) throw new HttpError(404, 'Versión de nota no encontrada.')
  const author = getUserById(db, row.author_id)
  const document = parseNoteDocument(row.content)
  return {
    id: row.id,
    noteId: row.note_id,
    version: row.version,
    title: row.title,
    author: author
      ? toUserSummary(author)
      : {
          id: row.author_id,
          name: 'Alguien',
          title: '',
          bio: '',
          statusEmoji: '',
          statusText: '',
          statusExpiresAt: null,
          avatarColor: '#888888',
          avatarUrl: null,
          isAgent: false,
          dndUntil: null,
        },
    blockCount: document.blocks.length,
    createdAt: row.created_at,
    document,
  }
}

export function restoreNoteVersion(db: Db, noteId: string, version: number, userId: string): Note {
  const row = requireNoteAccess(db, noteId, userId)
  const target = get<NoteVersionRow>(
    db,
    'SELECT * FROM note_versions WHERE note_id = ? AND version = ?',
    noteId,
    version,
  )
  if (!target) throw new HttpError(404, 'Versión de nota no encontrada.')
  const now = new Date().toISOString()
  const nextVersion = row.version + 1
  run(
    db,
    'UPDATE notes SET title = ?, content = ?, version = ?, updated_by = ?, updated_at = ? WHERE id = ?',
    target.title,
    target.content,
    nextVersion,
    userId,
    now,
    noteId,
  )
  insertVersion(
    db,
    { ...row, title: target.title, content: target.content },
    nextVersion,
    userId,
    now,
  )
  const updated = getNoteRow(db, noteId)
  if (!updated) throw new HttpError(500, 'No se pudo restaurar la nota.')
  return serializeNote(db, updated)
}
