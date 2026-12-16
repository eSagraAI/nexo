import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { type AppDeps, param, parseBody, requireUser } from '../http.js'
import {
  cancelReminder,
  cancelScheduled,
  createReminder,
  createScheduled,
  listReminders,
  listScheduled,
} from '../scheduled.js'

const scheduledSchema = z.object({
  channelId: z.string().trim().min(1).max(80),
  content: z.string().max(8000).optional(),
  parentId: z.string().trim().max(80).nullable().optional(),
  scheduledFor: z.string().trim().min(1, 'Falta la hora de envío.'),
  embed: z
    .object({
      type: z.enum(['note', 'list']),
      id: z.string().trim().min(1).max(80),
    })
    .nullable()
    .optional(),
})

const reminderSchema = z.object({
  messageId: z.string().trim().min(1).max(80),
  remindAt: z.string().trim().min(1, 'Falta la hora del recordatorio.'),
})

function workspaceQuery(request: { query: unknown }): string | undefined {
  const query = request.query as Record<string, unknown>
  return typeof query.workspaceId === 'string' && query.workspaceId.trim()
    ? query.workspaceId.trim().slice(0, 80)
    : undefined
}

export function registerScheduledRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, hub } = deps

  app.get('/api/scheduled-messages', async (request) => {
    const user = requireUser(request, db)
    return { scheduled: listScheduled(db, user.id, workspaceQuery(request)) }
  })

  app.post('/api/scheduled-messages', async (request, reply) => {
    const user = requireUser(request, db)
    const input = parseBody(scheduledSchema, request.body)
    const scheduled = createScheduled(db, hub, user.id, input)
    reply.code(201)
    return scheduled
  })

  app.delete('/api/scheduled-messages/:id', async (request) => {
    const user = requireUser(request, db)
    const id = param(request, 'id')
    return cancelScheduled(db, hub, id, user.id)
  })

  app.get('/api/reminders', async (request) => {
    const user = requireUser(request, db)
    return { reminders: listReminders(db, user.id, workspaceQuery(request)) }
  })

  app.post('/api/reminders', async (request, reply) => {
    const user = requireUser(request, db)
    const input = parseBody(reminderSchema, request.body)
    const reminder = createReminder(db, hub, user.id, input)
    reply.code(201)
    return reminder
  })

  app.delete('/api/reminders/:id', async (request) => {
    const user = requireUser(request, db)
    const id = param(request, 'id')
    return cancelReminder(db, hub, id, user.id)
  })
}
