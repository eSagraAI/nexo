import type { SearchContentType } from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { HttpError } from '../errors.js'
import { type AppDeps, param, requireUser } from '../http.js'
import { globalSearch, normalizeSearchDate, SEARCH_CONTENT_TYPES } from '../search.js'
import { requireWorkspaceMember } from '../store.js'

export function registerSearchRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps

  app.get('/api/workspaces/:id/search', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceMember(db, workspaceId, user.id)
    const query = request.query as Record<string, unknown>
    const text = typeof query.q === 'string' ? query.q.trim() : ''
    if (text.length < 2) throw new HttpError(400, 'Escribe al menos 2 caracteres para buscar.')
    if (text.length > 100) throw new HttpError(400, 'La búsqueda es demasiado larga.')
    const channelId =
      typeof query.channelId === 'string' && query.channelId ? query.channelId : undefined
    const authorId =
      typeof query.authorId === 'string' && query.authorId ? query.authorId : undefined
    const rawTypes =
      typeof query.type === 'string'
        ? query.type
        : typeof query.types === 'string'
          ? query.types
          : ''
    const requestedTypes = rawTypes
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
    for (const type of requestedTypes) {
      if (!SEARCH_CONTENT_TYPES.includes(type as SearchContentType)) {
        throw new HttpError(400, 'Tipo de contenido de búsqueda no válido.')
      }
    }
    const types = requestedTypes.length ? (requestedTypes as SearchContentType[]) : undefined
    const from = normalizeSearchDate(typeof query.from === 'string' ? query.from : undefined, false)
    const to = normalizeSearchDate(typeof query.to === 'string' ? query.to : undefined, true)
    return globalSearch(db, workspaceId, user.id, {
      query: text,
      channelId,
      authorId,
      types,
      from,
      to,
    })
  })
}
