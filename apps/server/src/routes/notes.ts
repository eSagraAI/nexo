import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { get } from '../db.js'
import { type AppDeps, param, parseBody, requireUser } from '../http.js'
import { listLists } from '../lists.js'
import {
  createNote,
  createNoteVersion,
  getNoteForScope,
  getNoteSummaryForScope,
  getNoteVersion,
  listNoteVersions,
  requireNoteAccess,
  restoreNoteVersion,
  serializeNote,
  updateNote,
} from '../notes.js'
import { requireChannelMember } from '../store.js'

const scopeSchema = z.object({
  scopeType: z.enum(['channel', 'topic']),
  scopeId: z.string().trim().min(1).max(80),
  title: z.string().trim().max(120).optional(),
})

const updateSchema = z.object({
  title: z.string().trim().max(120).optional(),
  document: z.unknown().optional(),
})

const restoreSchema = z.object({
  version: z.number().int().min(1),
})

export function registerNoteRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, hub } = deps

  app.get('/api/notes', async (request) => {
    const user = requireUser(request, db)
    const query = request.query as Record<string, unknown>
    const scopeType = query.scopeType === 'topic' ? 'topic' : 'channel'
    const scopeId = typeof query.scopeId === 'string' ? query.scopeId.trim().slice(0, 80) : ''
    if (!scopeId) return { note: null }
    return { note: getNoteForScope(db, scopeType, scopeId, user.id) }
  })

  app.post('/api/notes', async (request, reply) => {
    const user = requireUser(request, db)
    const input = parseBody(scopeSchema, request.body)
    const { note, created } = createNote(db, input, user.id)
    reply.code(created ? 201 : 200)
    return { note }
  })

  app.get('/api/notes/:id', async (request) => {
    const user = requireUser(request, db)
    const noteId = param(request, 'id')
    const row = requireNoteAccess(db, noteId, user.id)
    return serializeNote(db, row)
  })

  app.patch('/api/notes/:id', async (request) => {
    const user = requireUser(request, db)
    const noteId = param(request, 'id')
    const input = parseBody(updateSchema, request.body)
    const note = updateNote(db, noteId, user.id, input)
    hub.emitToChannel(note.channelId, { type: 'note.replaced', note })
    hub.emitToChannel(note.channelId, {
      type: 'note.version',
      noteId: note.id,
      channelId: note.channelId,
      version: note.version,
      updatedAt: note.updatedAt,
      updatedBy: note.updatedBy,
    })
    return note
  })

  app.get('/api/notes/:id/versions', async (request) => {
    const user = requireUser(request, db)
    const noteId = param(request, 'id')
    return { versions: listNoteVersions(db, noteId, user.id) }
  })

  app.get('/api/notes/:id/versions/:version', async (request) => {
    const user = requireUser(request, db)
    const noteId = param(request, 'id')
    const version = Number(param(request, 'version'))
    if (!Number.isInteger(version) || version < 1) {
      return { error: 'Versión no válida.' }
    }
    return getNoteVersion(db, noteId, version, user.id)
  })

  app.post('/api/notes/:id/versions', async (request, reply) => {
    const user = requireUser(request, db)
    const noteId = param(request, 'id')
    const row = requireNoteAccess(db, noteId, user.id)
    const summary = createNoteVersion(db, noteId, user.id, { force: true })
    if (!summary) {
      reply.code(500)
      return { error: 'No se pudo guardar la versión.' }
    }
    hub.emitToChannel(row.channel_id, {
      type: 'note.version',
      noteId,
      channelId: row.channel_id,
      version: summary.version,
      updatedAt: row.updated_at,
      updatedBy: summary.author,
    })
    reply.code(201)
    return { version: summary }
  })

  app.post('/api/notes/:id/restore', async (request) => {
    const user = requireUser(request, db)
    const noteId = param(request, 'id')
    const input = parseBody(restoreSchema, request.body)
    const note = restoreNoteVersion(db, noteId, input.version, user.id)
    hub.emitToChannel(note.channelId, { type: 'note.replaced', note })
    hub.emitToChannel(note.channelId, {
      type: 'note.version',
      noteId: note.id,
      channelId: note.channelId,
      version: note.version,
      updatedAt: note.updatedAt,
      updatedBy: note.updatedBy,
    })
    return note
  })

  app.get('/api/channels/:id/assets', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    requireChannelMember(db, channelId, user.id)
    const query = request.query as Record<string, unknown>
    const topicId = typeof query.topicId === 'string' ? query.topicId.trim().slice(0, 80) : ''
    let topicNote = null
    if (topicId) {
      const topic = get<{ id: string }>(
        db,
        'SELECT id FROM forum_topics WHERE id = ? AND channel_id = ?',
        topicId,
        channelId,
      )
      if (topic) topicNote = getNoteSummaryForScope(db, 'topic', topic.id)
    }
    return {
      channelNote: getNoteSummaryForScope(db, 'channel', channelId),
      topicNote,
      lists: listLists(db, channelId, user.id),
    }
  })
}
