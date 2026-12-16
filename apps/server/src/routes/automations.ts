import {
  AUTOMATION_DESCRIPTION_MAX_LENGTH,
  AUTOMATION_MAX_ACTIONS,
  AUTOMATION_NAME_MAX_LENGTH,
} from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { type AppDeps, numericQuery, param, parseBody, requireUser } from '../http.js'

const triggerConfigSchema = z.object({
  channelId: z.string().trim().max(80).nullable().optional(),
  contains: z.string().trim().max(200).optional(),
  authorId: z.string().trim().max(80).nullable().optional(),
  tag: z.string().trim().max(40).optional(),
  listId: z.string().trim().max(80).nullable().optional(),
  at: z.string().trim().max(80).optional(),
  time: z.string().trim().max(5).optional(),
  timezone: z.string().trim().max(80).optional(),
})

const actionConfigSchema = z.object({
  channelId: z.string().trim().max(80).optional(),
  listId: z.string().trim().max(80).optional(),
  forumChannelId: z.string().trim().max(80).optional(),
  userId: z.string().trim().max(80).optional(),
  agentId: z.string().trim().max(80).optional(),
  text: z.string().max(8000).optional(),
  title: z.string().max(200).optional(),
  content: z.string().max(8000).optional(),
  tags: z.array(z.string().trim().max(30)).max(10).optional(),
  cells: z.record(z.string(), z.string().max(500)).optional(),
  dueDate: z.string().trim().max(20).optional(),
})

const actionSchema = z.object({
  id: z.string().trim().max(80).optional(),
  type: z.enum([
    'send_message',
    'create_list_row',
    'create_forum_topic',
    'notify_person',
    'mention_agent',
  ]),
  config: actionConfigSchema.optional(),
})

const triggerTypeSchema = z.enum([
  'message',
  'forum_topic',
  'forum_reply',
  'list_row_added',
  'list_row_updated',
  'schedule_once',
  'schedule_daily',
])

const createRuleSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Escribe un nombre para la regla.')
    .max(
      AUTOMATION_NAME_MAX_LENGTH,
      `El nombre puede tener hasta ${AUTOMATION_NAME_MAX_LENGTH} caracteres.`,
    ),
  description: z
    .string()
    .trim()
    .max(
      AUTOMATION_DESCRIPTION_MAX_LENGTH,
      `La descripción puede tener hasta ${AUTOMATION_DESCRIPTION_MAX_LENGTH} caracteres.`,
    )
    .optional(),
  enabled: z.boolean().optional(),
  triggerType: triggerTypeSchema,
  triggerConfig: triggerConfigSchema.optional(),
  actions: z
    .array(actionSchema)
    .min(1, 'Añade al menos una acción a la regla.')
    .max(AUTOMATION_MAX_ACTIONS, `Puedes encadenar hasta ${AUTOMATION_MAX_ACTIONS} acciones.`),
})

const updateRuleSchema = createRuleSchema.partial()

const previewSchema = createRuleSchema.extend({
  ruleId: z.string().trim().max(80).optional(),
})

const toggleSchema = z.object({
  enabled: z.boolean(),
})

export function registerAutomationRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, automations } = deps

  app.get('/api/workspaces/:id/automations', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    return automations.listOverview(workspaceId, user.id)
  })

  app.post('/api/workspaces/:id/automations', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const input = parseBody(createRuleSchema, request.body)
    const rule = automations.createRule(user, workspaceId, input)
    reply.code(201)
    return { rule }
  })

  app.post('/api/workspaces/:id/automations/preview', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const input = parseBody(previewSchema, request.body)
    return automations.previewRule(user, workspaceId, input)
  })

  app.get('/api/workspaces/:id/automations/:ruleId/runs', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const ruleId = param(request, 'ruleId')
    const query = request.query as Record<string, unknown>
    const limit = numericQuery(query.limit)
    return { runs: automations.listRuns(workspaceId, ruleId, user.id, limit ?? 50) }
  })

  app.patch('/api/workspaces/:id/automations/:ruleId', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const ruleId = param(request, 'ruleId')
    const input = parseBody(updateRuleSchema, request.body)
    return { rule: automations.updateRule(user, workspaceId, ruleId, input) }
  })

  app.post('/api/workspaces/:id/automations/:ruleId/toggle', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const ruleId = param(request, 'ruleId')
    const input = parseBody(toggleSchema, request.body)
    return { rule: automations.setRuleEnabled(user, workspaceId, ruleId, input.enabled) }
  })

  app.post('/api/workspaces/:id/automations/:ruleId/duplicate', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const ruleId = param(request, 'ruleId')
    const rule = automations.duplicateRule(user, workspaceId, ruleId)
    reply.code(201)
    return { rule }
  })

  app.delete('/api/workspaces/:id/automations/:ruleId', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const ruleId = param(request, 'ruleId')
    automations.deleteRule(user, workspaceId, ruleId)
    return { ok: true }
  })
}
