import type { ClientConfigResponse } from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { logWorkspaceAudit } from '../audit.js'
import { get, tx } from '../db.js'
import { HttpError } from '../errors.js'
import { type AppDeps, param, parseBody, requireUser } from '../http.js'
import { buildPublicUrl } from '../remote.js'
import {
  getActivity,
  getMembership,
  getMembershipAny,
  getWorkspaceById,
  listBootstrap,
  listSavedMessages,
  requireWorkspaceMember,
} from '../store.js'
import { applyWorkspaceTemplate, resolveWorkspaceTemplate } from '../templates.js'
import {
  consumeInvite,
  createWorkspaceRecords,
  inviteInfoOf,
  joinWorkspaceRecords,
  resolveInvite,
} from '../workspace-service.js'

const createWorkspaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'El nombre debe tener al menos 2 caracteres.')
    .max(60, 'El nombre es demasiado largo.'),
  description: z.string().trim().max(160, 'La descripción es demasiado larga.').optional(),
  templateId: z.string().trim().min(1).max(120).optional(),
})

export function registerWorkspaceRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, config, hub, now } = deps

  app.get('/api/config', async () => {
    const response: ClientConfigResponse = { publicUrl: config.publicUrl ?? null }
    return response
  })

  app.post('/api/workspaces', async (request, reply) => {
    const user = requireUser(request, db)
    const input = parseBody(createWorkspaceSchema, request.body)
    const template = input.templateId
      ? resolveWorkspaceTemplate(db, input.templateId, user.id)
      : null
    const createdAt = now().toISOString()
    const { workspace, applied } = tx(db, () => {
      const created = createWorkspaceRecords(db, user, input.name, input.description ?? '', {
        createDefaultGeneral: !template,
      })
      const result = template
        ? applyWorkspaceTemplate(db, created.id, user.id, template.data, createdAt)
        : undefined
      logWorkspaceAudit(
        db,
        {
          workspaceId: created.id,
          actorId: user.id,
          actorName: user.name,
          type: 'workspace.created',
          summary: template
            ? `Creó el espacio «${created.name}» con la plantilla «${template.name}».`
            : `Creó el espacio «${created.name}».`,
          data: {
            color: created.color,
            templateId: template?.id ?? null,
            templateName: template?.name ?? null,
            createdChannels: result?.createdChannels.length ?? 1,
            skippedChannels: result?.skippedChannels ?? [],
          },
        },
        createdAt,
      )
      return { workspace: created, applied: result }
    })
    reply.code(201)
    return applied ? { workspaceId: workspace.id, applied } : { workspaceId: workspace.id }
  })

  app.get('/api/workspaces/:id/bootstrap', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceMember(db, workspaceId, user.id)
    const workspace = getWorkspaceById(db, workspaceId)
    if (!workspace) throw new HttpError(404, 'Espacio no encontrado.')
    return listBootstrap(db, workspace, user.id, hub.onlineUserIds())
  })

  app.get('/api/workspaces/:id/activity', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceMember(db, workspaceId, user.id)
    const workspace = getWorkspaceById(db, workspaceId)
    if (!workspace) throw new HttpError(404, 'Espacio no encontrado.')
    return getActivity(db, workspace, user.id)
  })

  app.get('/api/workspaces/:id/saved', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceMember(db, workspaceId, user.id)
    const query = request.query as Record<string, unknown>
    const text = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : undefined
    const tag = typeof query.tag === 'string' ? query.tag.trim().slice(0, 40) : undefined
    return listSavedMessages(db, workspaceId, user.id, { query: text, tag })
  })

  app.get('/api/invites/:code', async (request) => {
    const code = param(request, 'code')
    const resolved = resolveInvite(db, code, now())
    if (!resolved) throw new HttpError(404, 'La invitación no es válida o ha caducado.')
    const { workspace, invite } = resolved
    const memberCount =
      get<{ count: number }>(
        db,
        'SELECT COUNT(*) AS count FROM workspace_members WHERE workspace_id = ? AND suspended_at IS NULL',
        workspace.id,
      )?.count ?? 0
    return {
      ...inviteInfoOf(workspace, invite),
      memberCount,
      inviteUrl: buildPublicUrl(config.publicUrl, `/invite/${invite.code}`),
    }
  })

  app.post('/api/invites/:code/accept', async (request) => {
    const user = requireUser(request, db)
    const code = param(request, 'code')
    const resolved = resolveInvite(db, code, now())
    if (!resolved) throw new HttpError(404, 'La invitación no es válida o ha caducado.')
    const { workspace, invite } = resolved
    const existingAny = getMembershipAny(db, workspace.id, user.id)
    if (existingAny?.suspended_at) {
      throw new HttpError(403, 'Tu cuenta está suspendida en este espacio.', 'SUSPENDED')
    }
    const existing = getMembership(db, workspace.id, user.id)
    if (!existing) {
      tx(db, () => {
        if (!consumeInvite(db, invite.id, now())) {
          throw new HttpError(409, 'La invitación ya no está disponible.')
        }
        joinWorkspaceRecords(db, workspace.id, user.id)
        logWorkspaceAudit(
          db,
          {
            workspaceId: workspace.id,
            actorId: user.id,
            actorName: user.name,
            type: 'invite.accepted',
            summary: `${user.name} se unió al espacio con una invitación.`,
            data: { inviteId: invite.id },
          },
          now().toISOString(),
        )
      })
      hub.emitToWorkspace(workspace.id, { type: 'workspace.refresh' })
    }
    return { workspaceId: workspace.id, joined: !existing }
  })
}
