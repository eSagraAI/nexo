import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { HttpError } from '../errors.js'
import { type AppDeps, param, parseBody, requireUser } from '../http.js'
import { requireChannelMember, requireWorkspaceMember } from '../store.js'

const channelIdsSchema = z
  .array(z.string().trim().min(1).max(80))
  .max(80, 'Demasiados canales seleccionados.')
  .optional()

const limitsFields = {
  maxTurnsPerHour: z.number().int().min(1).max(1_000_000),
  maxTurnsPerDay: z.number().int().min(1).max(10_000_000),
  maxTokensPerDay: z.number().int().min(1).max(1_000_000_000),
  maxCostPerDayUsd: z.number().min(0.0001).max(1_000_000),
  turnTimeoutSeconds: z.number().min(0.05).max(3600),
}

const limitsSchema = z.object(limitsFields).partial().optional()

const approvalRuleSchema = z.object({
  channelId: z.string().trim().min(1).max(80).nullable(),
  toolKind: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^(\*|[a-z][a-z0-9_]*)$/, 'Herramienta no válida.')
    .transform((value) => value.toLowerCase()),
  policy: z.enum(['always', 'never', 'outside_test']),
})

const approvalRulesSchema = z
  .array(approvalRuleSchema)
  .max(100, 'Demasiadas reglas de aprobación.')
  .optional()

const agentSettingsSchema = {
  testMode: z.boolean().optional(),
  limits: limitsSchema,
  approvalRules: approvalRulesSchema,
}

const createAgentSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Escribe un nombre para el agente.')
    .max(60, 'El nombre es demasiado largo.'),
  title: z.string().trim().max(80, 'El cargo es demasiado largo.').optional(),
  description: z.string().trim().max(200, 'La descripción es demasiado larga.').optional(),
  adapterName: z.string().trim().max(80).optional(),
  adapterVersion: z.string().trim().max(40).optional(),
  channelIds: channelIdsSchema,
  ...agentSettingsSchema,
})

const updateAgentSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Escribe un nombre para el agente.')
    .max(60, 'El nombre es demasiado largo.')
    .optional(),
  title: z.string().trim().max(80, 'El cargo es demasiado largo.').optional(),
  description: z.string().trim().max(200, 'La descripción es demasiado larga.').optional(),
  channelIds: channelIdsSchema,
  ...agentSettingsSchema,
})

const decideSchema = z.object({
  optionId: z.string().trim().min(1, 'Falta la opción elegida.').max(80),
})

function requireAgentAdmin(db: AppDeps['db'], workspaceId: string, userId: string): void {
  const membership = requireWorkspaceMember(db, workspaceId, userId)
  if (membership.role !== 'owner' && membership.role !== 'admin') {
    throw new HttpError(
      403,
      'Solo los administradores del espacio pueden gestionar agentes.',
      'FORBIDDEN',
    )
  }
}

export function registerAgentRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, agents } = deps

  app.post('/api/workspaces/:id/agents', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireAgentAdmin(db, workspaceId, user.id)
    const input = parseBody(createAgentSchema, request.body)
    const result = agents.createAgent(user, workspaceId, input)
    reply.code(201)
    return result
  })

  app.get('/api/workspaces/:id/agents', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceMember(db, workspaceId, user.id)
    return { agents: agents.listAgents(workspaceId) }
  })

  app.get('/api/workspaces/:id/agents/activity', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceMember(db, workspaceId, user.id)
    return agents.getOverview(workspaceId, user.id)
  })

  app.patch('/api/workspaces/:id/agents/:agentId', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireAgentAdmin(db, workspaceId, user.id)
    const agentId = param(request, 'agentId')
    const input = parseBody(updateAgentSchema, request.body)
    return { agent: agents.updateAgent(user, workspaceId, agentId, input) }
  })

  app.post('/api/workspaces/:id/agents/:agentId/token', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireAgentAdmin(db, workspaceId, user.id)
    const agentId = param(request, 'agentId')
    return agents.rotateAgentToken(user, workspaceId, agentId)
  })

  app.get('/api/channels/:id/approvals', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    requireChannelMember(db, channelId, user.id)
    const { listPendingApprovalsForChannel } = await import('../agents/repository.js')
    return { approvals: listPendingApprovalsForChannel(db, channelId) }
  })

  app.post('/api/approvals/:id/decide', async (request) => {
    const user = requireUser(request, db)
    const approvalId = param(request, 'id')
    const input = parseBody(decideSchema, request.body)
    return { approval: agents.decideApproval(approvalId, user.id, input.optionId) }
  })

  app.post('/api/agent-turns/:id/cancel', async (request) => {
    const user = requireUser(request, db)
    const turnId = param(request, 'id')
    return agents.cancelTurn(turnId, user.id)
  })
}
