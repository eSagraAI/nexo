import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { type AppDeps, param, parseBody, requireUser } from '../http.js'
import {
  addColumn,
  addRow,
  addRowComment,
  createList,
  deleteColumn,
  deleteList,
  deleteRow,
  getListDetail,
  getListRow,
  listLists,
  listRowComments,
  updateColumn,
  updateList,
  updateRow,
} from '../lists.js'

const createListSchema = z.object({
  title: z.string().trim().min(1, 'La lista necesita un título.').max(120),
  description: z.string().trim().max(500).optional(),
  template: z.enum(['blank', 'tasks', 'project', 'meeting']).optional(),
})

const updateListSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).optional(),
})

const columnSchema = z.object({
  name: z.string().trim().min(1, 'La columna necesita un nombre.').max(120),
  kind: z.enum(['text', 'person', 'date', 'status', 'tag']),
  options: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
})

const updateColumnSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  options: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
})

const rowSchema = z.object({
  cells: z.record(z.string(), z.unknown()).optional(),
  dueDate: z.string().trim().max(10).nullable().optional(),
})

const commentSchema = z.object({
  content: z.string().trim().min(1, 'Escribe un comentario.').max(1000),
})

function queryOf(request: { query: unknown }): { filter?: string; sort?: string; dir?: string } {
  const query = request.query as Record<string, unknown>
  return {
    filter: typeof query.filter === 'string' ? query.filter : undefined,
    sort: typeof query.sort === 'string' ? query.sort : undefined,
    dir: typeof query.dir === 'string' ? query.dir : undefined,
  }
}

export function registerListRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, hub, automations } = deps

  app.get('/api/channels/:id/lists', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    return { lists: listLists(db, channelId, user.id) }
  })

  app.post('/api/channels/:id/lists', async (request, reply) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    const input = parseBody(createListSchema, request.body)
    const detail = createList(db, channelId, user.id, input)
    hub.emitToChannel(channelId, { type: 'lists.refresh', channelId })
    reply.code(201)
    return detail
  })

  app.get('/api/lists/:id', async (request) => {
    const user = requireUser(request, db)
    const listId = param(request, 'id')
    return getListDetail(db, listId, user.id, queryOf(request))
  })

  app.patch('/api/lists/:id', async (request) => {
    const user = requireUser(request, db)
    const listId = param(request, 'id')
    const input = parseBody(updateListSchema, request.body)
    const detail = updateList(db, listId, user.id, input)
    hub.emitToChannel(detail.list.channelId, {
      type: 'lists.refresh',
      channelId: detail.list.channelId,
    })
    return detail
  })

  app.delete('/api/lists/:id', async (request) => {
    const user = requireUser(request, db)
    const listId = param(request, 'id')
    const { channelId } = deleteList(db, listId, user.id)
    hub.emitToChannel(channelId, { type: 'lists.refresh', channelId })
    return { ok: true }
  })

  app.post('/api/lists/:id/columns', async (request, reply) => {
    const user = requireUser(request, db)
    const listId = param(request, 'id')
    const input = parseBody(columnSchema, request.body)
    const detail = addColumn(db, listId, user.id, input)
    hub.emitToChannel(detail.list.channelId, {
      type: 'lists.refresh',
      channelId: detail.list.channelId,
    })
    reply.code(201)
    return detail
  })

  app.patch('/api/lists/:id/columns/:columnId', async (request) => {
    const user = requireUser(request, db)
    const listId = param(request, 'id')
    const columnId = param(request, 'columnId')
    const input = parseBody(updateColumnSchema, request.body)
    const detail = updateColumn(db, listId, columnId, user.id, input)
    hub.emitToChannel(detail.list.channelId, {
      type: 'lists.refresh',
      channelId: detail.list.channelId,
    })
    return detail
  })

  app.delete('/api/lists/:id/columns/:columnId', async (request) => {
    const user = requireUser(request, db)
    const listId = param(request, 'id')
    const columnId = param(request, 'columnId')
    const detail = deleteColumn(db, listId, columnId, user.id)
    hub.emitToChannel(detail.list.channelId, {
      type: 'lists.refresh',
      channelId: detail.list.channelId,
    })
    return detail
  })

  app.post('/api/lists/:id/rows', async (request, reply) => {
    const user = requireUser(request, db)
    const listId = param(request, 'id')
    const input = parseBody(rowSchema, request.body ?? {})
    const detail = addRow(db, listId, user.id, input)
    const list = getListRow(db, listId)
    const row = detail.rows[detail.rows.length - 1]
    if (list && row) {
      try {
        automations.onListRowAdded({ list, row, actorId: user.id })
      } catch {
        // Una automatización no debe bloquear la creación de la fila.
      }
    }
    hub.emitToChannel(detail.list.channelId, {
      type: 'lists.refresh',
      channelId: detail.list.channelId,
    })
    reply.code(201)
    return detail
  })

  app.patch('/api/lists/:id/rows/:rowId', async (request) => {
    const user = requireUser(request, db)
    const listId = param(request, 'id')
    const rowId = param(request, 'rowId')
    const input = parseBody(rowSchema, request.body ?? {})
    const detail = updateRow(db, listId, rowId, user.id, input)
    const list = getListRow(db, listId)
    const row = detail.rows.find((candidate) => candidate.id === rowId)
    if (list && row) {
      try {
        automations.onListRowUpdated({ list, row, actorId: user.id })
      } catch {
        // Una automatización no debe bloquear la actualización de la fila.
      }
    }
    hub.emitToChannel(detail.list.channelId, {
      type: 'lists.refresh',
      channelId: detail.list.channelId,
    })
    return detail
  })

  app.delete('/api/lists/:id/rows/:rowId', async (request) => {
    const user = requireUser(request, db)
    const listId = param(request, 'id')
    const rowId = param(request, 'rowId')
    const detail = deleteRow(db, listId, rowId, user.id)
    hub.emitToChannel(detail.list.channelId, {
      type: 'lists.refresh',
      channelId: detail.list.channelId,
    })
    return detail
  })

  app.get('/api/lists/:id/rows/:rowId/comments', async (request) => {
    const user = requireUser(request, db)
    const listId = param(request, 'id')
    const rowId = param(request, 'rowId')
    return { comments: listRowComments(db, listId, rowId, user.id) }
  })

  app.post('/api/lists/:id/rows/:rowId/comments', async (request, reply) => {
    const user = requireUser(request, db)
    const listId = param(request, 'id')
    const rowId = param(request, 'rowId')
    const input = parseBody(commentSchema, request.body)
    const comment = addRowComment(db, listId, rowId, user.id, input.content)
    const detail = getListDetail(db, listId, user.id)
    hub.emitToChannel(detail.list.channelId, {
      type: 'lists.refresh',
      channelId: detail.list.channelId,
    })
    reply.code(201)
    return comment
  })
}
