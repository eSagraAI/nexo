import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { HttpError } from '../errors.js'
import { type AppDeps, param, parseBody, requireUser } from '../http.js'

const preferencesSchema = z.object({
  mode: z.enum(['all', 'mentions', 'none']).optional(),
  quietEnabled: z.boolean().optional(),
  quietStart: z.string().trim().max(5).optional(),
  quietEnd: z.string().trim().max(5).optional(),
  quietDays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  timezone: z.string().trim().max(80).optional(),
  soundEnabled: z.boolean().optional(),
  mutedAgentIds: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
})

const keywordsSchema = z.object({
  keywords: z.array(z.string().max(200)).max(200),
})

const overrideSchema = z.object({
  scopeType: z.enum(['channel', 'topic']),
  scopeId: z.string().trim().min(1).max(100),
  mode: z.enum(['all', 'mentions', 'muted']).nullable(),
})

const readSchema = z.object({
  read: z.boolean().optional(),
})

const dndSchema = z.object({
  enabled: z.boolean(),
  minutes: z.number().int().positive().max(10080).nullable().optional(),
  until: z.enum(['tomorrow']).nullable().optional(),
  timezone: z.string().trim().max(80).optional(),
})

export function registerNotificationRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, notifications } = deps

  app.get('/api/workspaces/:id/notifications', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    return notifications.overview(workspaceId, user.id)
  })

  app.get('/api/workspaces/:id/notifications/summary', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const query = request.query as Record<string, unknown>
    const since = typeof query.since === 'string' ? query.since.trim() : ''
    if (!since) throw new HttpError(400, 'Falta la fecha desde la que resumir.')
    return notifications.summary(workspaceId, user.id, since)
  })

  app.patch('/api/workspaces/:id/notifications/preferences', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const input = parseBody(preferencesSchema, request.body ?? {})
    return notifications.updatePreferences(workspaceId, user.id, input)
  })

  app.put('/api/workspaces/:id/notifications/keywords', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const input = parseBody(keywordsSchema, request.body)
    return notifications.setKeywords(workspaceId, user.id, input.keywords)
  })

  app.put('/api/workspaces/:id/notifications/overrides', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const input = parseBody(overrideSchema, request.body)
    return notifications.setOverride(workspaceId, user.id, input)
  })

  app.post('/api/workspaces/:id/notifications/read-all', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    return notifications.markAllRead(workspaceId, user.id)
  })

  app.post('/api/workspaces/:id/notifications/:notificationId/read', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const notificationId = param(request, 'notificationId')
    const input = parseBody(readSchema, request.body ?? {})
    return notifications.markRead(workspaceId, user.id, notificationId, input.read ?? true)
  })

  app.patch('/api/me/dnd', async (request) => {
    const user = requireUser(request, db)
    const input = parseBody(dndSchema, request.body)
    return notifications.setDnd(user.id, input)
  })
}
