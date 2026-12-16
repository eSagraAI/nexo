import type { FastifyInstance } from 'fastify'
import { HttpError } from '../errors.js'
import { type AppDeps, param, requireUser } from '../http.js'
import { getSearchResults, requireWorkspaceMember } from '../store.js'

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
    const started = performance.now()
    const results = getSearchResults(db, workspaceId, user.id, {
      query: text,
      channelId,
      authorId,
      limit: 40,
    })
    return { results, tookMs: Math.round((performance.now() - started) * 10) / 10 }
  })
}
